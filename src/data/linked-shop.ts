import {
  fetchWithTimeout,
  getSession,
  toPayment,
  toSale,
  toSaleLine,
  type RemoteRow,
} from '@/data/adapter'
import type { Payment, Sale, SaleLine } from '@/domain/types'

/**
 * Read-only client for the linked shop ("Boutique 2").
 *
 * Deliberately separate from `SupabaseAdapter`: this path never writes, never
 * touches IndexedDB and never enters the outbox. It only reads the rows the
 * additive RLS policies of migration 006 expose to the owner, and caches the
 * last window in `localStorage` so the tab can still be shown offline.
 */

const CACHE_KEY = 'drahmi.linked.v1'
/**
 * Bumped whenever the cache shape changes: an old payload is ignored.
 *
 * Stays **1** for V4: the colour snapshots are additive optional properties, so
 * a cache written before them stays valid (its tickets simply had no shade) and
 * bumping would throw away the offline cache of a seller on a weak network for
 * nothing (R-MIN-1). Never validate the option fields here: a cache without
 * them is a valid cache.
 */
const CACHE_VERSION = 1
const PAGE_SIZE = 1000
/** A year of tickets for one small shop; the screen flags a truncated window. */
const MAX_SALES = 3000
/** `sale_id=in.(…)` chunks: one sale carries 1..3 lines and 1..2 payments. */
const ID_CHUNK = 80
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The column default: a placeholder, not a name authored by the owner. */
const DEFAULT_LABEL = 'Boutique 2'

function isUuid(value: string): boolean {
  return UUID.test(value)
}

/**
 * The label the UI may display, or `''` when the source only carries the DB
 * default. The screen then falls back to the translated `linked.title`, so the
 * Arabic tab and title never show a French placeholder.
 */
function displayLabel(value: unknown): string {
  if (typeof value !== 'string') return ''
  const label = value.trim()
  return label && label !== DEFAULT_LABEL ? label : ''
}

export interface LinkedShop {
  id: string
  /** Empty when the owner has not named the shop: callers translate a fallback. */
  label: string
  shopName: string | null
}

/** Distinguishes "no linked shop" from "could not ask" (cache must survive). */
export type LinkedShopLookup =
  { status: 'linked'; shop: LinkedShop } | { status: 'none' } | { status: 'error' }

export interface LinkedSnapshot {
  /** Business dates covered by this snapshot (inclusive). */
  from: string
  to: string
  sales: Sale[]
  lines: SaleLine[]
  payments: Payment[]
  /** ISO timestamp of the cloud read, not of the sale. */
  fetchedAt: string
  /** The window holds more tickets than the cap: totals are a lower bound. */
  truncated?: boolean
}

export interface LinkedRange {
  from: string
  to: string
}

function baseUrl(): string | null {
  const url = import.meta.env.VITE_SUPABASE_URL
  return url ? url.replace(/\/+$/, '') : null
}

async function restRows(path: string): Promise<RemoteRow[] | null> {
  const url = baseUrl()
  if (!url) return null
  const session = await getSession(url).catch(() => null)
  if (!session) return null

  try {
    const response = await fetchWithTimeout(`${url}/rest/v1/${path}`, {
      headers: {
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
        authorization: `Bearer ${session.access_token}`,
        accept: 'application/json',
      },
    })
    // 404 = migration 006 not applied yet: "no linked shop", never an error.
    if (!response.ok) return null
    const body = (await response.json()) as unknown
    return Array.isArray(body) ? (body as RemoteRow[]) : null
  } catch {
    return null
  }
}

