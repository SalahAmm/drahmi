import { describe, expect, it } from 'vitest'

import { buildStockIndex } from './stock'
import {
  allPendingOrders,
  anonymousQtyOf,
  buildStockBoard,
  firstCountQueue,
  orderQtyOf,
  orphanOrderLinesOf,
  sectionsOfReserve,
  stockLineView,
  unexplainedQtyOf,
} from './stock-view'
import type { Sale, SaleLine, StockMovement, Variant } from './types'

/**
 * ADR 0013 product invariant: a bed's displayed quantity is ALWAYS the sum of
 * its order cards plus the anonymous baseline — never a clamped, hidden or
 * reserve-scoped number that can disagree with the buyer list.
 */

let sequence = 0

function movement(patch: Partial<StockMovement> & { variantId: string }): StockMovement {
  sequence += 1
  return {
    id: `m-${sequence}`,
    stockId: 'stock1',
    kind: 'inventaire',
    deltaQty: 0,
    active: true,
    deactivatedBy: null,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    createdAt: `2026-01-02T10:00:${String(sequence).padStart(2, '0')}.000Z`,
    businessDate: '2026-01-02',
    ...patch,
  }
}

const SHELF: Variant = {
  id: 'v-shelf',
  productId: 'p-1',
  sizeLabel: '160×190',
  sellPriceDa: 38_000,
  costPriceDa: null,
  availability: 'stock',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const BED: Variant = {
  ...SHELF,
  id: 'v-bed',
  sizeLabel: '180×200',
  availability: 'commande',
  isDefault: false,
  sortOrder: 1,
}

function sale(patch: Partial<Sale> = {}): Sale {
  return {
    id: 'sale-1',
    createdAt: '2026-01-02T09:00:00.000Z',
    businessDate: '2026-01-02',
    clientName: 'Ali',
    clientPhone: '0550 11 22 33',
    note: null,
    orderState: 'ordered',
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: '2026-01-02T09:00:00.000Z',
    ...patch,
  }
}

function line(patch: Partial<SaleLine> = {}): SaleLine {
  return {
    id: 'line-1',
    saleId: 'sale-1',
    productId: 'p-1',
    variantId: BED.id,
    nameFr: 'Lit',
    nameAr: 'سرير',
    emblem: 'lit',
    sizeLabel: BED.sizeLabel,
    unitPriceDa: 50_000,
    discountDa: 0,
    costDa: null,
    qty: 1,
    ...patch,
  }
}

describe('stock view — bed totals (INV-S1)', () => {
  it('totals cards + anonymous baseline, across reserves, without any count', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({ variantId: BED.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 3 }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 2,
        saleId: 'sale-1',
        saleLineId: 'line-1',
        createdAt: '2026-01-03T09:00:00.000Z',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock2',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-2',
        saleLineId: 'line-2',
        createdAt: '2026-01-04T09:00:00.000Z',
      }),
    ])

    expect(orderQtyOf(index, BED.id, 'stock1', 'commande')).toBe(5)
    expect(orderQtyOf(index, BED.id, 'stock2', 'commande')).toBe(1)
    const view = stockLineView(index, BED)
    expect(view.orderTotal).toBe(6)
    expect(view.anonymousQty).toBe(3)
    expect(view.unexplainedQty).toBe(0)
  })

  it('keeps the total equal to the cards after a delivery', () => {
    sequence = 0
    const delivered = movement({
      variantId: BED.id,
      stockId: 'stock1',
      kind: 'commande',
      deltaQty: 2,
      active: false,
      deactivatedBy: 'delivered',
      saleId: 'sale-1',
      saleLineId: 'line-1',
    })
    const index = buildStockIndex([
      movement({ variantId: BED.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 3 }),
      delivered,
    ])

    expect(stockLineView(index, BED).orderTotal).toBe(3)
    expect(anonymousQtyOf(index, BED.id, 'stock1', 'commande')).toBe(3)
  })

  it('reads a legacy negative baseline as unexplained, never inside the total', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({ variantId: BED.id, stockId: 'stock1', kind: 'inventaire', deltaQty: -2 }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 3,
        saleId: 'sale-1',
        saleLineId: 'line-1',
      }),
    ])

    expect(orderQtyOf(index, BED.id, 'stock1', 'commande')).toBe(3)
    expect(anonymousQtyOf(index, BED.id, 'stock1', 'commande')).toBe(0)
    expect(unexplainedQtyOf(index, BED.id, 'stock1', 'commande')).toBe(2)
  })

  it('ignores a zero-delta commande row in both total and cards', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 0,
        saleId: 'sale-1',
        saleLineId: 'line-1',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-1',
        saleLineId: 'line-1',
      }),
    ])

    expect(orderQtyOf(index, BED.id, 'stock1', 'commande')).toBe(1)
  })
})

