import { fetchWithTimeout, getSession, toStockMovement, type RemoteRow } from '@/data/adapter'
import { getDb } from '@/data/db'
import { isStockId } from '@/domain/stock'
import type { StockMovement, StockMovementKind } from '@/domain/types'

/**
 * The linked shop's stock ledger, mirrored read-only for the owner.
 *
 * The owner sees the employee's ledger next to his own so the two reserves
 * show the pieces really on the shelf, but he never writes into that shop:
 * this module reads PostgREST with the owner's session (the additive RLS
 * policy of migration 007) and writes the result into the dedicated
 * `linkedStock` store. It touches nothing else: by construction the mirror is
 * absent from the outbox, from `stockMovements`, from backups and from
 * `requeueAllLocalRecords`, so a mirrored row can never be pushed back as if
 * it were ours. A failed read never wipes the previous mirror.
 */

const PAGE_SIZE = 1000
/**
 * Safety net, deliberately generous: 50k ledger rows is decades of a small
 * shop's sales. The previous 20-page cap silently dropped the oldest rows, and
 * a dropped row is a wrong stock number. If a shop ever gets close, the cap
 * must become a visible "truncated" banner rather than a silent cut.
 */
const MAX_PAGES = 50
/** One automatic refresh per two minutes: every stock write asks again. */
const TTL_MS = 2 * 60_000
/** PostgREST filters are raw grammar: never interpolate an unvalidated id. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LinkedStockSyncResult = 'updated' | 'unchanged' | 'offline'

let lastSyncAt = 0
let lastSignature: string | null = null
let lastLinkedId: string | null = null

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isKind(value: unknown): value is StockMovementKind {
  return (
    value === 'vente' ||
    value === 'commande' ||
    value === 'reception' ||
    value === 'inventaire' ||
    value === 'transfert'
  )
}

function baseUrl(): string | null {
  const url = import.meta.env.VITE_SUPABASE_URL
  return url ? url.replace(/\/+$/, '') : null
}

async function readPage(
  url: string,
  accessToken: string,
  shopId: string,
  offset: number,
): Promise<RemoteRow[] | null> {
  const response = await fetchWithTimeout(
    `${url}/rest/v1/stock_movements?shop_id=eq.${shopId}&select=*&order=id.asc&limit=${PAGE_SIZE}&offset=${offset}`,
    {
      headers: {
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
    },
  )
  // 404 = migration 007 not applied yet: "no mirror", never an error.
  if (!response.ok) return null
  const body: unknown = await response.json()
  return Array.isArray(body) ? (body as RemoteRow[]) : null
}

/**
 * A row that cannot be trusted is dropped instead of being counted with a
 * guessed quantity: the mirror stays a projection of real rows only.
 */
function parseLinkedMovement(row: unknown): StockMovement | null {
  if (!isRecord(row)) return null
  if (typeof row.id !== 'string' || row.id === '') return null
  if (typeof row.variant_id !== 'string' || row.variant_id === '') return null
  if (!isStockId(row.stock_id)) return null
  if (!isKind(row.kind)) return null
  if (typeof row.delta_qty !== 'number' || !Number.isFinite(row.delta_qty)) return null
  if (typeof row.created_at !== 'string' || row.created_at === '') return null
  if (typeof row.business_date !== 'string' || row.business_date === '') return null
  if (row.active != null && typeof row.active !== 'boolean') return null

  const toStockId = row.to_stock_id
  if (toStockId != null && !isStockId(toStockId)) return null
  if (row.kind === 'transfert' && !isStockId(toStockId)) return null
  if (row.kind !== 'transfert' && toStockId != null) return null

  return toStockMovement(row)
}

/**
 * Cheap content signature. Ids alone would miss the commonest change there is:
 * a refund flips `active` on an existing row without adding one. A rolling
 * hash keeps this a single pass in constant memory.
 */
function signatureOf(rows: readonly StockMovement[]): string {
  let hash = 0x811c9dc5
  for (const movement of rows) {
    const line = `${movement.id}|${movement.stockId}|${movement.variantId}|${movement.deltaQty}|${movement.kind}|${movement.active ? 1 : 0}|${movement.toStockId ?? ''}|${movement.saleLineId ?? ''}`
    for (let index = 0; index < line.length; index += 1) {
      hash ^= line.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193)
    }
    // Record separator: ("ab","c") and ("a","bc") must not collide.
    hash ^= 0x1f
    hash = Math.imul(hash, 0x01000193)
  }
  return `${rows.length}:${(hash >>> 0).toString(36)}`
}

