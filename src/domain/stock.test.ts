import { describe, expect, it } from 'vitest'

import {
  OTHER_STOCK,
  STOCK_IDS,
  buildStockIndex,
  cellOf,
  cellQtyOf,
  contributionTo,
  inventoryDelta,
  isAfter,
  isCounted,
  isStockId,
  latestInventoryOf,
  namedPendingQty,
  pendingOrders,
  pendingQtyOf,
  piecesOf,
  ruptureCount,
  signedQty,
  stockQtyOf,
  uncountedCount,
} from './stock'
import type { Sale, SaleLine, StockMovement, StockMovementKind } from './types'

/**
 * The stock projection is what every quantity on screen means. It is a pure
 * function of an append-only ledger: if this module is wrong, the shop counts
 * the wrong pieces, so these tests pin the contract one rule at a time instead
 * of snapshotting whole screens.
 */

let sequence = 0

/** A ledger row with sane defaults; the test names only what it exercises. */
function movement(
  patch: Partial<StockMovement> & { variantId: string; deltaQty: number },
): StockMovement {
  sequence += 1
  return {
    id: `movement-${sequence}`,
    stockId: 'stock1',
    kind: 'vente' as StockMovementKind,
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    // Ordered by creation: later fixtures are newer than earlier ones.
    createdAt: `2026-01-01T00:00:${String(sequence).padStart(2, '0')}.000Z`,
    businessDate: '2026-01-01',
    ...patch,
    // Last, so the required keys cannot be overwritten by the caller's patch.
    variantId: patch.variantId,
    deltaQty: patch.deltaQty,
  }
}

function saleLine(patch: Partial<SaleLine> & { id: string; saleId: string }): SaleLine {
  return {
    productId: 'product-1',
    variantId: 'bed',
    nameFr: 'Lit Niva',
    nameAr: 'سرير نيفا',
    emblem: 'lit',
    sizeLabel: '160×200',
    unitPriceDa: 50_000,
    discountDa: 0,
    costDa: 38_000,
    qty: 1,
    categoryId: 'lits',
    ...patch,
  }
}

function sale(patch: Partial<Sale> & { id: string }): Sale {
  return {
    createdAt: '2026-01-01T09:00:00.000Z',
    businessDate: '2026-01-01',
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: 'ordered',
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: '2026-01-01T09:00:00.000Z',
    ...patch,
  }
}

describe('signedQty', () => {
  it('counts an active row and ignores a row whose sale stopped counting', () => {
    expect(signedQty(movement({ variantId: 'a', deltaQty: -3 }))).toBe(-3)
    expect(signedQty(movement({ variantId: 'a', deltaQty: -3, active: false }))).toBe(0)
    // An inventory that only marks a cell as counted contributes nothing.
    expect(signedQty(movement({ variantId: 'a', deltaQty: 0, kind: 'inventaire' }))).toBe(0)
  })
})

describe('contributionTo', () => {
  it('sends a reception to its own reserve only', () => {
    const reception = movement({
      variantId: 'a',
      deltaQty: 4,
      stockId: 'stock2',
      kind: 'reception',
    })
    expect(contributionTo(reception, 'stock2')).toBe(4)
    expect(contributionTo(reception, 'stock1')).toBe(0)
  })

  it('takes a sale out of its reserve', () => {
    const sale = movement({ variantId: 'a', deltaQty: -2, stockId: 'stock1' })
    expect(contributionTo(sale, 'stock1')).toBe(-2)
    expect(contributionTo(sale, 'stock2')).toBe(0)
  })

  it('moves a transfer out of its source and into its destination', () => {
    const transfer = movement({
      variantId: 'a',
      deltaQty: -3,
      stockId: 'stock1',
      kind: 'transfert',
      toStockId: 'stock2',
    })
    expect(contributionTo(transfer, 'stock1')).toBe(-3)
    expect(contributionTo(transfer, 'stock2')).toBe(3)
  })

  it('ignores the whole row once it is inactive, transfer included', () => {
    const transfer = movement({
      variantId: 'a',
      deltaQty: -3,
      stockId: 'stock1',
      kind: 'transfert',
      toStockId: 'stock2',
      active: false,
    })
    // No pieces leave the source and none reach the destination.
    expect(stockQtyOf([transfer], 'a', 'stock1')).toBe(0)
    expect(stockQtyOf([transfer], 'a', 'stock2')).toBe(0)
  })
})