describe('stock view — shelf totals and board', () => {
  it('sums both reserves and reports partial / unknown honestly', () => {
    sequence = 0
    const partial = buildStockIndex([
      movement({ variantId: SHELF.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 5 }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -2,
        saleId: 'sale-1',
        saleLineId: 'line-1',
      }),
    ])
    const partView = stockLineView(partial, SHELF)
    expect(partView.shelfState).toBe('partiel')
    expect(partView.shelfTotal).toBe(3)
    expect(partView.reserves.stock2.qty).toBeNull()

    const full = buildStockIndex([
      ...partial.movements,
      movement({ variantId: SHELF.id, stockId: 'stock2', kind: 'inventaire', deltaQty: 4 }),
    ])
    const fullView = stockLineView(full, SHELF)
    expect(fullView.shelfState).toBe('connu')
    expect(fullView.shelfTotal).toBe(7)

    const empty = buildStockIndex([])
    expect(stockLineView(empty, SHELF).shelfState).toBe('inconnu')
    expect(buildStockBoard(empty, [SHELF, BED]).totals.pieces).toBeNull()
  })

  it('queues only never-counted shelf cells for the first count', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({ variantId: SHELF.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 5 }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock2',
        kind: 'reception',
        deltaQty: 2,
      }),
    ])

    const queue = firstCountQueue([SHELF, BED], index)
    expect(queue).toEqual([{ variantId: SHELF.id, stockId: 'stock2', expected: 2 }])
  })
})

describe('stock view — cards and orphans', () => {
  it('lists cards from both shops and both reserves, oldest first', () => {
    sequence = 0
    const own = movement({
      variantId: BED.id,
      stockId: 'stock2',
      kind: 'commande',
      deltaQty: 1,
      saleId: 'sale-1',
      saleLineId: 'line-1',
      createdAt: '2026-01-02T09:00:00.000Z',
    })
    const linked = movement({
      variantId: BED.id,
      stockId: 'stock1',
      kind: 'commande',
      deltaQty: 1,
      saleId: 'sale-9',
      saleLineId: 'line-9',
      createdAt: '2026-01-01T09:00:00.000Z',
    })

    const cards = allPendingOrders({
      variantId: BED.id,
      ownMovements: [own],
      linkedMovements: [linked],
      lines: [line()],
      sales: [sale()],
      linkedLines: [],
      linkedSales: [],
    })

    expect(cards.map((card) => card.saleLineId)).toEqual(['line-9', 'line-1'])
    expect(cards[0]?.shop).toBe('linked')
    expect(cards[0]?.clientName).toBeNull()
    expect(cards[1]?.stockId).toBe('stock2')
    expect(cards[1]?.clientName).toBe('Ali')
  })

  it('finds a live bed sale with no impact, and only that one', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-2',
        saleLineId: 'line-2',
      }),
    ])
    const sales = [
      sale(),
      sale({ id: 'sale-2', clientName: 'Karim' }),
      sale({ id: 'sale-3', clientName: 'Done', orderState: 'delivered' }),
    ]
    const lines = [
      line(),
      line({ id: 'line-2', saleId: 'sale-2' }),
      line({ id: 'line-3', saleId: 'sale-3' }),
    ]

    const orphans = orphanOrderLinesOf({
      index,
      variants: [SHELF, BED],
      sales,
      lines,
      sinceBusinessDate: '2025-01-01',
    })

    expect(orphans.map((orphan) => orphan.id)).toEqual(['line-1'])
  })
})

