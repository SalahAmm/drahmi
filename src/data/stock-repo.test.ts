import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { businessDateOf, todayKey } from '@/domain/dates'
import {
  buildSaleViews,
  computeMetrics,
  expectedDrawer,
  type PeriodMetrics,
} from '@/domain/metrics'
import { buildStockIndex, isCounted, pendingQtyOf, stockQtyOf } from '@/domain/stock'
import type {
  NewSaleInput,
  NewSaleLineInput,
  Product,
  Settings,
  StockMovement,
  Variant,
} from '@/domain/types'

import { resetMonotonicClock } from './clock'
import { getDb } from './db'
import {
  backfillStockImpact,
  cancelSale,
  countStock,
  createSale,
  deliverSale,
  exportBackup,
  importBackup,
  isStockCountNeedsReconciliation,
  loadSnapshot,
  moveStock,
  receiveStock,
  removeStock,
  resetEverything,
  restoreVoidedSale,
  undoStockMovement,
  updateLine,
  voidMistakenSale,
} from './repo'
import { orderQtyOf, shelfQtyOf } from '@/domain/stock-view'
import { DEFAULT_SETTINGS } from './seed'

/**
 * The repository is where stock meets money, and the place where a mistake is
 * silent: a ledger row written with a price, a mirrored row pushed to the
 * cloud, or a sale refused because the shelf is empty would only show up weeks
 * later in the accounts. Every write is exercised against a real
 * (fake-indexeddb) database, and money invariants are asserted next to the
 * quantity ones.
 */

const settings: Settings = { ...DEFAULT_SETTINGS, dayStartHour: 0, floatDa: 0 }

const PRODUCT: Product = {
  id: 'product-1',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة طبية',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function variant(
  id: string,
  sizeLabel: string,
  availability: Variant['availability'],
  sortOrder: number,
): Variant {
  return {
    id,
    productId: PRODUCT.id,
    sizeLabel,
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability,
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const VARIANTS: Variant[] = [
  variant('variant-160', '160×190', 'stock', 0),
  variant('variant-180', '180×200', 'stock', 1),
  variant('variant-order', 'Sur mesure', 'commande', 2),
]

function saleLine(
  variantId: string | null,
  patch: Partial<NewSaleLineInput> = {},
): NewSaleLineInput {
  return {
    productId: variantId ? PRODUCT.id : null,
    variantId,
    nameFr: 'Matelas Ortho',
    nameAr: 'مرتبة طبية',
    emblem: 'ortho',
    sizeLabel: '160×190',
    unitPriceDa: 38_000,
    discountDa: 0,
    costDa: 28_000,
    qty: 1,
    categoryId: 'matelas',
    ...patch,
  }
}

function saleInput(overrides: Partial<NewSaleInput> = {}): NewSaleInput {
  return {
    lines: [saleLine('variant-160')],
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: 0,
    paymentKind: 'total',
    ...overrides,
  }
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
      'stockMovements',
      'linkedStock',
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
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
  ])
  await tx.done
}

async function seedCatalogue(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants', 'settings'], 'readwrite')
  tx.objectStore('products').put(PRODUCT)
  for (const item of VARIANTS) tx.objectStore('variants').put(item)
  tx.objectStore('settings').put(settings, 'app')
  await tx.done
}

/** Rows of the device's own ledger only (the mirror has its own store). */
async function ownLedger(): Promise<StockMovement[]> {
  const db = await getDb()
  return db.getAll('stockMovements')
}

/** The bed work queue of one cell, read through the domain projection. */
function pendingOf(
  rows: readonly StockMovement[],
  variantId = 'variant-order',
  stockId: 'stock1' | 'stock2' = 'stock1',
): { qty: number; counted: boolean } {
  return pendingQtyOf(buildStockIndex(rows), variantId, stockId)
}

/** The same queue as the screens read it: own ledger plus the linked mirror. */
async function pendingWithMirror(
  variantId = 'variant-order',
  stockId: 'stock1' | 'stock2' = 'stock1',
): Promise<{ qty: number; counted: boolean }> {
  const db = await getDb()
  const [own, linked] = await Promise.all([db.getAll('stockMovements'), db.getAll('linkedStock')])
  return pendingQtyOf(buildStockIndex(own, linked), variantId, stockId)
}

async function mirrorRow(patch: Partial<StockMovement> = {}): Promise<StockMovement> {
  const row: StockMovement = {
    id: 'mirror-1',
    stockId: 'stock1',
    variantId: 'variant-160',
    deltaQty: -2,
    kind: 'vente',
    active: true,
    saleId: 'remote-sale',
    saleLineId: 'remote-line',
    toStockId: null,
    note: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    businessDate: '2026-01-01',
    ...patch,
  }
  const db = await getDb()
  await db.put('linkedStock', row)
  return row
}

async function queuedStockRows(): Promise<{ entityId: string; active: unknown }[]> {
  const db = await getDb()
  const outbox = await db.getAll('outbox')
  return outbox
    .filter((item) => item.entity === 'stock_movement')
    .map((item) => ({
      entityId: item.entityId,
      active: (item.payload as StockMovement).active,
    }))
}

function metricsOf(
  snapshot: Awaited<ReturnType<typeof loadSnapshot>>,
  date = todayKey(settings.dayStartHour),
): PeriodMetrics {
  return computeMetrics(
    buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments),
    snapshot.payments,
    snapshot.movements,
    settings,
    date,
    date,
  )
}

beforeEach(async () => {
  await clearDatabase()
  await seedCatalogue()
})