describe('stockQtyOf', () => {
  it('sums one variant in one reserve and ignores the other variant', () => {
    const rows = [
      movement({ variantId: 'a', deltaQty: 10, kind: 'inventaire' }),
      movement({ variantId: 'a', deltaQty: -3 }),
      movement({ variantId: 'b', deltaQty: -8 }),
      movement({ variantId: 'a', deltaQty: 2, kind: 'reception' }),
    ]
    expect(stockQtyOf(rows, 'a', 'stock1')).toBe(9)
    expect(stockQtyOf(rows, 'b', 'stock1')).toBe(-8)
  })

  it('adds both sides of a transfer to the reserves they touch', () => {
    const rows = [
      movement({ variantId: 'a', deltaQty: 5, kind: 'inventaire', stockId: 'stock1' }),
      movement({
        variantId: 'a',
        deltaQty: -2,
        kind: 'transfert',
        stockId: 'stock1',
        toStockId: 'stock2',
      }),
    ]
    expect(stockQtyOf(rows, 'a', 'stock1')).toBe(3)
    expect(stockQtyOf(rows, 'a', 'stock2')).toBe(2)
  })

  it('leaves a cancelled sale out of the quantity', () => {
    const rows = [
      movement({ variantId: 'a', deltaQty: 5, kind: 'inventaire' }),
      movement({ variantId: 'a', deltaQty: -4, active: false }),
    ]
    expect(stockQtyOf(rows, 'a', 'stock1')).toBe(5)
  })

  it('reads an empty ledger as zero, not "unknown"', () => {
    expect(stockQtyOf([], 'a', 'stock1')).toBe(0)
  })

  it('keeps quantities whole: a ledger of integers never yields a float', () => {
    const rows = [
      movement({ variantId: 'a', deltaQty: 5, kind: 'inventaire' }),
      movement({ variantId: 'a', deltaQty: -2 }),
      movement({ variantId: 'a', deltaQty: -3, kind: 'transfert', toStockId: 'stock2' }),
    ]
    for (const stockId of STOCK_IDS) {
      expect(Number.isInteger(stockQtyOf(rows, 'a', stockId))).toBe(true)
    }
  })
})

describe('isCounted', () => {
  it('is true only after an inventory row exists for that exact cell', () => {
    const rows = [
      movement({ variantId: 'a', deltaQty: 5, kind: 'inventaire', stockId: 'stock1' }),
      // A transfer does not turn an uncounted destination into a counted one.
      movement({
        variantId: 'a',
        deltaQty: -1,
        kind: 'transfert',
        stockId: 'stock1',
        toStockId: 'stock2',
      }),
      movement({ variantId: 'b', deltaQty: 3, kind: 'inventaire', stockId: 'stock2' }),
    ]
    expect(isCounted(rows, 'a', 'stock1')).toBe(true)
    expect(isCounted(rows, 'a', 'stock2')).toBe(false)
    expect(isCounted(rows, 'b', 'stock2')).toBe(true)
    expect(isCounted(rows, 'b', 'stock1')).toBe(false)
  })

  it('is false on an empty ledger and for an unknown variant', () => {
    expect(isCounted([], 'a', 'stock1')).toBe(false)
    expect(isCounted([movement({ variantId: 'a', deltaQty: -1 })], 'zzz', 'stock1')).toBe(false)
  })
})

describe('inventoryDelta', () => {
  it('records the gap between the shelf and the ledger', () => {
    expect(inventoryDelta(10, 7)).toBe(3)
    expect(inventoryDelta(2, 9)).toBe(-7)
    // Counting what the ledger already says still writes a marker row.
    expect(inventoryDelta(4, 4)).toBe(0)
  })

  it('never yields a fractional quantity', () => {
    expect(inventoryDelta(7.9, 2.2)).toBe(5)
    expect(Number.isInteger(inventoryDelta(0.5, 0.25))).toBe(true)
  })
})

