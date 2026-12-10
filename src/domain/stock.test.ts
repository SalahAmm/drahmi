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
  piecesOf,
  ruptureCount,
  signedQty,
  stockQtyOf,
  uncountedCount,
} from './stock'
import type { StockMovement, StockMovementKind } from './types'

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
