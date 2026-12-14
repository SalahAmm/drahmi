import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_CATEGORIES } from '@/domain/categories'
import type { Product } from '@/domain/types'

import { getDb, SETTINGS_KEY } from './db'
import { CATALOGUE_VERSION, DEFAULT_SETTINGS } from './seed'
import { mergeCatalogue, seedCatalog } from './seed-runner'

const BED_COUNT = 18
const CATALOGUE_SIZE = 30
const VARIANT_COUNT = 114
/** 18 products + 54 variants are queued for the cloud by the merge. */
const MERGED_OUTBOX_ROWS = 72
/** Bundled ids are shared with supabase/seed.sql: products 101+, variants 201+. */
const NIVA_ID = '00000000-0000-4000-8000-000000000113'
const NIVA_160_ID = '00000000-0000-4000-8000-000000000261'
const NIVA_180_ID = '00000000-0000-4000-8000-000000000262'

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    ['products', 'variants', 'outbox', 'settings', 'stockMovements', 'linkedStock'],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

/** A device seeded by the previous release: 12 mattresses, no beds. */
async function seedPreviousRelease(): Promise<void> {
  await seedCatalog()
  const db = await getDb()
  const beds = (await db.getAll('products')).filter((product) => product.family === 'lits')
  const keysByBed = await Promise.all(
    beds.map((bed) => db.getAllKeysFromIndex('variants', 'by-product', bed.id)),
  )
  const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS

  const tx = db.transaction(['products', 'variants', 'outbox', 'settings'], 'readwrite')
  for (const bed of beds) tx.objectStore('products').delete(bed.id)
  for (const keys of keysByBed) {
    for (const key of keys) tx.objectStore('variants').delete(key)
  }
  tx.objectStore('outbox').clear()
  tx.objectStore('settings').put(
    { ...settings, catalogueVersion: CATALOGUE_VERSION - 1 },
    SETTINGS_KEY,
  )
  await tx.done
}

async function counts() {
  const db = await getDb()
  const products = await db.getAll('products')
  const outbox = await db.getAll('outbox')
  return {
    products: products.length,
    beds: products.filter((product) => product.family === 'lits').length,
    variants: (await db.getAll('variants')).length,
    pending: outbox.filter((item) => item.syncedAt == null).length,
  }
}

beforeEach(async () => {
  await clearDatabase()
})