describe('buildStockIndex', () => {
  it('projects both reserves per variant from both sources, deduplicated by id', () => {
    const shared = movement({
      id: 'shared-row',
      variantId: 'a',
      deltaQty: -3,
      stockId: 'stock1',
    })
    const own = [
      movement({
        id: 'inv-1',
        variantId: 'a',
        deltaQty: 10,
        kind: 'inventaire',
        stockId: 'stock1',
      }),
      shared,
      movement({ id: 'sale-stock2', variantId: 'a', deltaQty: -1, stockId: 'stock2' }),
    ]
    const linked = [
      // The same row comes back from the linked shop's mirror: one sale, not two.
      shared,
      movement({
        id: 'inv-2',
        variantId: 'b',
        deltaQty: 4,
        kind: 'inventaire',
        stockId: 'stock2',
      }),
    ]

    const index = buildStockIndex(own, linked)

    // The count (newer than the shared sale) is an absolute baseline: the sale
    // it superseded is already inside the counted shelf and must not be
    // subtracted again.
    expect(cellOf(index, 'a', 'stock1')).toEqual({ qty: 10, counted: true })
    expect(cellOf(index, 'a', 'stock2')).toEqual({ qty: -1, counted: false })
    expect(cellOf(index, 'b', 'stock2')).toEqual({ qty: 4, counted: true })
    expect(cellOf(index, 'b', 'stock1')).toEqual({ qty: 0, counted: false })

    // Deduplicated: 4 distinct rows, not 5.
    expect(index.movements.map((row) => row.id)).toEqual([
      'inv-1',
      'shared-row',
      'sale-stock2',
      'inv-2',
    ])
    expect(index.movements.filter((row) => row.id === 'shared-row')).toHaveLength(1)
  })

  it('sums pieces only over cells that were really counted', () => {
    const own = [
      movement({ variantId: 'a', deltaQty: 5, kind: 'inventaire', stockId: 'stock1' }),
      // A sale from an uncounted reserve is a real deficit, but the reserve is
      // still unknown: it must not pollute the "pieces" headline.
      movement({ variantId: 'a', deltaQty: -2, stockId: 'stock2' }),
      movement({ variantId: 'b', deltaQty: 3, kind: 'inventaire', stockId: 'stock1' }),
    ]

    const index = buildStockIndex(own)

    expect(index.piecesByStock).toEqual({ stock1: 8, stock2: 0 })
  })

  it('keeps a deficit visible instead of clamping it to zero', () => {
    const own = [
      movement({ variantId: 'a', deltaQty: 2, kind: 'inventaire', stockId: 'stock1' }),
      movement({ variantId: 'a', deltaQty: -5, stockId: 'stock1' }),
    ]

    expect(cellOf(buildStockIndex(own), 'a', 'stock1')).toEqual({ qty: -3, counted: true })
  })

  it('orders the per-variant history newest first', () => {
    const oldest = movement({
      variantId: 'a',
      deltaQty: 5,
      kind: 'inventaire',
      createdAt: '2026-01-01T08:00:00.000Z',
    })
    const middle = movement({ variantId: 'a', deltaQty: -1, createdAt: '2026-01-02T08:00:00.000Z' })
    const newest = movement({ variantId: 'a', deltaQty: -2, createdAt: '2026-01-03T08:00:00.000Z' })

    const index = buildStockIndex([middle, oldest, newest])

    expect(index.historyByVariant.get('a')?.map((row) => row.id)).toEqual([
      newest.id,
      middle.id,
      oldest.id,
    ])
    // Another variant has its own, independent history.
    expect(index.historyByVariant.has('b')).toBe(false)
  })

  it('turns an empty (or missing) source into an empty index', () => {
    const empty = buildStockIndex()
    expect(empty.byVariant.size).toBe(0)
    expect(empty.historyByVariant.size).toBe(0)
    expect(empty.movements).toEqual([])
    expect(empty.piecesByStock).toEqual({ stock1: 0, stock2: 0 })

    const withSources = buildStockIndex([], [])
    expect(withSources.movements).toEqual([])
  })
})

describe('cellOf', () => {
  it('describes a variant the ledger has never seen as an uncounted zero', () => {
    const index = buildStockIndex([
      movement({ variantId: 'a', deltaQty: 1, kind: 'inventaire', stockId: 'stock1' }),
    ])
    expect(cellOf(index, 'missing', 'stock1')).toEqual({ qty: 0, counted: false })
    expect(cellOf(index, 'missing', 'stock2')).toEqual({ qty: 0, counted: false })
  })
})