describe('sale stock impact', () => {
  it('writes one ledger row per stocked line, beside the sale and its payment', async () => {
    const saleId = await createSale(
      saleInput({
        lines: [
          saleLine('variant-160', { stockId: 'stock2', qty: 2 }),
          saleLine('variant-180', { stockId: 'stock1' }),
        ],
        paymentDa: 20_000,
        paymentKind: 'avance',
      }),
      settings,
    )

    const snapshot = await loadSnapshot()
    const saleLines = snapshot.lines.filter((line) => line.saleId === saleId)
    expect(saleLines).toHaveLength(2)

    expect(snapshot.stockMovements).toHaveLength(2)
    const movement = snapshot.stockMovements.find((row) => row.variantId === 'variant-160')
    expect(movement).toMatchObject({
      // The line id makes the write idempotent: retries cannot double-count.
      id: saleLines.find((line) => line.variantId === 'variant-160')?.id,
      stockId: 'stock2',
      variantId: 'variant-160',
      deltaQty: -2,
      kind: 'vente',
      active: true,
      saleId,
      toStockId: null,
      note: null,
      businessDate: businessDateOf(new Date(), settings.dayStartHour),
    })
    expect(movement?.saleLineId).toBe(movement?.id)
    expect(snapshot.stockMovements.find((row) => row.variantId === 'variant-180')).toMatchObject({
      stockId: 'stock1',
      deltaQty: -1,
      saleId,
    })

    // The sale, its two lines, its payment and the two impacts all leave in the
    // same atomic write: the cloud can never see a sale without its quantity.
    const queued = await queuedStockRows()
    expect(queued.map((row) => row.entityId).sort()).toEqual(
      snapshot.stockMovements.map((row) => row.id).sort(),
    )
    expect(queued.every((row) => row.active === true)).toBe(true)
    const db = await getDb()
    const entities = (await db.getAll('outbox')).map((item) => item.entity)
    expect(entities.filter((entity) => entity === 'sale_line')).toHaveLength(2)
    expect(entities.filter((entity) => entity === 'payment')).toHaveLength(1)
    expect(entities).toContain('sale')
  })

  it('writes no impact for a line without a reserve', async () => {
    await createSale(
      saleInput({
        lines: [
          // A legacy/absolute sale path: no reserve named.
          saleLine('variant-160'),
          // A bed with `null` reserve: the sale is saved but nothing enters the
          // pending queue — the repository never guesses a reserve for a line.
          saleLine('variant-order', { stockId: null }),
        ],
      }),
      settings,
    )

    expect(await ownLedger()).toHaveLength(0)
    expect(await queuedStockRows()).toHaveLength(0)
  })

  it('enters a made-to-order size as a pending order, through delete and restore', async () => {
    // A bed is not a piece on a shelf: the sale creates a **pending order**
    // (`commande`, positive) that leaves the queue only when it is delivered.
    const saleId = await createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId: 'stock2' })],
      }),
      settings,
    )

    const afterSale = await ownLedger()
    expect(afterSale).toHaveLength(1)
    expect(afterSale[0]).toMatchObject({
      stockId: 'stock2',
      variantId: 'variant-order',
      deltaQty: 1,
      kind: 'commande',
      active: true,
    })
    // A live order has no close reason (absent is the same as null on read).
    expect(afterSale[0]?.deactivatedBy ?? null).toBeNull()
    expect(pendingOf(afterSale, 'variant-order', 'stock2')).toEqual({ qty: 1, counted: false })

    // A data-entry deletion releases the pending order with a restorable reason…
    await voidMistakenSale(saleId)
    expect((await ownLedger())[0]).toMatchObject({ active: false, deactivatedBy: 'cancel' })
    expect(pendingOf(await ownLedger(), 'variant-order', 'stock2').qty).toBe(0)

    // …and restoring the sale puts the order back, exactly once.
    await restoreVoidedSale(saleId)
    expect((await ownLedger())[0]).toMatchObject({ active: true, deactivatedBy: null })
    expect(pendingOf(await ownLedger(), 'variant-order', 'stock2').qty).toBe(1)
  })

  it('writes no impact for an unknown catalogue variant', async () => {
    await createSale(
      saleInput({
        lines: [saleLine('variant-ghost', { stockId: 'stock1' })],
      }),
      settings,
    )

    // The variant is no longer in the catalogue: the sale is saved (a sale never
    // blocks) but the ledger cannot attribute a quantity to a nature.
    expect(await ownLedger()).toHaveLength(0)
    expect(await queuedStockRows()).toHaveLength(0)
  })

  it('never blocks a sale because a reserve is empty or was never counted', async () => {
    // Count the cell at exactly zero, then sell one piece from it anyway.
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 0 }, settings)

    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1' })] }),
      settings,
    )
    expect(saleId).toBeTruthy()

    const ledger = await ownLedger()
    const impact = ledger.find((row) => row.saleId === saleId)
    expect(impact).toMatchObject({ active: true, deltaQty: -1 })
    // The deficit is a fact the owner must see, never a blocked counter.
    expect(stockQtyOf(ledger, 'variant-160', 'stock1')).toBe(-1)
  })

  it('keeps stock out of the money ledger and out of every total', async () => {
    const saleId = await createSale(
      saleInput({
        lines: [saleLine('variant-160', { stockId: 'stock1' })],
        paymentDa: 38_000,
      }),
      settings,
    )
    const before = await loadSnapshot()
    const beforeMetrics = metricsOf(before)
    const today = todayKey(settings.dayStartHour)
    const beforeDrawer = expectedDrawer(
      buildSaleViews(before.sales, before.lines, before.payments),
      before.payments,
      before.movements,
      settings,
      today,
    )
    expect(before.movements).toHaveLength(0)
    expect(beforeMetrics.ca).toBe(38_000)

    // A sale impact, an inventory, a reception and a transfer are pure quantity.
    await countStock({ variantId: 'variant-180', stockId: 'stock1', countedQty: 4 }, settings)
    await receiveStock({ variantId: 'variant-180', stockId: 'stock1', qty: 2 }, settings)
    await countStock({ variantId: 'variant-180', stockId: 'stock2', countedQty: 1 }, settings)
    await moveStock(
      { variantId: 'variant-180', fromStockId: 'stock1', toStockId: 'stock2', qty: 1 },
      settings,
    )

    const after = await loadSnapshot()
    expect(after.movements).toHaveLength(0)
    expect(after.payments).toHaveLength(before.payments.length)
    expect(metricsOf(after)).toEqual(beforeMetrics)
    expect(
      expectedDrawer(
        buildSaleViews(after.sales, after.lines, after.payments),
        after.payments,
        after.movements,
        settings,
        today,
      ),
    ).toBe(beforeDrawer)

    // And the ledger rows themselves carry no monetary column at all.
    for (const row of after.stockMovements) {
      for (const key of Object.keys(row)) {
        expect(key).not.toMatch(/amount|price|cost|da$|Da$/i)
      }
      expect(Number.isInteger(row.deltaQty)).toBe(true)
    }
    // The stock never reached the cash movements table, only `stockMovements`.
    expect(saleId).toBeTruthy()
  })
})

