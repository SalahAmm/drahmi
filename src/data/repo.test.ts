import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it } from 'vitest'

import { businessDateOf, todayKey } from '@/domain/dates'
import { buildSaleViews, computeMetrics, computeSoldItems } from '@/domain/metrics'
import type { NewSaleInput, Settings } from '@/domain/types'

import { getDb } from './db'
import { cancelSale, createSale, deleteProduct, loadSnapshot, setLineCost } from './repo'
import { ensureSeeded, seedCatalog } from './seed-runner'
import { DEFAULT_SETTINGS } from './seed'

const settings: Settings = { ...DEFAULT_SETTINGS, dayStartHour: 0, floatDa: 0 }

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
})