describe('inventory baseline ordering', () => {
  function count(patch: Partial<StockMovement> & { id: string; deltaQty: number }): StockMovement {
    return movement({ ...patch, kind: 'inventaire', stockId: 'stock1', variantId: 'a' })
  }

  it('ignores movements older than the count and applies the newer ones', () => {
    const baseline = count({
      id: 'baseline',
      deltaQty: 10,
      createdAt: '2026-01-02T10:00:00.000Z',
    })
    const before = movement({
      id: 'before',
      variantId: 'a',
      deltaQty: -2,
      createdAt: '2026-01-02T09:00:00.000Z',
    })
    const after = movement({
      id: 'after',
      variantId: 'a',
      deltaQty: -3,
      createdAt: '2026-01-02T11:00:00.000Z',
    })

    // The shelf was counted at 10 without the earlier sale: only the later one
    // moves it. This is the difference between an absolute count and a delta.
    expect(cellQtyOf([before, baseline, after], 'a', 'stock1')).toEqual({
      qty: 7,
      counted: true,
    })
  })

  it('breaks a timestamp tie on the movement id, not on the array order', () => {
    const sameInstant = '2026-01-02T10:00:00.000Z'
    const baseline = count({ id: 'baseline', deltaQty: 10, createdAt: sameInstant })
    // Same millisecond: the lower id is defined as older, the higher as newer,
    // so two devices can order the same two rows identically.
    const lower = movement({ id: 'aaa', variantId: 'a', deltaQty: -2, createdAt: sameInstant })
    const higher = movement({ id: 'zzz', variantId: 'a', deltaQty: -3, createdAt: sameInstant })

    expect(isAfter(higher, baseline)).toBe(true)
    expect(isAfter(lower, baseline)).toBe(false)
    expect(cellQtyOf([higher, lower, baseline], 'a', 'stock1')).toEqual({ qty: 7, counted: true })
  })

  it('picks the newest inventory as the baseline, not the first row', () => {
    const older = count({ id: 'count-old', deltaQty: 5, createdAt: '2026-01-02T08:00:00.000Z' })
    const newer = count({ id: 'count-new', deltaQty: 9, createdAt: '2026-01-02T09:00:00.000Z' })

    expect(latestInventoryOf([older, newer], 'a', 'stock1')?.id).toBe('count-new')
    expect(cellQtyOf([older, newer], 'a', 'stock1')).toEqual({ qty: 9, counted: true })
  })

  it('picks the greater id when two inventories share their timestamp', () => {
    const sameInstant = '2026-01-02T10:00:00.000Z'
    const lower = count({ id: 'aaa', deltaQty: 3, createdAt: sameInstant })
    const higher = count({ id: 'zzz', deltaQty: 6, createdAt: sameInstant })

    expect(latestInventoryOf([lower, higher], 'a', 'stock1')?.id).toBe('zzz')
    expect(cellQtyOf([lower, higher], 'a', 'stock1')).toEqual({ qty: 6, counted: true })
  })

  it('falls back to the raw movement sum before the first count', () => {
    const rows = [
      movement({ variantId: 'a', deltaQty: -2 }),
      movement({ variantId: 'a', deltaQty: 5, kind: 'reception' }),
    ]

    expect(cellQtyOf(rows, 'a', 'stock1')).toEqual({ qty: 3, counted: false })
  })

  it('never treats an inactive count as a baseline', () => {
    const cancelled = count({ id: 'cancelled', deltaQty: 4, active: false })

    expect(latestInventoryOf([cancelled], 'a', 'stock1')).toBeNull()
    expect(cellQtyOf([cancelled], 'a', 'stock1')).toEqual({ qty: 0, counted: false })
  })

  it('applies a transfer on both sides of the count', () => {
    const baseline = count({ id: 'baseline', deltaQty: 3, createdAt: '2026-01-02T10:00:00.000Z' })
    const oldTransfer = movement({
      id: 'old-transfer',
      variantId: 'a',
      stockId: 'stock1',
      toStockId: 'stock2',
      kind: 'transfert',
      deltaQty: -1,
      createdAt: '2026-01-02T09:00:00.000Z',
    })
    const newTransfer = movement({
      id: 'new-transfer',
      variantId: 'a',
      stockId: 'stock1',
      toStockId: 'stock2',
      kind: 'transfert',
      deltaQty: -2,
      createdAt: '2026-01-02T11:00:00.000Z',
    })
    const rows = [oldTransfer, baseline, newTransfer]

    // Source: the pre-count transfer is inside the baseline, the later leaves.
    expect(cellQtyOf(rows, 'a', 'stock1')).toEqual({ qty: 1, counted: true })
    // Destination: never counted, so it is the raw sum of both transfers.
    expect(cellQtyOf(rows, 'a', 'stock2')).toEqual({ qty: 3, counted: false })
  })
})