describe('cancellation and mistake deletion', () => {
  it('deactivates the sale impact on a refund and gives the pieces back', async () => {
    const saleId = await createSale(
      saleInput({
        lines: [saleLine('variant-160', { stockId: 'stock1', qty: 3 })],
        paymentDa: 114_000,
      }),
      settings,
    )
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(-3)

    await cancelSale(saleId, 114_000, 'Défaut', settings)

    const snapshot = await loadSnapshot()
    const impacts = snapshot.stockMovements.filter((row) => row.saleId === saleId)
    expect(impacts).toHaveLength(1)
    expect(impacts[0]).toMatchObject({ active: false, deactivatedBy: 'cancel' })
    expect(stockQtyOf(snapshot.stockMovements, 'variant-160', 'stock1')).toBe(0)
    // The refund is a money movement, the stock row is not.
    expect(snapshot.movements.filter((row) => row.saleId === saleId)).toHaveLength(1)
    // The deactivation is queued for the cloud as an update of the same impact.
    expect((await queuedStockRows()).some((row) => row.active === false)).toBe(true)
  })

  it('refuses a second refund and never writes a second cash or stock row', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1' })], paymentDa: 38_000 }),
      settings,
    )
    await cancelSale(saleId, 38_000, 'Défaut', settings)

    await expect(cancelSale(saleId, 38_000, 'Défaut', settings)).rejects.toThrow(
      'Vente déjà annulée',
    )

    const snapshot = await loadSnapshot()
    expect(snapshot.movements.filter((row) => row.saleId === saleId)).toHaveLength(1)
    expect(snapshot.stockMovements.filter((row) => row.saleId === saleId)).toHaveLength(1)
  })

  it('voids a mistaken sale, then restores its pieces exactly once', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1', qty: 2 })] }),
      settings,
    )

    await voidMistakenSale(saleId)
    let ledger = await ownLedger()
    expect(ledger.find((row) => row.saleId === saleId)).toMatchObject({
      active: false,
      deactivatedBy: 'cancel',
    })
    expect(stockQtyOf(ledger, 'variant-160', 'stock1')).toBe(0)
    expect((await queuedStockRows()).some((row) => row.active === false)).toBe(true)

    await restoreVoidedSale(saleId)
    const snapshot = await loadSnapshot()
    ledger = snapshot.stockMovements
    expect(ledger.find((row) => row.saleId === saleId)).toMatchObject({
      active: true,
      deactivatedBy: null,
    })
    expect(stockQtyOf(ledger, 'variant-160', 'stock1')).toBe(-2)
    // A second correction cycle toggles the same row: the ledger never grows a
    // duplicate impact for one sale line.
    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)
    expect(await ownLedger()).toHaveLength(1)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(-2)
  })

  it('keeps a single inactive impact through void → restore → refund', async () => {
    const saleId = await createSale(
      saleInput({
        lines: [saleLine('variant-160', { stockId: 'stock1', qty: 2 })],
        paymentDa: 76_000,
      }),
      settings,
    )

    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)
    await cancelSale(saleId, 76_000, 'Défaut', settings)

    const snapshot = await loadSnapshot()
    const impacts = snapshot.stockMovements.filter((row) => row.saleId === saleId)
    expect(impacts).toHaveLength(1)
    expect(impacts[0]?.active).toBe(false)
    // One sale, one impact: the quantity is not depleted twice.
    expect(stockQtyOf(snapshot.stockMovements, 'variant-160', 'stock1')).toBe(0)
    expect(snapshot.sales.find((sale) => sale.id === saleId)?.cancelKind).toBe('refund')
    await expect(cancelSale(saleId, 76_000, 'Défaut', settings)).rejects.toThrow(
      'Vente déjà annulée',
    )
  })

  it('invents no stock impact when restoring a legacy sale', async () => {
    const saleId = await createSale(saleInput(), settings)
    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)

    expect(await ownLedger()).toHaveLength(0)
    expect(await queuedStockRows()).toHaveLength(0)
  })

  it('refuses to refund a mistaken sale directly and writes no cash refund', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1' })], paymentDa: 38_000 }),
      settings,
    )
    await voidMistakenSale(saleId)

    // The mistake deletion took the payment out of the drawer: a refund now
    // would write a cash outflow that was never counted there.
    await expect(cancelSale(saleId, 38_000, 'Défaut', settings)).rejects.toThrow(
      'Rétablissez la vente avant de la rembourser',
    )

    const snapshot = await loadSnapshot()
    expect(snapshot.sales.find((sale) => sale.id === saleId)?.cancelKind).toBe('mistake')
    // No cash movement was invented, and the stock impact stays traceable.
    expect(snapshot.movements.filter((row) => row.saleId === saleId)).toHaveLength(0)
    expect(snapshot.stockMovements.find((row) => row.saleId === saleId)?.active).toBe(false)
  })

  it('rewrites a stock impact into a commande on an exchange to a made-to-order size', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1' })] }),
      settings,
    )
    const line = (await loadSnapshot()).lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')

    // The operator exchanges the stocked size for a made-to-order one: the
    // impact stops being a physical piece and becomes a pending order.
    await updateLine(line.id, {
      variantId: 'variant-order',
      sizeLabel: 'Sur mesure',
      costDa: null,
    })
    expect((await ownLedger()).find((row) => row.id === line.id)).toMatchObject({
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 1,
      active: true,
      deactivatedBy: null,
    })
    expect(pendingOf(await ownLedger()).qty).toBe(1)
    // The old size already got its piece back; the new size holds an order.
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(0)

    // A mistake deletion releases the pending order, a restore brings it back:
    // the exchange is not a permanent release any more.
    await voidMistakenSale(saleId)
    expect((await ownLedger()).find((row) => row.id === line.id)).toMatchObject({
      active: false,
      deactivatedBy: 'cancel',
      kind: 'commande',
    })
    expect(pendingOf(await ownLedger()).qty).toBe(0)

    await restoreVoidedSale(saleId)
    expect((await ownLedger()).find((row) => row.id === line.id)).toMatchObject({
      active: true,
      deactivatedBy: null,
      kind: 'commande',
    })
    expect(pendingOf(await ownLedger()).qty).toBe(1)
  })
})

