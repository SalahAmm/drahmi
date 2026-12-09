import type { Emblem, Product, Variant } from '@/domain/types'

import { getDb, SETTINGS_KEY } from './db'
import { outboxItem } from './outbox'
import { CATALOGUE_VERSION, DEFAULT_SETTINGS, SEED_ENTRIES, type SeedEntry } from './seed'

interface CatalogueRows {
  products: Product[]
  variants: Variant[]
}

function buildCatalogueRows(entries: SeedEntry[], now: string): CatalogueRows {
  const rows: CatalogueRows = { products: [], variants: [] }

  for (const entry of entries) {
    const { product } = entry
    rows.products.push({
      id: entry.productId,
      nameFr: product.nameFr,
      nameAr: product.nameAr,
      family: product.family,
      emblem: product.emblem,
      pinned: product.pinned ?? false,
      sortOrder: entry.sortOrder,
      createdAt: now,
      updatedAt: now,
    })

    product.variants.forEach((variant, variantIndex) => {
      const id = entry.variantIds[variantIndex]
      if (!id) throw new Error(`Identifiant stable manquant : ${product.nameFr} #${variantIndex}`)
      rows.variants.push({
        id,
        productId: entry.productId,
        sizeLabel: variant.sizeLabel,
        sellPriceDa: variant.sellPriceDa,
        costPriceDa: variant.costPriceDa,
        availability: variant.availability,
        isDefault: variant.isDefault ?? false,
        sortOrder: variantIndex,
        updatedAt: now,
      })
    })
  }

  return rows
}

/** Identity used to avoid duplicating a model the operator already owns. */
function catalogueKey(family: string, nameFr: string): string {
  return `${family}|${nameFr.normalize('NFC').trim().toLowerCase()}`
}

export async function seedCatalog(): Promise<void> {
  const db = await getDb()

  let settings = await db.get('settings', SETTINGS_KEY)
  if (!settings) {
    settings = DEFAULT_SETTINGS
    await db.put('settings', settings, SETTINGS_KEY)
  }

  const productCount = await db.count('products')
  if (productCount > 0) return

  const { products, variants } = buildCatalogueRows(SEED_ENTRIES, new Date().toISOString())

  const write = db.transaction(['products', 'variants', 'settings'], 'readwrite')
  for (const product of products) write.objectStore('products').put(product)
  for (const variant of variants) write.objectStore('variants').put(variant)
  write
    .objectStore('settings')
    .put({ ...settings, catalogueVersion: CATALOGUE_VERSION }, SETTINGS_KEY)
  await write.done
}

/**
 * Delivers models added to the bundled catalogue to a device that was seeded
 * with an older version. Additive by construction: a bundled row is inserted
 * only when neither its stable id nor its `family + nameFr` is already present,
 * nothing existing is overwritten, and the new rows are queued so the cloud
 * receives them too. Runs once per catalogue version; returns the number of
 * rows added or upgraded.
 *
 * The stable-id test is what protects a model the operator moved to another
 * category or renamed: re-inserting it by id would silently reset its category,
 * its prices and its purchase costs. `family + nameFr` still prevents a
 * duplicate when the operator created the same model himself under another id.
 *
 * A version bump may also carry a one-time cosmetic upgrade: bundled products
 * that still wear a legacy mark (mattress `ortho`/`springs`/`custom`, bed
 * `sommier`) receive the current Hugeicons mark. Any other icon is preserved.
 *
 * Known limit: a bundled model the operator deletes stays deleted only until
 * the next catalogue version bump.
 */
export async function mergeCatalogue(): Promise<number> {
  const db = await getDb()
  const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
  if ((settings.catalogueVersion ?? 0) >= CATALOGUE_VERSION) return 0

  const now = new Date().toISOString()
  const existing = await db.getAll('products')
  const existingById = new Map(existing.map((product) => [product.id, product]))
  const known = new Set(existing.map((product) => catalogueKey(product.family, product.nameFr)))

  const entries = SEED_ENTRIES.filter(
    ({ product, productId }) =>
      !existingById.has(productId) && !known.has(catalogueKey(product.family, product.nameFr)),
  )

  const upgrades: Product[] = []
  for (const entry of SEED_ENTRIES) {
    const current = existingById.get(entry.productId)
    if (!current || current.emblem === entry.product.emblem) continue
    // Only the exact legacy marks shipped by older catalogue versions are
    // replaced. Any icon the operator picked himself is preserved.
    const legacy: readonly Emblem[] =
      entry.product.family === 'matelas'
        ? ['ortho', 'springs', 'custom']
        : entry.product.family === 'lits'
          ? ['sommier']
          : []
    if (!legacy.includes(current.emblem)) continue
    upgrades.push({ ...current, emblem: entry.product.emblem, updatedAt: now })
  }

  if (entries.length === 0 && upgrades.length === 0) {
    await db.put('settings', { ...settings, catalogueVersion: CATALOGUE_VERSION }, SETTINGS_KEY)
    return 0
  }

  const { products, variants } = buildCatalogueRows(entries, now)

  const tx = db.transaction(['products', 'variants', 'outbox', 'settings'], 'readwrite')
  for (const product of products) {
    tx.objectStore('products').put(product)
    tx.objectStore('outbox').put(outboxItem('product', product.id, 'upsert', product))
  }
  for (const variant of variants) {
    tx.objectStore('variants').put(variant)
    tx.objectStore('outbox').put(outboxItem('variant', variant.id, 'upsert', variant))
  }
  for (const product of upgrades) {
    tx.objectStore('products').put(product)
    tx.objectStore('outbox').put(outboxItem('product', product.id, 'upsert', product))
  }
  tx.objectStore('settings').put({ ...settings, catalogueVersion: CATALOGUE_VERSION }, SETTINGS_KEY)
  await tx.done

  return products.length + upgrades.length
}

let seedPromise: Promise<void> | null = null

export function ensureSeeded(): Promise<void> {
  seedPromise ??= seedCatalog()
  return seedPromise
}
