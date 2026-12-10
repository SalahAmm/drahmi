import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_CATEGORIES, resolveCategories } from '@/domain/categories'
import { businessDateOf, todayKey } from '@/domain/dates'
import {
  buildSaleViews,
  computeMetrics,
  computeSoldItems,
  expectedDrawer,
  mistakeVoidedSaleIds,
} from '@/domain/metrics'
import type { Category, NewSaleInput, Settings } from '@/domain/types'

import { getDb } from './db'
import {
  cancelSale,
  createSale,
  deleteProduct,
  exportBackup,
  importBackup,
  loadSnapshot,
  resetEverything,
  restoreVoidedSale,
  saveSettings,
  setLineCost,
  voidMistakenSale,
} from './repo'
import { ensureSeeded, seedCatalog } from './seed-runner'
import { DEFAULT_SETTINGS } from './seed'

const settings: Settings = { ...DEFAULT_SETTINGS, dayStartHour: 0, floatDa: 0 }

/** The three defaults (one renamed) plus one custom category. */
function customCategories(): Category[] {
  return [
    { id: 'matelas', nameFr: 'Matelas & sommiers', nameAr: 'مراتب', sortOrder: 0 },
    { id: 'lits', nameFr: 'Lits & commandes', nameAr: 'أسرّة وطلبات', sortOrder: 1 },
    { id: 'autre', nameFr: 'Autres', nameAr: 'أخرى', sortOrder: 2 },
    { id: 'salon', nameFr: 'Salon', nameAr: 'صالون', sortOrder: 3 },
  ]
}

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'outbox',
      'settings',
      'stockMovements',
      'linkedStock',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

async function firstVariant() {
  const snapshot = await loadSnapshot()
  const product = snapshot.products[0]
  const variant = snapshot.variants.find((item) => item.productId === product?.id)
  if (!product || !variant) throw new Error('Seed missing')
  return { product, variant }
}

function avanceSale(
  variantId: string,
  productId: string,
  price: number,
  cost: number,
  paid: number,
): NewSaleInput {
  return {
    lines: [
      {
        productId,
        variantId,
        nameFr: 'Matelas Ortho Confort',
        nameAr: 'مرتبة طبية مريحة',
        emblem: 'ortho',
        sizeLabel: '160×190',
        unitPriceDa: price,
        discountDa: 0,
        costDa: cost,
        qty: 1,
        categoryId: 'matelas',
      },
    ],
    clientName: 'Karim',
    clientPhone: '0550 00 00 00',
    note: null,
    orderState: 'ordered',
    deliveryDate: null,
    paymentDa: paid,
    paymentKind: 'avance',
  }
}