describe('a size exchange keeps the impact in phase', () => {
  async function soldLine(variantId: string, stockId: 'stock1' | 'stock2' | null) {
    const saleId = await createSale(
      saleInput({ lines: [saleLine(variantId, { stockId, qty: 1 })] }),
      settings,
    )
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')
    return { saleId, line }
  }

  it('moves the impact to the new variant and keeps the original reserve', async () => {
    const { line } = await soldLine('variant-160', 'stock1')

    await updateLine(line.id, {
      variantId: 'variant-180',
      sizeLabel: '180×200',
      unitPriceDa: 44_000,
      discountDa: 0,
      costDa: 30_000,
    })

    const snapshot = await loadSnapshot()
    expect(snapshot.lines.find((item) => item.id === line.id)?.variantId).toBe('variant-180')
    const impact = snapshot.stockMovements.find((row) => row.id === line.id)
    expect(impact).toMatchObject({
      variantId: 'variant-180',
      stockId: 'stock1',
      deltaQty: -1,
      active: true,
    })
    // The old size gets its piece back; the new size loses one.
    expect(stockQtyOf(snapshot.stockMovements, 'variant-160', 'stock1')).toBe(0)
    expect(stockQtyOf(snapshot.stockMovements, 'variant-180', 'stock1')).toBe(-1)
  })

  it('rewrites the delta when the quantity is corrected', async () => {
    const { line } = await soldLine('variant-160', 'stock1')

    await updateLine(line.id, { qty: 3 })

    const impact = (await ownLedger()).find((row) => row.id === line.id)
    expect(impact?.deltaQty).toBe(-3)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(-3)
  })

  it('rewrites the kind and the sign when the exchange goes back to Sur Commande', async () => {
    const { line } = await soldLine('variant-160', 'stock1')

    await updateLine(line.id, {
      variantId: 'variant-order',
      sizeLabel: 'Sur mesure',
      costDa: null,
    })

    const snapshot = await loadSnapshot()
    const impact = snapshot.stockMovements.find((row) => row.id === line.id)
    expect(impact?.variantId).toBe('variant-order')
    // The physical model stored -1 pieces: a pending bed is +1 order. Writing
    // only `variantId` would keep a `vente` of -1 and no order at all.
    expect(impact).toMatchObject({ kind: 'commande', deltaQty: 1, active: true })
    expect(
      pendingQtyOf(buildStockIndex(snapshot.stockMovements), 'variant-order', 'stock1').qty,
    ).toBe(1)
    expect(stockQtyOf(snapshot.stockMovements, 'variant-160', 'stock1')).toBe(0)
  })

  it('creates the impact of a Sur Commande line exchanged for a stocked size', async () => {
    const { line } = await soldLine('variant-order', null)

    await updateLine(
      line.id,
      { variantId: 'variant-180', sizeLabel: '180×200', qty: 2 },
      { stockId: 'stock2' },
    )

    const impact = (await ownLedger()).find((row) => row.id === line.id)
    expect(impact).toMatchObject({
      id: line.id,
      stockId: 'stock2',
      variantId: 'variant-180',
      deltaQty: -2,
      kind: 'vente',
      active: true,
      deactivatedBy: null,
    })
  })

  it('keeps a made-to-order impact active when only its quantity or price is edited', async () => {
    // A bed sold from Stock 1: editing the price or the quantity must not be
    // mistaken for a size exchange, or the pending order would silently vanish.
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-order', { stockId: 'stock1' })] }),
      settings,
    )
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')

    await updateLine(line.id, { qty: 2, unitPriceDa: 41_000, discountDa: 500 })
    expect((await ownLedger())[0]).toMatchObject({
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 2,
      active: true,
      deactivatedBy: null,
    })
    expect(pendingOf(await ownLedger()).qty).toBe(2)

    await updateLine(line.id, { unitPriceDa: 39_000, discountDa: 0 })
    expect((await ownLedger())[0]).toMatchObject({
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 2,
      active: true,
      deactivatedBy: null,
    })
    expect(pendingOf(await ownLedger()).qty).toBe(2)
  })

  it('never guesses a reserve for a newly stocked line', async () => {
    const { line } = await soldLine('variant-order', null)

    await updateLine(line.id, { variantId: 'variant-180', sizeLabel: '180×200' })

    expect(await ownLedger()).toHaveLength(0)
  })

  it('creates a commande impact for a legacy line exchanged for a bed, then delivers it', async () => {
    // A line sold before the ledger (or a free line) has no impact. Exchanging
    // it for a bed with a chosen reserve must create the pending order, or the
    // buyer and the delivery would be lost.
    const { line, saleId } = await soldLine('variant-160', null)

    await updateLine(
      line.id,
      { variantId: 'variant-order', sizeLabel: 'Sur mesure', costDa: null },
      { stockId: 'stock2' },
    )

    const impact = (await ownLedger()).find((row) => row.id === line.id)
    expect(impact).toMatchObject({
      stockId: 'stock2',
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 1,
      active: true,
      deactivatedBy: null,
    })
    expect(pendingOf(await ownLedger(), 'variant-order', 'stock2').qty).toBe(1)

    // The order is real: it can be delivered and leaves the queue.
    await deliverSale(saleId)
    expect((await ownLedger()).find((row) => row.id === line.id)).toMatchObject({
      active: false,
      deactivatedBy: 'delivered',
    })
    expect(pendingOf(await ownLedger(), 'variant-order', 'stock2').qty).toBe(0)
  })

  it('does not reactivate the impact of a delivered sale', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-order', { stockId: 'stock1' })] }),
      settings,
    )
    const line = (await loadSnapshot()).lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')
    await deliverSale(saleId)

    // A delivered ticket is closed: an exchange would create an order that can
    // never be delivered again, so the impact must stay inactive.
    await updateLine(line.id, {
      variantId: 'variant-160',
      sizeLabel: '160×190',
      costDa: 28_000,
    })

    expect((await ownLedger()).find((row) => row.id === line.id)).toMatchObject({
      active: false,
      deactivatedBy: 'delivered',
    })
    expect(pendingOf(await ownLedger()).qty).toBe(0)
  })

  it('invents no impact for an unknown target variant', async () => {
    const { line } = await soldLine('variant-order', null)

    await updateLine(line.id, { variantId: 'variant-ghost' }, { stockId: 'stock1' })

    expect(await ownLedger()).toHaveLength(0)
  })

  it('keeps the impact inactive while the sale is cancelled', async () => {
    const { line, saleId } = await soldLine('variant-160', 'stock1')
    await cancelSale(saleId, 0, 'Défaut', settings)

    await updateLine(line.id, { qty: 2 })

    const impact = (await ownLedger()).find((row) => row.id === line.id)
    expect(impact).toMatchObject({ active: false, deltaQty: -2 })
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(0)
  })
})