describe('catalogue counters', () => {
  const variants = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  /** `a` counted with 5, `b` counted at 0, `c` never counted. */
  const index = buildStockIndex([
    movement({ variantId: 'a', deltaQty: 5, kind: 'inventaire', stockId: 'stock1' }),
    movement({ variantId: 'b', deltaQty: 0, kind: 'inventaire', stockId: 'stock1' }),
  ])

  it('counts the pieces of the counted cells only', () => {
    expect(piecesOf(index, variants, 'stock1')).toBe(5)
    expect(piecesOf(index, [variants[1]!], 'stock1')).toBe(0)
    // The other reserve has counted nothing: pieces are unknown, not negative.
    expect(piecesOf(index, variants, 'stock2')).toBe(0)
  })

  it('lists ruptures as counted cells at or below zero', () => {
    expect(ruptureCount(index, variants, 'stock1')).toBe(1)
    expect(ruptureCount(index, variants, 'stock2')).toBe(0)
    // A variant absent from the catalogue list cannot be counted at all.
    expect(ruptureCount(index, [], 'stock1')).toBe(0)
  })

  it('lists what remains to count', () => {
    expect(uncountedCount(index, variants, 'stock1')).toBe(1)
    expect(uncountedCount(index, variants, 'stock2')).toBe(3)
  })

  it('treats a negative counted cell as a rupture too', () => {
    const overSold = buildStockIndex([
      movement({ variantId: 'a', deltaQty: 1, kind: 'inventaire', stockId: 'stock1' }),
      movement({ variantId: 'a', deltaQty: -4, stockId: 'stock1' }),
    ])
    expect(ruptureCount(overSold, [variants[0]!], 'stock1')).toBe(1)
    expect(piecesOf(overSold, [variants[0]!], 'stock1')).toBe(-3)
  })
})

/**
 * A shade is a variant: two shades of the same size share their `sizeLabel` but
 * never their `variantId`. Every projection below is keyed by `variantId`, so a
 * coloured model counts, sells and orders one shelf per shade (SPEC §1, V4).
 */
