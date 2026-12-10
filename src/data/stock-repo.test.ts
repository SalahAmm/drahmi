import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it } from 'vitest'

import { businessDateOf, todayKey } from '@/domain/dates'
import {
  buildSaleViews,
  computeMetrics,
  expectedDrawer,
  type PeriodMetrics,
} from '@/domain/metrics'
import { buildStockIndex, isCounted, stockQtyOf } from '@/domain/stock'
import type {
  NewSaleInput,
  NewSaleLineInput,
  Product,
  Settings,
  StockMovement,
  Variant,
} from '@/domain/types'

import { getDb } from './db'
import {
  cancelSale,
  countStock,
  createSale,
  exportBackup,
  importBackup,
  loadSnapshot,
  moveStock,
  receiveStock,
  resetEverything,
  restoreVoidedSale,
  updateLine,
  voidMistakenSale,
} from './repo'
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
          // A `Sur Commande` size with `null` reserve: the catalogue label is a
          // sales mode, so this line simply has no provenance, not "no stock".
          saleLine('variant-order', { stockId: null }),
        ],
      }),
      settings,
    )

    expect(await ownLedger()).toHaveLength(0)
    expect(await queuedStockRows()).toHaveLength(0)
  })

  it('tracks a made-to-order size sold from a reserve, through delete and restore', async () => {
    // The operator sold a bed that had arrived early: the `commande` label does
    // not stop it from leaving Stock 2.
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
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
    // A live sale has no close reason (absent is the same as null on read).
    expect(afterSale[0]?.deactivatedBy ?? null).toBeNull()
    expect(stockQtyOf(afterSale, 'variant-order', 'stock2')).toBe(-1)

    // A data-entry deletion closes the impact with a restorable reason…
    await voidMistakenSale(saleId)
    expect((await ownLedger())[0]).toMatchObject({ active: false, deactivatedBy: 'cancel' })
    expect(stockQtyOf(await ownLedger(), 'variant-order', 'stock2')).toBe(0)

    // …and restoring the sale re-opens it, exactly once.
    await restoreVoidedSale(saleId)
    expect((await ownLedger())[0]).toMatchObject({ active: true, deactivatedBy: null })
    expect(stockQtyOf(await ownLedger(), 'variant-order', 'stock2')).toBe(-1)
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

  it('keeps an exchanged Sur Commande impact inactive through void and restore', async () => {
    const saleId = await createSale(
      saleInput({ lines: [saleLine('variant-160', { stockId: 'stock1' })] }),
      settings,
    )
    const line = (await loadSnapshot()).lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')

    // The operator exchanges the stocked size for a made-to-order one: the
    // impact stops counting but stays attached to the line.
    await updateLine(line.id, {
      variantId: 'variant-order',
      sizeLabel: 'Sur mesure',
      costDa: null,
    })
    expect((await ownLedger()).find((row) => row.id === line.id)).toMatchObject({
      variantId: 'variant-order',
      active: false,
    })

    await voidMistakenSale(saleId)
    await restoreVoidedSale(saleId)

    // Restoring the sale must not resurrect an impact on a `commande` size: the
    // exchange already released it, so the row keeps its reason and stays inert.
    const ledger = await ownLedger()
    expect(ledger.find((row) => row.id === line.id)).toMatchObject({
      active: false,
      deactivatedBy: 'exchange',
    })
    expect(stockQtyOf(ledger, 'variant-order', 'stock1')).toBe(0)
    // The old size already got its piece back when the exchange happened: the
    // restore must not return it a second time.
    expect(stockQtyOf(ledger, 'variant-160', 'stock1')).toBe(0)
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

  it('deactivates the impact when the exchange goes back to Sur Commande', async () => {
    const { line } = await soldLine('variant-160', 'stock1')

    await updateLine(line.id, {
      variantId: 'variant-order',
      sizeLabel: 'Sur mesure',
      costDa: null,
    })

    const snapshot = await loadSnapshot()
    const impact = snapshot.stockMovements.find((row) => row.id === line.id)
    expect(impact?.variantId).toBe('variant-order')
    expect(impact).toMatchObject({ active: false, deactivatedBy: 'exchange' })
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
    // mistaken for a size exchange, or the pieces would silently return.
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
      deltaQty: -2,
      active: true,
      deactivatedBy: null,
    })

    await updateLine(line.id, { unitPriceDa: 39_000, discountDa: 0 })
    expect((await ownLedger())[0]).toMatchObject({
      variantId: 'variant-order',
      deltaQty: -2,
      active: true,
      deactivatedBy: null,
    })
    expect(stockQtyOf(await ownLedger(), 'variant-order', 'stock1')).toBe(-2)
  })

  it('never guesses a reserve for a newly stocked line', async () => {
    const { line } = await soldLine('variant-order', null)

    await updateLine(line.id, { variantId: 'variant-180', sizeLabel: '180×200' })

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

  it('receives into an uncounted cell as its baseline', async () => {
    const baseline = await receiveStock(
      { variantId: 'variant-160', stockId: 'stock1', qty: 5 },
      settings,
    )

    expect(baseline.kind).toBe('inventaire')
    expect(baseline.deltaQty).toBe(5)
    expect(isCounted(await ownLedger(), 'variant-160', 'stock1')).toBe(true)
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