describe('delivery of pending bed orders', () => {
  /** A bed sold from a reserve: one active `commande` row, qty 1. */
  async function sellBed(
    stockId: 'stock1' | 'stock2' = 'stock1',
    orderState: 'ordered' | null = 'ordered',
  ): Promise<string> {
    return createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId, qty: 1 })],
        clientName: 'Ali',
        orderState,
      }),
      settings,
    )
  }

  it('marks the sale delivered and releases the pending order once', async () => {
    const saleId = await sellBed('stock2')

    await deliverSale(saleId, { dayStartHour: settings.dayStartHour })

    const snapshot = await loadSnapshot()
    const sale = snapshot.sales.find((item) => item.id === saleId)
    expect(sale).toMatchObject({
      orderState: 'delivered',
      deliveryDate: businessDateOf(new Date(), settings.dayStartHour),
    })
    const impact = snapshot.stockMovements.find((row) => row.saleId === saleId)
    expect(impact).toMatchObject({ active: false, deactivatedBy: 'delivered' })
    expect(pendingOf(snapshot.stockMovements, 'variant-order', 'stock2').qty).toBe(0)
    // The release is queued for the cloud as an update of the same row.
    expect((await queuedStockRows()).some((row) => row.active === false)).toBe(true)

    // Idempotent: a second call writes nothing and never re-dates the delivery.
    const updatedAt = sale?.updatedAt
    await deliverSale(saleId, { dayStartHour: settings.dayStartHour })
    const again = await loadSnapshot()
    expect(again.sales.find((item) => item.id === saleId)?.updatedAt).toBe(updatedAt)
    expect(again.stockMovements.filter((row) => row.saleId === saleId)).toHaveLength(1)
  })

  it('dates the delivery on the shop day boundary, not the device hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      // 01:30 with an 03:00 shop day start: the delivery belongs to yesterday.
      vi.setSystemTime(new Date(2026, 2, 10, 1, 30, 0))
      resetMonotonicClock()
      const shopDaySettings: Settings = { ...settings, dayStartHour: 3 }
      const saleId = await createSale(
        saleInput({ lines: [saleLine('variant-order', { stockId: 'stock1' })] }),
        shopDaySettings,
      )

      await deliverSale(saleId, { dayStartHour: shopDaySettings.dayStartHour })

      const sale = (await loadSnapshot()).sales.find((item) => item.id === saleId)
      expect(sale?.deliveryDate).toBe('2026-03-09')
      // The same instant read without the shop boundary would say the 10th.
      expect(businessDateOf(new Date(), 0)).toBe('2026-03-10')
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves mattress pieces untouched in a multi-line sale', async () => {
    const saleId = await createSale(
      saleInput({
        lines: [
          saleLine('variant-160', { stockId: 'stock1', qty: 2 }),
          saleLine('variant-order', { stockId: 'stock1', qty: 1 }),
        ],
      }),
      settings,
    )

    await deliverSale(saleId)

    const ledger = await ownLedger()
    const mattress = ledger.find((row) => row.variantId === 'variant-160')
    const bed = ledger.find((row) => row.variantId === 'variant-order')
    // The mattress already left the shelf at sale time; only the bed order ends.
    expect(mattress).toMatchObject({ kind: 'vente', active: true, deltaQty: -2 })
    expect(bed).toMatchObject({ kind: 'commande', active: false, deactivatedBy: 'delivered' })
  })

  it('marks a legacy sale delivered without inventing a stock row', async () => {
    // A sale recorded before the ledger carries no impact: the delivery still
    // closes the ticket, and the ledger is left alone.
    const saleId = await createSale(saleInput(), settings)

    await deliverSale(saleId)

    const snapshot = await loadSnapshot()
    expect(snapshot.sales.find((item) => item.id === saleId)?.orderState).toBe('delivered')
    expect(snapshot.stockMovements).toHaveLength(0)
  })

  it('throws on an unknown sale', async () => {
    await expect(deliverSale('sale-ghost')).rejects.toThrow('Vente introuvable')
  })

  it('cannot deliver a sale that only exists in the linked shop mirror', async () => {
    // The owner sees the employee's pending order through the mirror, but its
    // ticket lives in the other shop: there is no local sale to mark delivered,
    // and the mirror is read-only. The employee delivers from his own app.
    await mirrorRow({
      id: 'remote-order',
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 1,
      stockId: 'stock1',
      saleId: 'remote-sale',
      saleLineId: 'remote-line',
    })

    await expect(deliverSale('remote-sale')).rejects.toThrow('Vente introuvable')
    // Nothing was written: the mirrored row is untouched and never queued.
    expect(await ownLedger()).toHaveLength(0)
    expect(await queuedStockRows()).toHaveLength(0)
  })

  it('closes the pending order with cancel when the sale is refunded first', async () => {
    const saleId = await sellBed()

    await cancelSale(saleId, 0, 'Défaut', settings)

    expect((await ownLedger())[0]).toMatchObject({ active: false, deactivatedBy: 'cancel' })
    expect(pendingOf(await ownLedger()).qty).toBe(0)
  })

  it('stays released when a delivered sale is voided and restored', async () => {
    const saleId = await sellBed()
    await deliverSale(saleId)

    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)

    // Restoring the ticket cannot undo a delivery: the order left for good.
    const snapshot = await loadSnapshot()
    expect(snapshot.sales.find((item) => item.id === saleId)?.canceledAt).toBeNull()
    expect((await ownLedger()).find((row) => row.saleId === saleId)).toMatchObject({
      active: false,
      deactivatedBy: 'delivered',
    })
    expect(pendingOf(await ownLedger()).qty).toBe(0)
  })
})