describe('colours and shades are independent stock lines (V4)', () => {
  const SABLE = 'variant-beige-sable-160'
  const LIN = 'variant-beige-lin-160'
  const shades = [{ id: SABLE }, { id: LIN }]

  it('keeps two shades of one size as two independent cells', () => {
    const index = buildStockIndex([
      movement({ variantId: SABLE, deltaQty: 5, kind: 'inventaire', stockId: 'stock1' }),
      movement({ variantId: LIN, deltaQty: 2, kind: 'inventaire', stockId: 'stock1' }),
      movement({ variantId: SABLE, deltaQty: -1, stockId: 'stock1' }),
    ])

    expect(cellOf(index, SABLE, 'stock1')).toEqual({ qty: 4, counted: true })
    expect(cellOf(index, LIN, 'stock1')).toEqual({ qty: 2, counted: true })
    // The sale of the sable shade never appears in the lin shade's history.
    expect(index.historyByVariant.get(LIN)?.map((row) => row.id)).toHaveLength(1)
    expect(index.historyByVariant.get(SABLE)).toHaveLength(2)
  })

  it('sums the pieces of every counted shade in the reserve', () => {
    const index = buildStockIndex([
      movement({ variantId: SABLE, deltaQty: 5, kind: 'inventaire' }),
      movement({ variantId: LIN, deltaQty: 2, kind: 'inventaire' }),
    ])

    expect(piecesOf(index, shades, 'stock1')).toBe(7)
    // A shade never counted is unknown, not an invented zero: it is left out of
    // the headline and counted in « à compter » instead.
    const onlySable = buildStockIndex([
      movement({ variantId: SABLE, deltaQty: 5, kind: 'inventaire' }),
    ])
    expect(piecesOf(onlySable, shades, 'stock1')).toBe(5)
    expect(uncountedCount(onlySable, shades, 'stock1')).toBe(1)
    expect(ruptureCount(onlySable, shades, 'stock1')).toBe(0)
  })

  it('keeps pending orders per shade', () => {
    const rows = [
      movement({ variantId: SABLE, deltaQty: 2, kind: 'commande', stockId: 'stock1' }),
      movement({ variantId: LIN, deltaQty: 1, kind: 'commande', stockId: 'stock1' }),
      movement({
        variantId: LIN,
        deltaQty: 3,
        kind: 'commande',
        active: false,
        deactivatedBy: 'delivered',
        stockId: 'stock1',
      }),
    ]
    const index = buildStockIndex(rows)

    // Two pending sable beds, one pending lin bed: the delivered lin order is
    // released and must not count for either shade.
    expect(pendingQtyOf(index, SABLE, 'stock1')).toEqual({ qty: 2, counted: false })
    expect(pendingQtyOf(index, LIN, 'stock1')).toEqual({ qty: 1, counted: false })
    const orders = pendingOrders(rows, LIN, 'stock1', [], [], 'own')
    expect(orders.map((order) => order.qty)).toEqual([1])
    expect(namedPendingQty(pendingOrders(rows, SABLE, 'stock1', [], [], 'own'))).toBe(2)
  })
})