describe('stock view — mixed natures on one variant (ADR 0014)', () => {
  it('shows shelf pieces and pending orders side by side', () => {
    sequence = 0
    const index = buildStockIndex([
      // Shelf count: 2 bought beds physically present (stock1)…
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 2,
        countScope: 'shelf',
      }),
      // …one sold from the shelf…
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        saleId: 'sale-1',
        saleLineId: 'line-1',
      }),
      // …and one workshop order in the same reserve.
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-2',
        saleLineId: 'line-2',
      }),
    ])

    const view = stockLineView(index, BED)
    expect(view.reserves.stock1.qty).toBe(1)
    expect(view.reserves.stock1.counted).toBe(true)
    expect(view.reserves.stock1.orderQty).toBe(1)
    expect(view.shelfTotal).toBe(1)
    expect(view.orderTotal).toBe(1)
    expect(view.hasShelfActivity).toBe(true)
    expect(view.hasOrderActivity).toBe(true)
  })

  it('keeps an orders count from moving the shelf baseline', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 2,
        countScope: 'shelf',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 0,
        countScope: 'orders',
        createdAt: '2026-01-03T10:00:00.000Z',
      }),
    ])

    const view = stockLineView(index, BED)
    expect(view.reserves.stock1.qty).toBe(2)
    expect(view.orderTotal).toBe(0)
    expect(view.anonymousQty).toBe(0)
  })
})

describe('stock view — received after the count (ADR 0017)', () => {
  it('flags a shelf sale created before the count but received after it', () => {
    sequence = 0
    const index = buildStockIndex([
      // On-time pre-count sale: received before the baseline → counted in it.
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        createdAt: '2026-01-02T09:00:00.000Z',
        receivedAt: '2026-01-02T09:30:00.000Z',
      }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 5,
        countScope: 'shelf',
        createdAt: '2026-01-02T10:00:00.000Z',
        receivedAt: '2026-01-02T10:00:00.000Z',
      }),
      // Late arrival: created 09:15 (behind-clock phone) but only received
      // at 11:00, after the 10:00 count — the baseline excluded it, and the
      // projection must say so instead of staying silent.
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        createdAt: '2026-01-02T09:15:00.000Z',
        receivedAt: '2026-01-02T11:00:00.000Z',
      }),
    ])

    const view = stockLineView(index, SHELF)
    expect(view.reserves.stock1.qty).toBe(5)
    expect(view.reserves.stock1.lateShelfQty).toBe(-1)
    expect(view.reserves.stock1.lateCount).toBe(1)
  })

  it('flags a late pending order against the orders baseline', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 0,
        countScope: 'orders',
        createdAt: '2026-01-02T10:00:00.000Z',
        receivedAt: '2026-01-02T10:00:00.000Z',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-1',
        saleLineId: 'line-1',
        createdAt: '2026-01-02T09:00:00.000Z',
        receivedAt: '2026-01-02T12:00:00.000Z',
      }),
    ])

    const view = stockLineView(index, BED)
    expect(view.reserves.stock1.orderQty).toBe(1)
    expect(view.reserves.stock1.lateOrderQty).toBe(1)
    expect(view.reserves.stock1.lateCount).toBe(1)
  })

  it('never flags legacy rows without a receipt time', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        createdAt: '2026-01-02T09:00:00.000Z',
      }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 5,
        countScope: 'shelf',
        createdAt: '2026-01-02T10:00:00.000Z',
      }),
    ])

    const view = stockLineView(index, SHELF)
    expect(view.reserves.stock1.lateShelfQty).toBe(0)
    expect(view.reserves.stock1.lateOrderQty).toBe(0)
    expect(view.reserves.stock1.lateCount).toBe(0)
  })

  it('carries the late flags into the per-reserve sections', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 5,
        countScope: 'shelf',
        createdAt: '2026-01-02T10:00:00.000Z',
        receivedAt: '2026-01-02T10:00:00.000Z',
      }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -2,
        createdAt: '2026-01-02T09:00:00.000Z',
        receivedAt: '2026-01-02T11:00:00.000Z',
      }),
    ])
    const board = buildStockBoard(index, [SHELF])
    const sections = sectionsOfReserve(board.lines, [SHELF], 'stock1')
    expect(sections.inStock[0]).toMatchObject({ lateShelfQty: -2, lateCount: 1 })
  })

  it('adds simultaneous offline sales from both shops on the same cell', () => {
    sequence = 0
    const own = [
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 10,
        createdAt: '2026-01-02T08:00:00.000Z',
      }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        saleId: 'sale-owner',
        saleLineId: 'line-owner',
        createdAt: '2026-01-02T09:00:00.000Z',
      }),
    ]
    const linked = [
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -2,
        saleId: 'sale-vendeur',
        saleLineId: 'line-vendeur',
        createdAt: '2026-01-02T09:05:00.000Z',
      }),
    ]
    // Both devices sold offline; the ledger is the SUM of signed rows.
    const index = buildStockIndex(own, linked)
    expect(stockLineView(index, SHELF).reserves.stock1.qty).toBe(7)
  })

  it('never double-counts when the same mirror page is ingested twice', () => {
    sequence = 0
    const rows = [
      movement({ variantId: SHELF.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 4 }),
      movement({
        variantId: SHELF.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        saleId: 'sale-1',
        saleLineId: 'line-1',
        createdAt: '2026-01-02T11:00:00.000Z',
      }),
    ]
    const once = buildStockIndex(rows)
    const twice = buildStockIndex(rows, rows)
    expect(stockLineView(twice, SHELF).reserves.stock1.qty).toBe(
      stockLineView(once, SHELF).reserves.stock1.qty,
    )
    expect(twice.movements).toHaveLength(rows.length)
  })

  it('does not flag a late-received delivery (inactive rows leave the queue)', () => {
    sequence = 0
    const index = buildStockIndex([
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 1,
        countScope: 'orders',
        createdAt: '2026-01-02T10:00:00.000Z',
        receivedAt: '2026-01-02T10:00:00.000Z',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-1',
        saleLineId: 'line-1',
        active: false,
        deactivatedBy: 'delivered',
        createdAt: '2026-01-02T09:00:00.000Z',
        receivedAt: '2026-01-02T12:00:00.000Z',
      }),
    ])
    const view = stockLineView(index, BED)
    expect(view.reserves.stock1.orderQty).toBe(1)
    expect(view.reserves.stock1.lateCount).toBe(0)
    expect(view.reserves.stock1.lateOrderQty).toBe(0)
  })
})