describe('counting a made-to-order cell', () => {
  async function sellBed(qty = 1, stockId: 'stock1' | 'stock2' = 'stock1'): Promise<string> {
    return createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId, qty })],
        clientName: 'Ali',
        orderState: 'ordered',
      }),
      settings,
    )
  }

  it('stores only the unnamed share of the typed count', async () => {
    await sellBed(1)
    const countMovement = await countStock(
      { variantId: 'variant-order', stockId: 'stock1', countedQty: 4 },
      settings,
    )

    // One active order explains a bed of the four: the baseline is 3, and the
    // displayed queue is baseline + orders = the typed 4.
    expect(countMovement).toMatchObject({ kind: 'inventaire', deltaQty: 3, active: true })
    expect(pendingOf(await ownLedger())).toEqual({ qty: 4, counted: true })
  })

  it('lowers the displayed queue when a pre-count order is delivered (regression)', async () => {
    // The order exists BEFORE the count: an absolute baseline would freeze the
    // queue for ever. The operator counted 2, one of them named.
    const saleId = await sellBed(1)
    await countStock({ variantId: 'variant-order', stockId: 'stock1', countedQty: 2 }, settings)
    expect(pendingOf(await ownLedger())).toEqual({ qty: 2, counted: true })

    await deliverSale(saleId)

    // Counted 2, delivered 1: one bed remains in the work queue.
    expect(pendingOf(await ownLedger())).toEqual({ qty: 1, counted: true })
  })

  it('follows a void and a restore of a pre-count order', async () => {
    const saleId = await sellBed(1)
    await countStock({ variantId: 'variant-order', stockId: 'stock1', countedQty: 2 }, settings)

    await voidMistakenSale(saleId)
    expect(pendingOf(await ownLedger())).toEqual({ qty: 1, counted: true })

    await restoreVoidedSale(saleId)
    expect(pendingOf(await ownLedger())).toEqual({ qty: 2, counted: true })
  })

  it('follows the refund of a pre-count order', async () => {
    const saleId = await sellBed(1)
    await countStock({ variantId: 'variant-order', stockId: 'stock1', countedQty: 2 }, settings)

    await cancelSale(saleId, 0, 'Défaut', settings)

    // Same trap through the refund path: the delivery/cancel dates do not
    // matter, only `active` does.
    expect(pendingOf(await ownLedger())).toEqual({ qty: 1, counted: true })
    expect((await ownLedger()).find((row) => row.saleId === saleId)).toMatchObject({
      active: false,
      deactivatedBy: 'cancel',
    })
  })

  it('subtracts the active orders of the linked shop from the baseline too', async () => {
    // The shared stock is one queue: the owner's count must not re-count the
    // employee's pending order.
    await mirrorRow({
      id: 'linked-order',
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 2,
      stockId: 'stock1',
      saleId: 'remote-sale',
      saleLineId: 'remote-line',
    })

    const countMovement = await countStock(
      { variantId: 'variant-order', stockId: 'stock1', countedQty: 5 },
      settings,
    )

    expect(countMovement.deltaQty).toBe(3)
    expect(await pendingWithMirror()).toEqual({ qty: 5, counted: true })

    // The employee delivers from his app: the mirrored row becomes inactive and
    // the owner's cell follows without any local write.
    await mirrorRow({
      id: 'linked-order',
      variantId: 'variant-order',
      kind: 'commande',
      deltaQty: 2,
      stockId: 'stock1',
      saleId: 'remote-sale',
      saleLineId: 'remote-line',
      active: false,
      deactivatedBy: 'delivered',
    })
    expect(await pendingWithMirror()).toEqual({ qty: 3, counted: true })
  })

  it('still stores an absolute count for a stock size (no regression)', async () => {
    const countMovement = await countStock(
      { variantId: 'variant-160', stockId: 'stock1', countedQty: 6 },
      settings,
    )

    expect(countMovement).toMatchObject({ kind: 'inventaire', deltaQty: 6 })
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(6)
  })

  it('counts an empty queue as a counted zero, never as a falsy missing number', async () => {
    await countStock({ variantId: 'variant-order', stockId: 'stock1', countedQty: 0 }, settings)

    expect(pendingOf(await ownLedger())).toEqual({ qty: 0, counted: true })
  })
})

describe('manual ledger operations', () => {
  it('counts an uncounted cell as its baseline and marks it counted', async () => {
    const movement = await countStock(
      { variantId: 'variant-160', stockId: 'stock1', countedQty: 7, note: 'Début' },
      settings,
    )

    expect(movement).toMatchObject({
      kind: 'inventaire',
      deltaQty: 7,
      active: true,
      saleId: null,
      saleLineId: null,
      toStockId: null,
      note: 'Début',
      stockId: 'stock1',
      variantId: 'variant-160',
    })
    expect(movement.businessDate).toBe(businessDateOf(new Date(), settings.dayStartHour))
    const ledger = await ownLedger()
    expect(isCounted(ledger, 'variant-160', 'stock1')).toBe(true)
    expect(stockQtyOf(ledger, 'variant-160', 'stock1')).toBe(7)
    expect((await queuedStockRows())[0]?.entityId).toBe(movement.id)
  })

  it('records an absolute count, including a recount with no change', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 7 }, settings)

    // A count stores the quantity read on the shelf, not a correction: the
    // ledger ignores every row older than it, so the operator can count twice
    // without ever adding or losing a piece.
    const correction = await countStock(
      { variantId: 'variant-160', stockId: 'stock1', countedQty: 4 },
      settings,
    )
    expect(correction.deltaQty).toBe(4)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(4)

    const same = await countStock(
      { variantId: 'variant-160', stockId: 'stock1', countedQty: 4 },
      settings,
    )
    expect(same.deltaQty).toBe(4)
    expect(await ownLedger()).toHaveLength(3)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(4)
  })

  it('does not shift a counted shelf when a pre-count linked sale arrives late', async () => {
    // The operator counted 10 this morning. At noon the employee's phone finally
    // syncs a sale of 2 that actually happened before the count. The shelf was
    // counted without those pieces already: applying the late row on top of the
    // count would subtract them twice (audit MAJOR-1).
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 10 }, settings)
    await mirrorRow({ deltaQty: -2, createdAt: '2026-01-01T10:00:00.000Z' })

    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(10)
    expect(
      stockQtyOf(
        [...(await ownLedger()), ...(await (await getDb()).getAll('linkedStock'))],
        'variant-160',
        'stock1',
      ),
    ).toBe(10)

    // A sale that really happens after the count still subtracts.
    await mirrorRow({
      id: 'mirror-2',
      deltaQty: -1,
      createdAt: new Date(Date.now() + 60_000).toISOString(),
    })
    expect(
      stockQtyOf(
        [...(await ownLedger()), ...(await (await getDb()).getAll('linkedStock'))],
        'variant-160',
        'stock1',
      ),
    ).toBe(9)
  })

  it('receives into an uncounted cell as a reception, never a baseline (ADR 0013)', async () => {
    const baseline = await receiveStock(
      { variantId: 'variant-160', stockId: 'stock1', qty: 5 },
      settings,
    )

    // A baseline would erase every earlier movement from the projection; a
    // reception adds up and the cell stays "not counted" until a real count.
    expect(baseline.kind).toBe('reception')
    expect(baseline.deltaQty).toBe(5)
    expect(isCounted(await ownLedger(), 'variant-160', 'stock1')).toBe(false)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(5)
  })

  it('receives into a counted cell as a reception', async () => {
    await receiveStock({ variantId: 'variant-160', stockId: 'stock1', qty: 5 }, settings)

    const reception = await receiveStock(
      { variantId: 'variant-160', stockId: 'stock1', qty: 3 },
      settings,
    )

    expect(reception.kind).toBe('reception')
    expect(reception.deltaQty).toBe(3)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(8)
  })

  it('refuses a non-positive reception or transfer', async () => {
    await expect(
      receiveStock({ variantId: 'variant-160', stockId: 'stock1', qty: 0 }, settings),
    ).rejects.toThrow('Quantité invalide')
    await expect(
      receiveStock({ variantId: 'variant-160', stockId: 'stock1', qty: -2 }, settings),
    ).rejects.toThrow('Quantité invalide')
    await expect(
      moveStock(
        { variantId: 'variant-160', fromStockId: 'stock1', toStockId: 'stock2', qty: 0 },
        settings,
      ),
    ).rejects.toThrow('Quantité invalide')
    expect(await ownLedger()).toHaveLength(0)
  })

  it('requires both cells to be counted before moving pieces', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 4 }, settings)

    await expect(
      moveStock(
        { variantId: 'variant-160', fromStockId: 'stock1', toStockId: 'stock2', qty: 1 },
        settings,
      ),
    ).rejects.toThrow('Comptez les deux stocks avant de déplacer.')

    // Counting the destination makes the transfer legal.
    await countStock({ variantId: 'variant-160', stockId: 'stock2', countedQty: 0 }, settings)
    await expect(
      moveStock(
        { variantId: 'variant-160', fromStockId: 'stock1', toStockId: 'stock2', qty: 1 },
        settings,
      ),
    ).resolves.toBeTruthy()
    expect(await ownLedger()).toHaveLength(3)
  })

  it('writes one transfer row that empties the source and fills the destination', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 10 }, settings)
    await countStock({ variantId: 'variant-160', stockId: 'stock2', countedQty: 2 }, settings)

    const transfer = await moveStock(
      { variantId: 'variant-160', fromStockId: 'stock1', toStockId: 'stock2', qty: 4 },
      settings,
    )

    expect(transfer).toMatchObject({
      kind: 'transfert',
      stockId: 'stock1',
      toStockId: 'stock2',
      deltaQty: -4,
      active: true,
    })
    const ledger = await ownLedger()
    expect(stockQtyOf(ledger, 'variant-160', 'stock1')).toBe(6)
    expect(stockQtyOf(ledger, 'variant-160', 'stock2')).toBe(6)
    // Pieces are conserved, not duplicated.
    expect(buildStockIndex(ledger).piecesByStock).toEqual({ stock1: 6, stock2: 6 })
    expect(await queuedStockRows()).toHaveLength(3)
  })

  it('refuses to move a reserve into itself', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 4 }, settings)

    await expect(
      moveStock(
        { variantId: 'variant-160', fromStockId: 'stock1', toStockId: 'stock1', qty: 1 },
        settings,
      ),
    ).rejects.toThrow('Réserve identique')
  })
})