/**
 * Reads the linked shop's whole ledger, page by page, with the owner's
 * session. Returns `null` on no session, bad URL, failed request, timeout or
 * malformed payload — the caller keeps the current mirror in every case.
 */
export async function fetchLinkedStock(linkedId: string): Promise<StockMovement[] | null> {
  if (!UUID.test(linkedId)) return null
  const url = baseUrl()
  if (!url) return null
  const shopId = encodeURIComponent(linkedId)

  try {
    const session = await getSession(url)
    if (!session) return null

    const movements: StockMovement[] = []
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const rows = await readPage(url, session.access_token, shopId, page * PAGE_SIZE)
      // A failed page aborts the whole read: a half mirror would be a lie.
      if (rows === null) return null
      for (const row of rows) {
        const movement = parseLinkedMovement(row)
        if (movement) movements.push(movement)
      }
      if (rows.length < PAGE_SIZE) return movements
    }
    return movements
  } catch {
    // Offline, timeout, unreadable body: keep the last known mirror.
    return null
  }
}

/**
 * First-receipt stamps for mirror rows (ADR 0017): a row keeps the instant it
 * was FIRST persisted on this device across later syncs (its `active` flag may
 * flip when the other shop delivers/refunds, but receipt order must not move).
 * Rows never seen before are stamped `nowIso`; legacy mirror rows without a
 * stamp keep their `createdAt` as a stable fallback. Pure — the caller reads
 * the existing mirror and supplies the stamps by id.
 */
export function mergeReceivedAt(
  rows: readonly StockMovement[],
  stampsById: ReadonlyMap<string, string>,
  nowIso: string,
): StockMovement[] {
  return rows.map((movement) => {
    const stamp = stampsById.get(movement.id) ?? movement.receivedAt ?? nowIso
    return movement.receivedAt === stamp ? movement : { ...movement, receivedAt: stamp }
  })
}

/**
 * Replaces the mirror in one transaction. `linkedStock` is deliberately absent
 * from every outbox and requeue path, so clearing and rewriting it can never
 * enqueue anything; an aborted transaction rolls back and keeps the previous
 * mirror instead of leaving it half-empty.
 */
export async function applyLinkedStock(rows: readonly StockMovement[]): Promise<void> {
  const existing = await loadLinkedStock().catch(() => [] as StockMovement[])
  const stamps = new Map(existing.map((m) => [m.id, m.receivedAt ?? m.createdAt]))
  const stamped = mergeReceivedAt(rows, stamps, new Date().toISOString())
  const db = await getDb()
  const transaction = db.transaction(['linkedStock'], 'readwrite')
  const store = transaction.objectStore('linkedStock')
  await store.clear()
  for (const movement of stamped) await store.put(movement)
  await transaction.done
}

/** The mirror as last applied, so a cold start can render before the network. */
export async function loadLinkedStock(): Promise<StockMovement[]> {
  const db = await getDb()
  return db.getAll('linkedStock')
}

/** Test hook: forgets the throttle window, the signature and the last shop. */
export function resetLinkedStockTtl(): void {
  lastSyncAt = 0
  lastSignature = null
  lastLinkedId = null
}

/**
 * Refreshes the mirror, at most once per TTL unless forced.
 *
 * Never throws and never wipes the last known mirror: `offline` means the
 * screen keeps displaying what it already has. On success the mirror is
 * replaced atomically. `unchanged` means there was nothing new to write — the
 * TTL window skipped the read, or the cloud returned the same rows.
 */
export async function syncLinkedStock(
  linkedId: string,
  options: { force?: boolean } = {},
): Promise<LinkedStockSyncResult> {
  const sameShop = linkedId === lastLinkedId
  if (!options.force && sameShop && Date.now() - lastSyncAt < TTL_MS) return 'unchanged'
  // A different linked shop invalidates the previous mirror's signature.
  if (!sameShop) lastSignature = null

  const rows = await fetchLinkedStock(linkedId)
  if (rows === null) return 'offline'

  const signature = signatureOf(rows)
  if (signature === lastSignature) {
    lastSyncAt = Date.now()
    lastLinkedId = linkedId
    return 'unchanged'
  }

  try {
    await applyLinkedStock(rows)
  } catch {
    // Quota or a closing connection: the aborted transaction kept the previous
    // mirror, and the next sync retries.
    return 'offline'
  }
  lastSignature = signature
  lastSyncAt = Date.now()
  lastLinkedId = linkedId
  return 'updated'
}
