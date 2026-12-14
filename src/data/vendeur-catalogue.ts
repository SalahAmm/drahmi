import { fetchWithTimeout, getSession } from '@/data/adapter'
import { getDb, SETTINGS_KEY } from '@/data/db'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { optionsOfObject } from '@/domain/options'
import type { Category, Product, Settings, Variant } from '@/domain/types'

/**
 * The vendeur's catalogue is a read-only mirror of the owner's.
 *
 * It is fetched through the `linked_catalogue()` RPC, which never selects a
 * purchase price, and written straight into IndexedDB — never through the
 * outbox, because the linked shop must not own catalogue rows (its `variants`
 * table stays empty, which is what guarantees no cost can ever be stored
 * there). An empty or failed read never wipes the local mirror.
 */

const TTL_MS = 5 * 60_000
let lastSyncAt = 0

export interface CataloguePayload {
  shopName: string | null
  dayStartHour: number
  categories: Category[]
  products: Product[]
  variants: Variant[]
}

export type SyncResult = 'updated' | 'unchanged' | 'offline' | 'empty'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Mirrors the `linked_catalogue()` payload, dropping anything malformed. */
export function parseCataloguePayload(raw: unknown): CataloguePayload | null {
  if (!isRecord(raw)) return null
  if (!Array.isArray(raw.products) || !Array.isArray(raw.variants)) return null

  const now = new Date().toISOString()
  const products: Product[] = []
  for (const row of raw.products) {
    if (!isRecord(row) || typeof row.id !== 'string') continue
    products.push({
      id: row.id,
      nameFr: asString(row.nameFr, 'Article'),
      nameAr: asString(row.nameAr, ''),
      family: asString(row.family, 'autre'),
      emblem: (asString(row.emblem, 'matelas') || 'matelas') as Product['emblem'],
      pinned: Boolean(row.pinned),
      sortOrder: asNumber(row.sortOrder),
      createdAt: asString(row.createdAt, now),
      updatedAt: asString(row.updatedAt, now),
    })
  }

  const productIds = new Set(products.map((product) => product.id))
  const variants: Variant[] = []
  for (const row of raw.variants) {
    if (!isRecord(row) || typeof row.id !== 'string') continue
    const productId = asString(row.productId)
    // A variant whose product was filtered out would be unreachable: skip it.
    if (!productIds.has(productId)) continue
    variants.push({
      id: row.id,
      productId,
      sizeLabel: asString(row.sizeLabel),
      sellPriceDa: Math.max(0, Math.round(asNumber(row.sellPriceDa))),
      // The linked shop never holds a purchase price: always null, even if a
      // future payload accidentally carried one.
      costPriceDa: null,
      availability: row.availability === 'commande' ? 'commande' : 'stock',
      isDefault: Boolean(row.isDefault),
      sortOrder: asNumber(row.sortOrder),
      updatedAt: asString(row.updatedAt, now),
      // Couleurs exposées par `linked_catalogue()` sous leurs clés camelCase
      // (`optionFamily`, `optionLabel`…). Tri-état : un propriétaire encore en v3
      // renvoie une charge SANS les clés, et le miroir ne doit pas fabriquer des
      // `null` — sinon la première synchro effacerait les nuances déjà reçues
      // (SPEC §4.5). Ne jamais écrire `optionLabel: asString(...)` ici.
      ...optionsOfObject(row),
    })
  }

  const categories: Category[] = Array.isArray(raw.categories)
    ? (raw.categories.filter(
        (entry): entry is Category =>
          isRecord(entry) &&
          typeof entry.id === 'string' &&
          typeof entry.nameFr === 'string' &&
          typeof entry.nameAr === 'string',
      ) as Category[])
    : []

  return {
    shopName: typeof raw.shopName === 'string' ? raw.shopName : null,
    dayStartHour: Math.min(23, Math.max(0, Math.round(asNumber(raw.dayStartHour)))),
    categories,
    products,
    variants,
  }
}

/**
 * Replaces the local catalogue in one transaction. Settings are updated locally
 * (shop name, day start, categories) without enqueueing anything: these values
 * are the owner's, not the employee's edits.
 */
async function applyCatalogue(payload: CataloguePayload): Promise<void> {
  const db = await getDb()
  const transaction = db.transaction(['products', 'variants', 'settings'], 'readwrite')
  const products = transaction.objectStore('products')
  const variants = transaction.objectStore('variants')

  await products.clear()
  await variants.clear()
  for (const product of payload.products) await products.put(product)
  for (const variant of payload.variants) await variants.put(variant)

  const current = (await transaction.objectStore('settings').get(SETTINGS_KEY)) ?? DEFAULT_SETTINGS
  const next: Settings = {
    ...current,
    shopName: payload.shopName ?? current.shopName,
    dayStartHour: payload.dayStartHour,
    ...(payload.categories.length > 0 ? { categories: payload.categories } : {}),
  }
  await transaction.objectStore('settings').put(next, SETTINGS_KEY)
  await transaction.done
}

/** Test hook: forgets the throttle window. */
export function resetCatalogueTtl(): void {
  lastSyncAt = 0
}

/**
 * Fetches the owner's catalogue and mirrors it locally.
 *
 * Never throws, never wipes on failure: `offline` and `empty` leave the local
 * catalogue untouched, so the employee can always sell with the last known
 * prices instead of facing a blank screen.
 */
export async function syncVendeurCatalogue(options: { force?: boolean } = {}): Promise<SyncResult> {
  if (!options.force && Date.now() - lastSyncAt < TTL_MS) return 'unchanged'

  const url = import.meta.env.VITE_SUPABASE_URL
  if (!url) return 'offline'

  try {
    const session = await getSession(url.replace(/\/+$/, ''))
    if (!session) return 'offline'

    const response = await fetchWithTimeout(
      `${url.replace(/\/+$/, '')}/rest/v1/rpc/linked_catalogue`,
      {
        method: 'POST',
        headers: {
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
          authorization: `Bearer ${session.access_token}`,
          'content-type': 'application/json',
        },
        body: '{}',
      },
    )
    if (!response.ok) return 'offline'

    const payload = parseCataloguePayload(await response.json())
    if (!payload) return 'offline'
    // An owner with no catalogue yet must not empty the employee's mirror.
    if (payload.products.length === 0) return 'empty'

    await applyCatalogue(payload)
    lastSyncAt = Date.now()
    return 'updated'
  } catch {
    return 'offline'
  }
}
