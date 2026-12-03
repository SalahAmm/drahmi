import { getDb, SETTINGS_KEY } from './db'
import { DEFAULT_SETTINGS, SEED_PRODUCTS } from './seed'

export async function seedCatalog(): Promise<void> {
  const db = await getDb()

  const settings = await db.get('settings', SETTINGS_KEY)
  if (!settings) {
    await db.put('settings', DEFAULT_SETTINGS, SETTINGS_KEY)
  }

  const productCount = await db.count('products')
  if (productCount > 0) return

  const now = new Date().toISOString()
  const write = db.transaction(['products', 'variants'], 'readwrite')

  SEED_PRODUCTS.forEach((product, productIndex) => {
    const productId = crypto.randomUUID()
    write.objectStore('products').put({
      id: productId,
      nameFr: product.nameFr,
      nameAr: product.nameAr,
      family: product.family,
      emblem: product.emblem,
      pinned: product.pinned ?? false,
      sortOrder: productIndex,
      createdAt: now,
      updatedAt: now,
    })

    product.variants.forEach((variant, variantIndex) => {
      write.objectStore('variants').put({
        id: crypto.randomUUID(),
        productId,
        sizeLabel: variant.sizeLabel,
        sellPriceDa: variant.sellPriceDa,
        costPriceDa: variant.costPriceDa,
        availability: variant.availability,
        isDefault: variant.isDefault ?? false,
        sortOrder: variantIndex,
        updatedAt: now,
      })
    })
  })

  await write.done
}

let seedPromise: Promise<void> | null = null

export function ensureSeeded(): Promise<void> {
  seedPromise ??= seedCatalog()
  return seedPromise
}