describe('backups and resets', () => {
  it('exports version 2 with the ledger and without the mirror', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 6 }, settings)
    await mirrorRow()

    const parsed = JSON.parse(await exportBackup()) as Record<string, unknown>

    expect(parsed.version).toBe(2)
    expect(parsed.stockMovements).toHaveLength(1)
    expect(JSON.stringify(parsed.stockMovements)).not.toContain('mirror-1')
    // The linked shop's ledger is derived data on this device: never a backup.
    expect(parsed).not.toHaveProperty('linkedStock')
  })

  it('round-trips the ledger through export and import', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 6 }, settings)
    const backup = await exportBackup()
    const before = await ownLedger()

    await clearDatabase()
    await seedCatalogue()
    await importBackup(backup)

    const after = await loadSnapshot()
    expect(after.stockMovements).toEqual(before)
    expect(stockQtyOf(after.stockMovements, 'variant-160', 'stock1')).toBe(6)
    // A restored backup is re-uploaded: the ledger is not silently left out.
    expect((await queuedStockRows()).map((row) => row.entityId)).toEqual(
      before.map((row) => row.id),
    )
  })

  it('round-trips a delivered commande through export and import', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-order', { stockId: 'stock1' })] }),
      settings,
    )
    await deliverSale(saleId)
    const before = await ownLedger()
    expect(before[0]).toMatchObject({ kind: 'commande', deactivatedBy: 'delivered' })

    const backup = await exportBackup()
    await clearDatabase()
    await seedCatalogue()
    await importBackup(backup)

    const after = await loadSnapshot()
    expect(after.stockMovements).toEqual(before)
    // The delivered state of the ticket travels with the backup too.
    expect(after.sales.find((sale) => sale.id === saleId)?.orderState).toBe('delivered')
    expect(pendingOf(after.stockMovements).qty).toBe(0)
  })

  it('preserves the local ledger when importing a version-1 backup', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 6 }, settings)
    const before = await ownLedger()
    await mirrorRow()

    // A backup written before the stock feature: no `stockMovements` key at all.
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 1,
        settings,
        products: [PRODUCT],
        variants: VARIANTS,
      }),
    )

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toEqual(before)
    // The mirror is derived and must not survive a full restore.
    const db = await getDb()
    expect(await db.getAll('linkedStock')).toHaveLength(0)
  })

  it('empties both stock stores on a reset, with no seeded quantities', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 6 }, settings)
    await mirrorRow()

    await resetEverything(settings)

    const db = await getDb()
    expect(await db.count('stockMovements')).toBe(0)
    expect(await db.count('linkedStock')).toBe(0)
    // The catalogue comes back; the ledger does not.
    expect((await loadSnapshot()).products.length).toBeGreaterThan(0)
  })
})