describe('stock view — per-reserve sections (ADR 0015)', () => {
  function mixedIndex() {
    sequence = 0
    return buildStockIndex([
      // SHELF: 3 counted pieces in stock1, nothing in stock2.
      movement({ variantId: SHELF.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 3 }),
      // BED: a finished bed counted as shelf in stock1 (1 left), plus one
      // workshop order in stock1 and one in stock2.
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 2,
        countScope: 'shelf',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        saleId: 'sale-1',
        saleLineId: 'line-1',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock1',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-2',
        saleLineId: 'line-2',
      }),
      movement({
        variantId: BED.id,
        stockId: 'stock2',
        kind: 'commande',
        deltaQty: 1,
        saleId: 'sale-3',
        saleLineId: 'line-3',
      }),
    ])
  }

  it('puts a mixed bed in BOTH sections of stock1, with per-reserve numbers', () => {
    const board = buildStockBoard(mixedIndex(), [SHELF, BED])
    const sections = sectionsOfReserve(board.lines, [SHELF, BED], 'stock1')

    expect(sections.inStock.map((e) => e.variantId)).toEqual([SHELF.id, BED.id])
    expect(sections.onOrder.map((e) => e.variantId)).toEqual([BED.id])
    expect(sections.notCounted).toEqual([])
    const bed = sections.inStock.find((e) => e.variantId === BED.id)
    expect(bed).toMatchObject({ shelfQty: 1, shelfCounted: true, orderQty: 1, otherOrderQty: 1 })
    expect(sections.pieces).toBe(4)
    expect(sections.onOrderTotal).toBe(1)
  })

  it('reads stock2 alone: the bed order hides in stock1 no longer — it shows here, shelf uncounted', () => {
    const board = buildStockBoard(mixedIndex(), [SHELF, BED])
    const sections = sectionsOfReserve(board.lines, [SHELF, BED], 'stock2')

    expect(sections.inStock).toEqual([])
    expect(sections.onOrder.map((e) => e.variantId)).toEqual([BED.id])
    expect(sections.notCounted.map((e) => e.variantId)).toEqual([SHELF.id])
    expect(sections.pieces).toBeNull()
    expect(sections.onOrderTotal).toBe(1)
    const shelfOther = sections.notCounted[0]
    expect(shelfOther).toMatchObject({ otherShelfQty: 3, otherShelfCounted: true })
  })

  it('queues the first count for ONE reserve and every default nature', () => {
    const index = mixedIndex()
    expect(firstCountQueue([SHELF, BED], index, 'stock2')).toEqual([
      { variantId: SHELF.id, stockId: 'stock2', expected: null },
      { variantId: BED.id, stockId: 'stock2', expected: null },
    ])
    // Legacy call (no reserve) keeps the old shelf-assortment meaning.
    expect(firstCountQueue([SHELF, BED], index)).toEqual([
      { variantId: SHELF.id, stockId: 'stock2', expected: null },
    ])
  })
})