describe('local repository', () => {
  beforeEach(async () => {
    await clearDatabase()
    await seedCatalog()
    await ensureSeeded()
  })

  it('seeds the Algerian catalog once', async () => {
    const snapshot = await loadSnapshot()
    expect(snapshot.products).toHaveLength(30)
    expect(snapshot.variants.length).toBeGreaterThanOrEqual(114)
    expect(snapshot.outboxPending).toBe(0)
  })

  it('persists a sale with its payment and outbox entries', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 38_000, 28_000, 20_000),
      settings,
    )

    const snapshot = await loadSnapshot()
    const views = buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments)
    const view = views.find((item) => item.sale.id === saleId)

    expect(view?.paidDa).toBe(20_000)
    expect(view?.resteDa).toBe(18_000)
    expect(view?.marginDa).toBe(10_000)
    expect(snapshot.sales[0]?.businessDate).toBe(businessDateOf(new Date(), 0))
    expect(snapshot.outboxPending).toBeGreaterThanOrEqual(2)
  })

  it('keeps the historical cost snapshot when the catalog changes', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 38_000, 28_000, 38_000),
      settings,
    )

    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    expect(line?.costDa).toBe(28_000)

    // Simulate a later catalog cost update: the sale must keep its snapshot.
    const db = await getDb()
    await db.put('variants', {
      ...variant,
      costPriceDa: 31_500,
      updatedAt: new Date().toISOString(),
    })

    const after = await loadSnapshot()
    const sameLine = after.lines.find((item) => item.saleId === saleId)
    expect(sameLine?.costDa).toBe(28_000)
  })

  it('marks cost as resolved on the sale line', async () => {
    const { product, variant } = await firstVariant()
    const input = avanceSale(variant.id, product.id, 50_000, 0, 0)
    input.lines = input.lines.map((line) => ({
      ...line,
      costDa: null,
      nameFr: 'Lit Capitonné',
    }))
    input.orderState = 'ordered'
    input.paymentKind = 'avance'
    const saleId = await createSale(input, settings)

    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Line missing')
    expect(line.costDa).toBeNull()

    await setLineCost(line.id, 45_000)
    const after = await loadSnapshot()
    expect(after.lines.find((item) => item.saleId === saleId)?.costDa).toBe(45_000)
  })

  it('keeps sold items after the catalog product is deleted', async () => {
    const { product, variant } = await firstVariant()
    await createSale(avanceSale(variant.id, product.id, 38_000, 28_000, 38_000), settings)
    await deleteProduct(product.id)

    const snapshot = await loadSnapshot()
    expect(snapshot.products.find((item) => item.id === product.id)).toBeUndefined()

    const items = computeSoldItems(
      buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments),
      todayKey(0),
      todayKey(0),
    )
    expect(items).toHaveLength(1)
    expect(items[0]?.nameFr).toBe('Matelas Ortho Confort')
    expect(items[0]?.priceDa).toBe(38_000)
    expect(items[0]?.marginDa).toBe(10_000)
  })

  it('cancels a below-cost sale without double-counting the loss', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 26_000, 28_000, 26_000),
      settings,
    )

    const before = await loadSnapshot()
    const beforeMetrics = computeMetrics(
      buildSaleViews(before.sales, before.lines, before.payments),
      before.payments,
      before.movements,
      settings,
      todayKey(0),
      todayKey(0),
    )
    expect(beforeMetrics.faydaNette).toBe(-2_000)

    await cancelSale(saleId, 26_000, 'Erreur de saisie', settings)
    const after = await loadSnapshot()
    const refund = after.movements.find((movement) => movement.saleId === saleId)

    expect(refund?.category).toBe('remboursement')
    expect(refund?.amountDa).toBe(26_000)
    expect(refund?.marginDeltaDa).toBeNull()

    const afterMetrics = computeMetrics(
      buildSaleViews(after.sales, after.lines, after.payments),
      after.payments,
      after.movements,
      settings,
      todayKey(0),
      todayKey(0),
    )
    expect(afterMetrics.faydaNette).toBe(0)
  })

  it('deletes a mistaken sale from totals and drawer without a cash movement', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 38_000, 28_000, 38_000),
      settings,
    )
    const today = todayKey(0)

    const before = await loadSnapshot()
    const beforeViews = buildSaleViews(before.sales, before.lines, before.payments)
    expect(expectedDrawer(beforeViews, before.payments, before.movements, settings, today)).toBe(
      38_000,
    )

    await voidMistakenSale(saleId)

    const after = await loadSnapshot()
    const sale = after.sales.find((item) => item.id === saleId)
    expect(sale?.canceledAt).toBeTruthy()
    expect(sale?.cancelKind).toBe('mistake')
    expect(sale?.cancelReason).toBe('Erreur de saisie')

    // Nothing is hard-deleted and no cash movement is invented.
    expect(after.lines.filter((line) => line.saleId === saleId)).toHaveLength(1)
    expect(after.payments.filter((payment) => payment.saleId === saleId)).toHaveLength(1)
    expect(after.movements.filter((movement) => movement.saleId === saleId)).toHaveLength(0)

    // The row is queued for the cloud as an update, never as a delete.
    const db = await getDb()
    const queued = (await db.getAll('outbox')).filter((item) => item.entityId === saleId)
    expect(queued.length).toBeGreaterThan(0)
    expect(queued.every((item) => item.op === 'upsert')).toBe(true)
    expect(queued.some((item) => item.syncedAt == null)).toBe(true)

    const afterViews = buildSaleViews(after.sales, after.lines, after.payments)
    expect(mistakeVoidedSaleIds(afterViews)).toEqual(new Set([saleId]))
    expect(expectedDrawer(afterViews, after.payments, after.movements, settings, today)).toBe(0)
    expect(computeSoldItems(afterViews, today, today)).toHaveLength(0)
    const metrics = computeMetrics(
      afterViews,
      after.payments,
      after.movements,
      settings,
      today,
      today,
    )
    expect(metrics.ca).toBe(0)
    expect(metrics.encaisse).toBe(0)
    expect(metrics.faydaNette).toBe(0)

    // Deleting twice is refused, not silently ignored.
    await expect(voidMistakenSale(saleId)).rejects.toThrow('Vente déjà annulée')
  })

  it('restores a sale deleted by mistake with its cash and its archive row', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 38_000, 28_000, 38_000),
      settings,
    )
    const today = todayKey(0)
    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)

    const restored = await loadSnapshot()
    const sale = restored.sales.find((item) => item.id === saleId)
    expect(sale?.canceledAt).toBeNull()
    expect(sale?.cancelKind).toBeNull()

    const views = buildSaleViews(restored.sales, restored.lines, restored.payments)
    expect(computeSoldItems(views, today, today)).toHaveLength(1)
    expect(expectedDrawer(views, restored.payments, restored.movements, settings, today)).toBe(
      38_000,
    )

    // Restoring a classic refund cancellation is refused: it is not a mistake.
    await cancelSale(saleId, 38_000, 'Défaut', settings)
    await expect(restoreVoidedSale(saleId)).rejects.toThrow('Seule une suppression par erreur')
  })

  it('refuses to delete a sale sold under its cost', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 26_000, 28_000, 26_000),
      settings,
    )

    await expect(voidMistakenSale(saleId)).rejects.toThrow('perte')

    const after = await loadSnapshot()
    expect(after.sales.find((item) => item.id === saleId)?.canceledAt).toBeNull()
    expect(after.movements).toHaveLength(0)
  })

  it('keeps a real refund a refund even after a restored deletion', async () => {
    const { product, variant } = await firstVariant()
    const saleId = await createSale(
      avanceSale(variant.id, product.id, 38_000, 28_000, 38_000),
      settings,
    )
    const today = todayKey(0)

    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)
    await cancelSale(saleId, 38_000, 'Défaut', settings)

    const snapshot = await loadSnapshot()
    expect(snapshot.sales.find((item) => item.id === saleId)?.cancelKind).toBe('refund')

    const views = buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments)
    expect(mistakeVoidedSaleIds(views)).toEqual(new Set())
    // The payment stays cash and the refund movement cancels it out: float only.
    expect(expectedDrawer(views, snapshot.payments, snapshot.movements, settings, today)).toBe(0)
  })

  it('stores and reloads custom categories in settings', async () => {
    const categories = customCategories()
    await saveSettings({ ...settings, categories })

    const snapshot = await loadSnapshot()

    expect(snapshot.settings.categories).toEqual(categories)
  })

  it('round-trips custom categories through export and import', async () => {
    const categories = customCategories()
    await saveSettings({ ...settings, categories })
    const backup = await exportBackup()

    // Overwrite with the defaults, then restore the backup: the restored
    // settings must be the parsed backup, never a normalised version.
    await saveSettings({ ...settings, categories: [...DEFAULT_CATEGORIES] })
    await importBackup(backup)

    const snapshot = await loadSnapshot()
    expect(snapshot.settings.categories).toEqual(categories)
  })

  it('imports an old backup whose settings have no categories', async () => {
    const legacySettings: Settings = {
      shopName: DEFAULT_SETTINGS.shopName,
      language: DEFAULT_SETTINGS.language,
      theme: DEFAULT_SETTINGS.theme,
      currency: DEFAULT_SETTINGS.currency,
      dayStartHour: DEFAULT_SETTINGS.dayStartHour,
      floatDa: DEFAULT_SETTINGS.floatDa,
      onboarded: DEFAULT_SETTINGS.onboarded,
      createdAt: DEFAULT_SETTINGS.createdAt,
      version: 1,
    }

    await importBackup(
      JSON.stringify({ app: 'drahmi', version: 1, settings: legacySettings, products: [] }),
    )

    const snapshot = await loadSnapshot()
    expect(snapshot.settings.categories).toBeUndefined()
    // The domain resolver supplies the three base categories on read.
    expect(resolveCategories(snapshot.settings)).toEqual([...DEFAULT_CATEGORIES])
  })

  it('marks a data reset as device-local and restores the default categories', async () => {
    await saveSettings({ ...settings, categories: customCategories() })
    const before = Date.now()

    await resetEverything(settings)

    const snapshot = await loadSnapshot()
    expect(snapshot.settings.categories).toEqual([...DEFAULT_CATEGORIES])
    expect(snapshot.settings.remoteImportedAt).toBeTruthy()
    expect(Date.parse(snapshot.settings.remoteImportedAt ?? '')).toBeGreaterThanOrEqual(before)
    // The catalogue is seeded again and the marker survives the version stamp.
    expect(snapshot.products).toHaveLength(30)
    expect(snapshot.settings.catalogueVersion).toBeGreaterThan(0)
  })
})