describe('pendingQtyOf', () => {
  /** A made-to-order ledger row: `commande` is positive, whatever its date. */
  function order(patch: Partial<StockMovement> & { id: string; deltaQty: number }) {
    return movement({
      variantId: 'bed',
      stockId: 'stock1',
      kind: 'commande',
      active: true,
      ...patch,
    })
  }

  it('sums every active commande row when the cell was never counted', () => {
    const rows = [
      order({ id: 'order-1', deltaQty: 1, createdAt: '2026-01-01T09:00:00.000Z' }),
      order({ id: 'order-2', deltaQty: 2, createdAt: '2026-01-02T09:00:00.000Z' }),
      order({ id: 'cancelled', deltaQty: 5, active: false, deactivatedBy: 'cancel' }),
      movement({ variantId: 'bed', stockId: 'stock1', deltaQty: -3 }),
    ]

    expect(pendingQtyOf(buildStockIndex(rows), 'bed', 'stock1')).toEqual({
      qty: 3,
      counted: false,
    })
  })

  it('adds a pre-count order to the unnamed baseline (count-then-deliver regression)', () => {
    // The operator counted "2 beds" while one named order was already known:
    // the app stores the unnamed part (1) and the active order adds up to 2.
    // The order predates the count, so the absolute-baseline rule of
    // `cellQtyOf` (only movements newer than the count) would ignore it.
    const beforeCount = order({ id: 'order-1', deltaQty: 1, createdAt: '2026-01-01T09:00:00.000Z' })
    const baseline = movement({
      id: 'count-1',
      variantId: 'bed',
      stockId: 'stock1',
      kind: 'inventaire',
      deltaQty: 1,
      createdAt: '2026-01-01T10:00:00.000Z',
    })
    const rows = [beforeCount, baseline]

    expect(pendingQtyOf(buildStockIndex(rows), 'bed', 'stock1')).toEqual({
      qty: 2,
      counted: true,
    })

    // Delivering that order (inactive, `delivered`) must leave the count: the
    // quantity drops even though the order is OLDER than the baseline. This is
    // exactly the lie the V2 absolute baseline told for ever.
    const delivered = { ...beforeCount, active: false, deactivatedBy: 'delivered' as const }
    expect(pendingQtyOf(buildStockIndex([delivered, baseline]), 'bed', 'stock1')).toEqual({
      qty: 1,
      counted: true,
    })

    // Cancelling it releases the pending order the same way…
    const cancelled = { ...beforeCount, active: false, deactivatedBy: 'cancel' as const }
    expect(pendingQtyOf(buildStockIndex([cancelled, baseline]), 'bed', 'stock1').qty).toBe(1)
    // …and restoring the sale puts it back.
    const restored = { ...cancelled, active: true, deactivatedBy: null }
    expect(pendingQtyOf(buildStockIndex([restored, baseline]), 'bed', 'stock1').qty).toBe(2)
  })

  it('ignores the legacy vente rows of the physical model', () => {
    // A size that moved from `stock` to `commande` may carry a v1 `vente` row:
    // it cannot be a negative order, so it stays out of the pending count.
    const rows = [
      movement({ id: 'count-1', variantId: 'bed', kind: 'inventaire', deltaQty: 2 }),
      movement({ id: 'v1-sale', variantId: 'bed', deltaQty: -1 }),
      order({ id: 'order-1', deltaQty: 1 }),
    ]

    expect(pendingQtyOf(buildStockIndex(rows), 'bed', 'stock1').qty).toBe(3)
    // The physical projection reads the whole ledger, the legacy row included:
    // the two natures are deliberately separate readers of the same rows.
    expect(stockQtyOf(rows, 'bed', 'stock1')).toBe(2)
  })

  it('can go negative on a reduced baseline; the screen clamps it, not the domain', () => {
    // Counting 0 while two named orders were active stores -2 as the unnamed
    // baseline. Delivering one order leaves -1: the domain keeps the fact, the
    // screen must never render it.
    const rows = [
      movement({ id: 'count-1', variantId: 'bed', kind: 'inventaire', deltaQty: -2 }),
      order({ id: 'order-1', deltaQty: 1 }),
    ]

    expect(pendingQtyOf(buildStockIndex(rows), 'bed', 'stock1')).toEqual({
      qty: -1,
      counted: true,
    })
  })

  it('reports counted only from an active inventory row', () => {
    const rows = [
      movement({ id: 'count-1', variantId: 'bed', kind: 'inventaire', deltaQty: 4, active: false }),
    ]
    expect(pendingQtyOf(buildStockIndex(rows), 'bed', 'stock1')).toEqual({
      qty: 0,
      counted: false,
    })
  })

  it('reads one cell only: the other reserve and the other variant are untouched', () => {
    const rows = [
      order({ id: 'stock1-order', deltaQty: 2 }),
      order({ id: 'stock2-order', deltaQty: 5, stockId: 'stock2' }),
      order({ id: 'other-variant', deltaQty: 7, variantId: 'other-bed' }),
    ]
    const index = buildStockIndex(rows)

    expect(pendingQtyOf(index, 'bed', 'stock1').qty).toBe(2)
    expect(pendingQtyOf(index, 'bed', 'stock2').qty).toBe(5)
    expect(pendingQtyOf(index, 'other-bed', 'stock1').qty).toBe(7)
    expect(pendingQtyOf(index, 'missing', 'stock1')).toEqual({ qty: 0, counted: false })
  })
})