describe('catalogue merge', () => {
  it('stamps the bundled catalogue version on a fresh device', async () => {
    await seedCatalog()

    const db = await getDb()
    const settings = await db.get('settings', SETTINGS_KEY)
    const snapshot = await counts()

    expect(settings?.catalogueVersion).toBe(CATALOGUE_VERSION)
    expect(snapshot).toEqual({
      products: CATALOGUE_SIZE,
      beds: BED_COUNT,
      variants: VARIANT_COUNT,
      pending: 0,
    })

    // Stable ids: the same rows a device merges and the SQL seed inserts.
    const niva = (await db.getAll('products')).find((product) => product.nameFr === 'Niva')
    expect(niva?.id).toBe(NIVA_ID)
    const nivaVariants = (await db.getAll('variants'))
      .filter((variant) => variant.productId === NIVA_ID)
      .sort((a, b) => a.sortOrder - b.sortOrder)
    expect(nivaVariants.map((variant) => variant.id)).toEqual([NIVA_160_ID, NIVA_180_ID])
  })

  it('starts a fresh device with the three default categories', async () => {
    await seedCatalog()

    const db = await getDb()
    const settings = await db.get('settings', SETTINGS_KEY)

    expect(settings?.categories).toEqual([...DEFAULT_CATEGORIES])
  })

  it('leaves an existing settings row alone, including customized categories', async () => {
    await seedCatalog()
    const db = await getDb()
    const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
    const categories = [
      ...DEFAULT_CATEGORIES,
      { id: 'salon', nameFr: 'Salon', nameAr: 'صالون', sortOrder: 3 },
    ]

    const tx = db.transaction('settings', 'readwrite')
    tx.store.put({ ...settings, categories }, SETTINGS_KEY)
    await tx.done

    // A second seed (the app calls it on every start) must not rewrite the
    // operator's categories nor queue a settings row for the cloud.
    await seedCatalog()
    expect(await mergeCatalogue()).toBe(0)

    const after = await db.get('settings', SETTINGS_KEY)
    expect(after?.categories).toEqual(categories)
    expect((await db.getAll('outbox')).filter((item) => item.syncedAt == null)).toHaveLength(0)
    expect(await db.count('products')).toBe(CATALOGUE_SIZE)
  })

  it('delivers the beds to a device seeded with the previous catalogue', async () => {
    await seedPreviousRelease()
    const before = await counts()
    expect(before.products).toBe(12)
    expect(before.beds).toBe(0)
    expect(before.pending).toBe(0)

    expect(await mergeCatalogue()).toBe(BED_COUNT)

    const after = await counts()
    expect(after.products).toBe(CATALOGUE_SIZE)
    expect(after.beds).toBe(BED_COUNT)
    expect(after.variants).toBe(VARIANT_COUNT)
    expect(after.pending).toBe(MERGED_OUTBOX_ROWS)

    const db = await getDb()
    const entities = new Set((await db.getAll('outbox')).map((item) => item.entity))
    expect(entities).toEqual(new Set(['product', 'variant']))
    expect((await db.get('settings', SETTINGS_KEY))?.catalogueVersion).toBe(CATALOGUE_VERSION)

    // Merged rows carry the bundled ids, so another device pushing the same
    // models upserts these rows instead of creating a duplicate.
    const niva = (await db.getAll('products')).find((product) => product.nameFr === 'Niva')
    expect(niva?.id).toBe(NIVA_ID)
    const queued = (await db.getAll('outbox')).filter((item) => item.entityId === NIVA_ID)
    expect(queued).toHaveLength(1)
    expect(queued[0]?.entity).toBe('product')
  })

  it('is idempotent once the catalogue version is applied', async () => {
    await seedPreviousRelease()
    await mergeCatalogue()

    expect(await mergeCatalogue()).toBe(0)

    const after = await counts()
    expect(after.products).toBe(CATALOGUE_SIZE)
    expect(after.pending).toBe(MERGED_OUTBOX_ROWS)
  })

  it('never resurrects a model the operator deleted after the merge', async () => {
    await seedPreviousRelease()
    await mergeCatalogue()

    const db = await getDb()
    const niva = (await db.getAll('products')).find((product) => product.nameFr === 'Niva')
    if (!niva) throw new Error('Niva missing from the merge')
    const keys = await db.getAllKeysFromIndex('variants', 'by-product', niva.id)
    const tx = db.transaction(['products', 'variants'], 'readwrite')
    tx.objectStore('products').delete(niva.id)
    for (const key of keys) tx.objectStore('variants').delete(key)
    await tx.done

    expect(await mergeCatalogue()).toBe(0)
    expect((await counts()).beds).toBe(BED_COUNT - 1)
  })

  it('skips a model the operator already created by hand', async () => {
    await seedPreviousRelease()

    const db = await getDb()
    const now = new Date().toISOString()
    const handMade: Product = {
      id: crypto.randomUUID(),
      nameFr: 'Niva',
      nameAr: 'نيفا',
      family: 'lits',
      emblem: 'sommier',
      pinned: false,
      sortOrder: 12,
      createdAt: now,
      updatedAt: now,
    }
    await db.put('products', handMade)

    expect(await mergeCatalogue()).toBe(BED_COUNT - 1)

    const nivas = (await db.getAll('products')).filter((product) => product.nameFr === 'Niva')
    expect(nivas).toHaveLength(1)
    expect(nivas[0]?.id).toBe(handMade.id)
    expect((await counts()).beds).toBe(BED_COUNT)
  })

  it('upgrades the bundled marks to the current Hugeicons set once, preserving custom icons', async () => {
    await seedCatalog()
    const db = await getDb()
    const products = await db.getAll('products')
    const mattress = products.find((product) => product.family === 'matelas')
    const beds = products.filter((product) => product.family === 'lits')
    const legacyBed = beds[0]
    const customBed = beds[1]
    if (!mattress || !legacyBed || !customBed) throw new Error('catalogue missing from the seed')

    await db.put('products', { ...mattress, emblem: 'ortho' })
    await db.put('products', { ...legacyBed, emblem: 'sommier' })
    await db.put('products', { ...customBed, emblem: 'capitonne' })
    const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
    await db.put('settings', { ...settings, catalogueVersion: CATALOGUE_VERSION - 1 }, SETTINGS_KEY)
    await db.clear('outbox')

    expect(await mergeCatalogue()).toBe(2)

    expect((await db.get('products', mattress.id))?.emblem).toBe('matelas')
    expect((await db.get('products', legacyBed.id))?.emblem).toBe('lit')
    expect((await db.get('products', customBed.id))?.emblem).toBe('capitonne')
    // The version gate makes the cosmetic upgrade one-shot.
    expect(await mergeCatalogue()).toBe(0)
  })

  it('never overwrites a bundled model the operator moved to another category', async () => {
    await seedCatalog()
    const db = await getDb()
    const vitality = (await db.getAll('products')).find((product) => product.nameFr === 'Vitality')
    if (!vitality) throw new Error('Vitality missing from the seed')
    const variants = await db.getAllFromIndex('variants', 'by-product', vitality.id)
    const first = variants[0]
    if (!first) throw new Error('Vitality has no variant')

    await db.put('products', { ...vitality, family: 'autre' })
    await db.put('variants', { ...first, costPriceDa: 12_345 })
    const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
    await db.put('settings', { ...settings, catalogueVersion: CATALOGUE_VERSION - 1 }, SETTINGS_KEY)
    await db.clear('outbox')

    await mergeCatalogue()

    // The stable id is still present: the merge must skip it instead of
    // re-inserting the bundled family and resetting the purchase cost.
    expect((await db.get('products', vitality.id))?.family).toBe('autre')
    expect((await db.get('variants', first.id))?.costPriceDa).toBe(12_345)
    expect(
      (await db.getAll('products')).filter((product) => product.nameFr === 'Vitality'),
    ).toHaveLength(1)
  })

  it('never rewrites the shades the operator typed on a bundled model (SPEC §6 E9)', async () => {
    await seedCatalog()
    const db = await getDb()
    const niva = (await db.getAll('products')).find((product) => product.nameFr === 'Niva')
    if (!niva) throw new Error('Niva missing from the seed')
    const variants = await db.getAllFromIndex('variants', 'by-product', niva.id)
    const base = variants[0]
    if (!base) throw new Error('Niva has no variant')

    // The operator has coloured the delivered model: the base variant adopts a
    // shade and a second shade is created for the same size.
    const coloured = {
      ...base,
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    }
    const secondShade = {
      ...base,
      id: 'shade-lin-160',
      isDefault: false,
      sortOrder: 1,
      optionFamily: 'Beige',
      optionLabel: 'Beige lin',
      optionLabelAr: 'بيج كتاني',
    }
    await db.put('variants', coloured)
    await db.put('variants', secondShade)
    // A version bump arrives: the merge must not touch the coloured model.
    const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
    await db.put('settings', { ...settings, catalogueVersion: CATALOGUE_VERSION - 1 }, SETTINGS_KEY)
    await db.clear('outbox')

    expect(await mergeCatalogue()).toBe(0)

    const after = await db.getAllFromIndex('variants', 'by-product', niva.id)
    // The two original sizes plus the operator's second shade: nothing lost.
    expect(after.map((variant) => variant.id)).toEqual(
      expect.arrayContaining([base.id, NIVA_180_ID, 'shade-lin-160']),
    )
    expect(after.find((variant) => variant.id === base.id)?.optionLabel).toBe('Beige sable')
    expect(after.find((variant) => variant.id === 'shade-lin-160')?.optionLabel).toBe('Beige lin')
    // Nothing was rewritten and nothing was queued for the cloud.
    expect(await db.getAll('outbox')).toEqual([])
  })

  it('inserts a missing bundled model without any colour (the catalogue stays colourless)', async () => {
    await seedCatalog()
    const db = await getDb()
    const hk = (await db.getAll('products')).find((product) => product.nameFr === 'HK')
    if (!hk) throw new Error('HK missing from the seed')
    const keys = await db.getAllKeysFromIndex('variants', 'by-product', hk.id)
    const tx = db.transaction(['products', 'variants'], 'readwrite')
    tx.objectStore('products').delete(hk.id)
    for (const key of keys) tx.objectStore('variants').delete(key)
    await tx.done
    const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
    await db.put('settings', { ...settings, catalogueVersion: CATALOGUE_VERSION - 1 }, SETTINGS_KEY)
    await db.clear('outbox')

    expect(await mergeCatalogue()).toBe(1)

    const reinserted = (await db.getAll('products')).find((product) => product.nameFr === 'HK')
    if (!reinserted) throw new Error('HK was not re-inserted')
    const rows = await db.getAllFromIndex('variants', 'by-product', reinserted.id)
    expect(rows.length).toBeGreaterThan(0)
    // The bundled catalogue ships no colour: a delivered model never invents one.
    for (const row of rows) {
      expect('optionFamily' in row).toBe(false)
      expect('optionLabel' in row).toBe(false)
    }
  })
})