/** Reads a whole result set page by page (PostgREST caps a page at 1000). */
async function restAll(path: string, order: string, cap: number): Promise<RemoteRow[] | null> {
  const rows: RemoteRow[] = []
  for (let page = 0; page < 20; page += 1) {
    const batch = await restRows(
      `${path}&select=*&order=${order}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
    )
    if (batch === null) return null
    rows.push(...batch)
    if (rows.length >= cap || batch.length < PAGE_SIZE) return rows.slice(0, cap)
  }
  return rows.slice(0, cap)
}

/**
 * The shop linked to this owner.
 *
 * `none` (no row) and `error` (no session, migration missing, network down) are
 * deliberately distinct: an unlinked shop must lose its tab, while a failed
 * discovery must keep the cached tab working offline.
 */
export async function fetchLinkedShop(): Promise<LinkedShopLookup> {
  if (!baseUrl()) return { status: 'none' }
  const rows = await restRows('shop_links?select=linked_id,label&limit=1')
  if (rows === null) return { status: 'error' }

  const row = rows[0]
  if (!row || typeof row.linked_id !== 'string') return { status: 'none' }

  const id = String(row.linked_id)
  if (!isUuid(id)) return { status: 'none' }

  const settings = await restRows(
    `shop_settings?select=shop_name&shop_id=eq.${encodeURIComponent(id)}&limit=1`,
  )

  return {
    status: 'linked',
    shop: {
      id,
      label: displayLabel(row.label),
      shopName: settings?.[0]?.shop_name ? String(settings[0].shop_name) : null,
    },
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

/**
 * Reads the linked shop's tickets for one window. Business dates come from the
 * rows themselves, so the owner sees the employee's day boundaries, not his.
 * Returns `null` on any failure — the caller keeps the cached snapshot.
 */
export async function fetchLinkedSnapshot(
  linkedId: string,
  range: LinkedRange,
): Promise<LinkedSnapshot | null> {
  // Never build a PostgREST filter from an unvalidated id (cache, tampering):
  // `encodeURIComponent` does not escape the filter punctuation.
  if (!isUuid(linkedId)) return null
  const shop = encodeURIComponent(linkedId)
  const sales = await restAll(
    `sales?shop_id=eq.${shop}&business_date=gte.${range.from}&business_date=lte.${range.to}`,
    // Newest first: a capped window keeps the most recent tickets, and the
    // id tie-break keeps paging stable.
    'business_date.desc,created_at.desc,id.asc',
    MAX_SALES,
  )
  if (sales === null) return null
  const truncated = sales.length >= MAX_SALES

  const saleIds = sales.map((row) => String(row.id)).filter((id) => Boolean(id) && isUuid(id))
  if (saleIds.length === 0) {
    return {
      from: range.from,
      to: range.to,
      sales: [],
      lines: [],
      payments: [],
      fetchedAt: new Date().toISOString(),
      truncated: false,
    }
  }

  const lines: RemoteRow[] = []
  const payments: RemoteRow[] = []
  for (const ids of chunk(saleIds, ID_CHUNK)) {
    const filter = ids.map((id) => `"${id}"`).join(',')
    const [lineRows, paymentRows] = await Promise.all([
      restRows(`sale_lines?shop_id=eq.${shop}&sale_id=in.(${filter})&select=*&limit=${PAGE_SIZE}`),
      restRows(
        `sale_payments?shop_id=eq.${shop}&sale_id=in.(${filter})&select=*&limit=${PAGE_SIZE}`,
      ),
    ])
    if (lineRows === null || paymentRows === null) return null
    lines.push(...lineRows)
    payments.push(...paymentRows)
  }

  return {
    from: range.from,
    to: range.to,
    sales: sales.map((row) => toSale(row)),
    // `toSaleLine` is shared with the full snapshot read: the five colour
    // snapshots ride through it with no line of code here. The rows come from
    // `select=*`, so a shop still on migration 007 simply yields lines without
    // those keys (tri-state preserved, nothing is fabricated).
    lines: lines.map(toSaleLine),
    payments: payments.map(toPayment),
    fetchedAt: new Date().toISOString(),
    truncated,
  }
}

export interface LinkedCache {
  link: LinkedShop
  snapshot: LinkedSnapshot
}

/**
 * The last snapshot, link included, so an offline launch still shows the tab.
 * A payload written by another cache version is ignored rather than trusted.
 */
export function readLinkedCache(): LinkedCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { version?: number } & Partial<LinkedCache>
    if (parsed.version !== CACHE_VERSION) return null

    const link = parsed.link
    const snapshot = parsed.snapshot
    if (!link || typeof link.id !== 'string' || !isUuid(link.id)) return null
    if (!snapshot) return null
    const { sales, lines, payments, fetchedAt, from, to } = snapshot
    if (!Array.isArray(sales) || !Array.isArray(lines) || !Array.isArray(payments)) return null
    if (typeof fetchedAt !== 'string' || typeof from !== 'string' || typeof to !== 'string') {
      return null
    }
    // A row without an id or a creation date would crash the sort and the
    // totals: reject the whole cache rather than render a broken tab.
    const saleOk = (sale: { id?: unknown; createdAt?: unknown; businessDate?: unknown }) =>
      typeof sale?.id === 'string' &&
      typeof sale.createdAt === 'string' &&
      typeof sale.businessDate === 'string'
    if (!sales.every(saleOk)) return null
    if (!lines.every((line) => typeof line?.id === 'string' && typeof line.saleId === 'string')) {
      return null
    }
    if (!payments.every((payment) => typeof payment?.id === 'string')) return null

    // A cache written before the label fix can still hold the DB default: show
    // the translated fallback instead of a French placeholder in Arabic.
    return { link: { ...link, label: displayLabel(link.label) }, snapshot }
  } catch {
    return null
  }
}

export function writeLinkedCache(link: LinkedShop, snapshot: LinkedSnapshot): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ version: CACHE_VERSION, link, snapshot }))
  } catch {
    // Private mode or quota: the tab simply has no offline copy.
  }
}

export function clearLinkedCache(): void {
  try {
    localStorage.removeItem(CACHE_KEY)
  } catch {
    // ignore
  }
}