describe('pendingOrders', () => {
  const lines = [
    saleLine({ id: 'line-1', saleId: 'sale-1' }),
    saleLine({ id: 'line-2', saleId: 'sale-2' }),
  ]
  const sales = [
    sale({
      id: 'sale-1',
      clientName: 'Ali',
      clientPhone: '0550 00 00 00',
      note: 'Livrer samedi',
      createdAt: '2026-01-02T09:00:00.000Z',
    }),
    sale({
      id: 'sale-2',
      clientName: null,
      createdAt: '2026-01-01T09:00:00.000Z',
    }),
  ]

  function bedImpact(patch: Partial<StockMovement> & { id: string }): StockMovement {
    return movement({
      variantId: 'bed',
      stockId: 'stock1',
      kind: 'commande',
      active: true,
      deltaQty: 1,
      saleId: 'sale-1',
      saleLineId: 'line-1',
      ...patch,
    })
  }

  it('joins the sale and lists the orders oldest first, with the buyer', () => {
    const orders = pendingOrders(
      [
        bedImpact({ id: 'impact-new', saleId: 'sale-1', saleLineId: 'line-1', deltaQty: 2 }),
        bedImpact({ id: 'impact-old', saleId: 'sale-2', saleLineId: 'line-2' }),
      ],
      'bed',
      'stock1',
      lines,
      sales,
      'own',
    )

    expect(orders.map((order) => order.saleId)).toEqual(['sale-2', 'sale-1'])
    expect(orders[1]).toEqual({
      saleId: 'sale-1',
      saleLineId: 'line-1',
      stockId: 'stock1',
      qty: 2,
      clientName: 'Ali',
      lineNote: null,
      clientPhone: '0550 00 00 00',
      orderState: 'ordered',
      deliveryDate: null,
      createdAt: '2026-01-02T09:00:00.000Z',
      note: 'Livrer samedi',
      shop: 'own',
    })
    expect(orders[0]?.clientName).toBeNull()
  })

  it('ignores inactive rows, negative rows and the other cell', () => {
    const orders = pendingOrders(
      [
        bedImpact({ id: 'delivered', active: false, deactivatedBy: 'delivered' }),
        bedImpact({ id: 'cancelled', active: false, deactivatedBy: 'cancel' }),
        // A compensating row of a delivery is negative: never a buyer.
        bedImpact({ id: 'compensation', deltaQty: -1 }),
        bedImpact({ id: 'other-stock', stockId: 'stock2' }),
        bedImpact({ id: 'other-variant', variantId: 'other-bed' }),
        movement({ id: 'mattress-sale', variantId: 'bed', deltaQty: -1 }),
        bedImpact({ id: 'live' }),
      ],
      'bed',
      'stock1',
      lines,
      sales,
      'own',
    )

    expect(orders.map((order) => order.saleLineId)).toEqual(['line-1'])
  })

  it('returns an unresolved impact with no buyer instead of inventing one', () => {
    // The owner's ledger has an impact whose sale is not on this device (a
    // restored backup without its tickets, for instance).
    const orders = pendingOrders(
      [
        bedImpact({
          id: 'orphan',
          saleId: null,
          saleLineId: 'unknown-line',
          createdAt: '2026-01-02T09:00:00.000Z',
        }),
      ],
      'bed',
      'stock1',
      lines,
      sales,
      'own',
    )

    expect(orders).toHaveLength(1)
    expect(orders[0]).toMatchObject({
      saleId: '',
      saleLineId: 'unknown-line',
      qty: 1,
      clientName: null,
      clientPhone: null,
      orderState: null,
      createdAt: '2026-01-02T09:00:00.000Z',
      shop: 'own',
    })
  })

  it('keeps the linked shop flag and reads its buyer from the linked snapshot', () => {
    const own = pendingOrders(
      [bedImpact({ id: 'linked-impact', saleId: 'remote-sale', saleLineId: 'remote-line' })],
      'bed',
      'stock1',
      [],
      [],
      'linked',
    )
    expect(own[0]).toMatchObject({
      saleId: '',
      saleLineId: 'remote-line',
      clientName: null,
      shop: 'linked',
    })

    const resolved = pendingOrders(
      [bedImpact({ id: 'linked-impact', saleId: 'sale-1', saleLineId: 'line-1' })],
      'bed',
      'stock1',
      lines,
      sales,
      'linked',
    )
    expect(resolved[0]).toMatchObject({ clientName: 'Ali', shop: 'linked' })
  })

  it('names the total of the listed orders, resolved or not', () => {
    const orders = pendingOrders(
      [
        bedImpact({ id: 'one', deltaQty: 2 }),
        bedImpact({ id: 'two', saleId: null, saleLineId: 'gone', deltaQty: 1 }),
      ],
      'bed',
      'stock1',
      lines,
      sales,
      'own',
    )

    expect(namedPendingQty(orders)).toBe(3)
    expect(namedPendingQty([])).toBe(0)
  })
})

describe('reserve identifiers', () => {
  it('knows exactly the two physical reserves', () => {
    expect([...STOCK_IDS]).toEqual(['stock1', 'stock2'])
    expect(OTHER_STOCK).toEqual({ stock1: 'stock2', stock2: 'stock1' })
    expect(isStockId('stock1')).toBe(true)
    expect(isStockId('stock2')).toBe(true)
    expect(isStockId('stock3')).toBe(false)
    expect(isStockId(null)).toBe(false)
    expect(isStockId(1)).toBe(false)
  })
})