describe('stock v5 commands (ADR 0013)', () => {
  it('removes counted shelf pieces as a negative reception', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 5 }, settings)

    const removed = await removeStock(
      { variantId: 'variant-160', stockId: 'stock1', qty: 2 },
      settings,
    )

    expect(removed.kind).toBe('reception')
    expect(removed.deltaQty).toBe(-2)
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(3)
  })

  it('refuses a removal from an uncounted shelf (any variant, ADR 0014)', async () => {
    await expect(
      removeStock({ variantId: 'variant-160', stockId: 'stock1', qty: 1 }, settings),
    ).rejects.toThrow('Comptez d’abord ce stock.')
    // A bed-default variant can hold shelf pieces too — but only a shelf
    // count (not an orders count) proves them.
    await expect(
      removeStock({ variantId: 'variant-order', stockId: 'stock1', qty: 1 }, settings),
    ).rejects.toThrow('Comptez d’abord ce stock.')
  })

  it('undoes only the last manual action, idempotently', async () => {
    const counted = await countStock(
      { variantId: 'variant-160', stockId: 'stock1', countedQty: 5 },
      settings,
    )
    const received = await receiveStock(
      { variantId: 'variant-160', stockId: 'stock1', qty: 3 },
      settings,
    )
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(8)

    // The count is no longer the last manual action: refused.
    expect(await undoStockMovement(counted.id)).toBeNull()
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(8)

    const undone = await undoStockMovement(received.id)
    expect(undone?.active).toBe(false)
    expect(undone?.deactivatedBy).toBe('cancel')
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(5)

    // Already inactive: no-op.
    expect(await undoStockMovement(received.id)).toBeNull()
  })

  it('never undoes a sale impact through the stock undo', async () => {
    await countStock({ variantId: 'variant-160', stockId: 'stock1', countedQty: 5 }, settings)
    await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1' })] }),
      settings,
    )
    const saleLineId = (await loadSnapshot()).lines[0]?.id ?? ''
    expect(saleLineId).not.toBe('')

    expect(await undoStockMovement(saleLineId)).toBeNull()
    expect(stockQtyOf(await ownLedger(), 'variant-160', 'stock1')).toBe(4)
  })

  it('refuses a bed count below the named orders and writes nothing', async () => {
    await createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId: 'stock1', qty: 2 })],
        clientName: 'Ali',
        orderState: 'ordered',
      }),
      settings,
    )
    const before = await ownLedger()

    let caught: unknown = null
    try {
      await countStock({ variantId: 'variant-order', stockId: 'stock1', countedQty: 1 }, settings)
    } catch (error) {
      caught = error
    }

    expect(isStockCountNeedsReconciliation(caught)).toBe(true)
    expect(await ownLedger()).toEqual(before)
    // Counting at (or above) the named orders still works.
    await countStock({ variantId: 'variant-order', stockId: 'stock1', countedQty: 2 }, settings)
    expect(
      orderQtyOf(buildStockIndex(await ownLedger()), 'variant-order', 'stock1', 'commande'),
    ).toBe(2)
  })

  it('backfills the missing impact of a bed sale exactly once', async () => {
    await createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId: null, qty: 1 })],
        clientName: 'Karim',
        orderState: 'ordered',
      }),
      settings,
    )
    const line = (await loadSnapshot()).lines[0]
    if (!line) throw new Error('sale line missing')
    expect(
      orderQtyOf(buildStockIndex(await ownLedger()), 'variant-order', 'stock2', 'commande'),
    ).toBe(0)

    const created = await backfillStockImpact({ saleLineId: line.id, stockId: 'stock2' }, settings)
    expect(created?.kind).toBe('commande')
    expect(created?.deltaQty).toBe(1)
    expect(created?.id).toBe(line.id)
    expect(
      orderQtyOf(buildStockIndex(await ownLedger()), 'variant-order', 'stock2', 'commande'),
    ).toBe(1)

    // Deterministic id: a second repair is a no-op, never a double count.
    expect(
      await backfillStockImpact({ saleLineId: line.id, stockId: 'stock2' }, settings),
    ).toBeNull()
    expect(
      orderQtyOf(buildStockIndex(await ownLedger()), 'variant-order', 'stock2', 'commande'),
    ).toBe(1)
  })

  it('sells a made-to-order variant from the shelf when the line chooses stock (ADR 0014)', async () => {
    await countStock(
      { variantId: 'variant-order', stockId: 'stock1', countedQty: 3, countScope: 'shelf' },
      settings,
    )

    await createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId: 'stock1', saleNature: 'stock' })],
      }),
      settings,
    )

    const [impact] = (await ownLedger()).filter((row) => row.kind === 'vente')
    expect(impact).toMatchObject({ stockId: 'stock1', deltaQty: -1 })
    expect(shelfQtyOf(await ownLedger(), 'variant-order', 'stock1', 'commande').qty).toBe(2)
    const line = (await loadSnapshot()).lines[0]
    expect(line?.saleNature).toBe('stock')
  })

  it('sells a shelf variant as a pending order when the line chooses commande (ADR 0014)', async () => {
    await createSale(
      saleInput({
        lines: [saleLine('variant-160', { stockId: 'stock2', saleNature: 'commande' })],
        clientName: 'Sara',
        orderState: 'ordered',
      }),
      settings,
    )

    const index = buildStockIndex(await ownLedger())
    expect(orderQtyOf(index, 'variant-160', 'stock2', 'stock')).toBe(1)
    // The shelf sum is untouched: no piece left it.
    expect(shelfQtyOf(await ownLedger(), 'variant-160', 'stock2', 'stock').qty).toBe(0)
  })

  it('keeps shelf and orders baselines independent on one mixed cell (ADR 0014)', async () => {
    // A bought bed counted on the shelf…
    await countStock(
      { variantId: 'variant-order', stockId: 'stock1', countedQty: 2, countScope: 'shelf' },
      settings,
    )
    // …and one workshop order sold the same day.
    await createSale(
      saleInput({
        lines: [saleLine('variant-order', { stockId: 'stock1', saleNature: 'commande' })],
        orderState: 'ordered',
      }),
      settings,
    )
    // Counting the orders queue (1 named) must not move the shelf baseline.
    await countStock(
      { variantId: 'variant-order', stockId: 'stock1', countedQty: 1, countScope: 'orders' },
      settings,
    )

    const index = buildStockIndex(await ownLedger())
    expect(shelfQtyOf(await ownLedger(), 'variant-order', 'stock1', 'commande').qty).toBe(2)
    expect(orderQtyOf(index, 'variant-order', 'stock1', 'commande')).toBe(1)
  })

  it('persists the per-line note on the sale line (ADR 0014)', async () => {
    await createSale(
      saleInput({
        lines: [
          saleLine('variant-order', {
            stockId: 'stock1',
            saleNature: 'commande',
            lineNote: 'Beige sable, pieds bois',
          }),
        ],
        orderState: 'ordered',
      }),
      settings,
    )

    const line = (await loadSnapshot()).lines[0]
    expect(line?.lineNote).toBe('Beige sable, pieds bois')
    expect(line?.saleNature).toBe('commande')
  })
})
