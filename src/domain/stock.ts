import type { StockId, StockMovement } from './types'

/**
 * Stock is a pure projection of an append-only ledger.
 *
 * The shop has exactly two physical reserves and both boutiques sell from both.
 * A quantity is never stored as a balance: it is the sum of the signed
 * movements, so two devices that sell the same article while offline add their
 * deltas instead of overwriting each other. This module is the only place that
 * knows how to read the ledger — the repository writes rows, the screens read
 * this projection.
 *
 * Nothing here touches IndexedDB, React or money.
 */

export const STOCK_IDS = ['stock1', 'stock2'] as const

export const OTHER_STOCK: Record<StockId, StockId> = {
  stock1: 'stock2',
  stock2: 'stock1',
}

export function isStockId(value: unknown): value is StockId {
  return value === 'stock1' || value === 'stock2'
}

/** A movement only counts while it is active (a live sale, a manual entry). */
export function signedQty(movement: StockMovement): number {
  return movement.active ? movement.deltaQty : 0
}

/**
 * The contribution of one ordinary movement to one reserve. A transfer leaves
 * its source through `deltaQty` (negative) and enters its destination by the
 * same absolute quantity. An `inventaire` is a baseline, never a delta: it is
 * read by `cellQtyOf`, not summed here.
 */
export function contributionTo(movement: StockMovement, stockId: StockId): number {
  if (movement.kind === 'inventaire') return 0
  const qty = signedQty(movement)
  if (movement.stockId === stockId) return qty
  // `0 - qty` rather than `-qty`: a cancelled transfer must contribute a plain
  // +0, never the `-0` that `-signedQty(false)` would produce.
  if (movement.kind === 'transfert' && movement.toStockId === stockId) return 0 - qty
  return 0
}

/**
 * Total order of ledger rows. The shop's iPhone and the employee's phone write
 * with their own clock; a count is an absolute fact captured at one instant, so
 * "is this movement newer than the count?" is answered by `createdAt` and, when
 * two rows share the same millisecond, by id. Without the tie-break, a recount
 * and a sale could be ordered differently on two devices.
 */
export function isAfter(a: StockMovement, b: StockMovement): boolean {
  return a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.id > b.id)
}

/**
 * The latest count of one cell, if the operator ever counted it. A count is an
 * **absolute** quantity read on the shelf: everything sold, received or moved
 * before it is already inside that number, so those movements must not be
 * applied again.
 */
export function latestInventoryOf(
  movements: readonly StockMovement[],
  variantId: string,
  stockId: StockId,
): StockMovement | null {
  let latest: StockMovement | null = null
  for (const movement of movements) {
    if (movement.kind !== 'inventaire' || !movement.active) continue
    if (movement.variantId !== variantId || movement.stockId !== stockId) continue
    if (!latest || isAfter(movement, latest)) latest = movement
  }
  return latest
}

/**
 * Quantity of one article in one reserve.
 *
 * `counted ? baseline + movements newer than the baseline : raw movement sum`.
 * The baseline branch is the whole point: a delivery made on the employee's
 * phone *before* the count but synced *after* it must not be subtracted from a
 * shelf that was already counted without it.
 */
export function cellQtyOf(
  movements: readonly StockMovement[],
  variantId: string,
  stockId: StockId,
): { qty: number; counted: boolean } {
  const baseline = latestInventoryOf(movements, variantId, stockId)
  if (!baseline) {
    let raw = 0
    for (const movement of movements) {
      if (movement.variantId !== variantId) continue
      raw += contributionTo(movement, stockId)
    }
    return { qty: raw, counted: false }
  }

  let qty = baseline.deltaQty
  for (const movement of movements) {
    if (movement.variantId !== variantId) continue
    if (!isAfter(movement, baseline)) continue
    qty += contributionTo(movement, stockId)
  }
  return { qty, counted: true }
}

/** Current quantity of one article in one reserve, from a set of movements. */
export function stockQtyOf(
  movements: readonly StockMovement[],
  variantId: string,
  stockId: StockId,
): number {
  return cellQtyOf(movements, variantId, stockId).qty
}

/** A cell is counted as soon as one inventory row exists for it. */
export function isCounted(
  movements: readonly StockMovement[],
  variantId: string,
  stockId: StockId,
): boolean {
  return latestInventoryOf(movements, variantId, stockId) != null
}

/** What the operator would see as gap: counted minus displayed. */
export function inventoryDelta(countedQty: number, currentQty: number): number {
  return Math.trunc(countedQty) - Math.trunc(currentQty)
}

export interface StockCell {
  qty: number
  counted: boolean
}

export interface StockIndex {
  /** Per variant, the two reserve cells. Variants with no movement are absent. */
  byVariant: Map<string, Record<StockId, StockCell>>
  /** Pieces physically counted in each reserve (uncounted cells are unknown). */
  piecesByStock: Record<StockId, number>
  /** Movements per variant, newest first, for the item sheet history. */
  historyByVariant: Map<string, StockMovement[]>
  /** Every movement seen, deduplicated by id, for ad-hoc reads. */
  movements: StockMovement[]
}

/**
 * Builds the projection from one or two sources (the device's own ledger and
 * the read-only mirror of the linked shop). Rows are deduplicated by id: a
 * locally written movement that later comes back from the cloud must not be
 * counted twice.
 */
export function buildStockIndex(...sources: readonly (readonly StockMovement[])[]): StockIndex {
  const seen = new Set<string>()
  const movements: StockMovement[] = []
  for (const source of sources) {
    for (const movement of source) {
      if (seen.has(movement.id)) continue
      seen.add(movement.id)
      movements.push(movement)
    }
  }

  const historyByVariant = new Map<string, StockMovement[]>()
  for (const movement of movements) {
    const history = historyByVariant.get(movement.variantId)
    if (history) history.push(movement)
    else historyByVariant.set(movement.variantId, [movement])
  }
  for (const history of historyByVariant.values()) {
    history.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  const byVariant = new Map<string, Record<StockId, StockCell>>()
  for (const [variantId, history] of historyByVariant) {
    const cells: Record<StockId, StockCell> = {
      stock1: { qty: 0, counted: false },
      stock2: { qty: 0, counted: false },
    }
    for (const stockId of STOCK_IDS) {
      cells[stockId] = cellQtyOf(history, variantId, stockId)
    }
    byVariant.set(variantId, cells)
  }

  const piecesByStock: Record<StockId, number> = { stock1: 0, stock2: 0 }
  for (const cells of byVariant.values()) {
    for (const stockId of STOCK_IDS) {
      if (cells[stockId].counted) piecesByStock[stockId] += cells[stockId].qty
    }
  }

  return { byVariant, piecesByStock, historyByVariant, movements }
}

/** A cell that has never been counted is unknown, not zero. */
export function cellOf(index: StockIndex, variantId: string, stockId: StockId): StockCell {
  const cells = index.byVariant.get(variantId)
  if (!cells) return { qty: 0, counted: false }
  return cells[stockId]
}

/** Number of catalogue variants not yet counted in a reserve. */
export function uncountedCount(
  index: StockIndex,
  variants: readonly { id: string }[],
  stockId: StockId,
): number {
  let total = 0
  for (const variant of variants) {
    if (!cellOf(index, variant.id, stockId).counted) total += 1
  }
  return total
}

/** Number of counted cells at or below zero (a shortage the operator must see). */
export function ruptureCount(
  index: StockIndex,
  variants: readonly { id: string }[],
  stockId: StockId,
): number {
  let total = 0
  for (const variant of variants) {
    const cell = cellOf(index, variant.id, stockId)
    if (cell.counted && cell.qty <= 0) total += 1
  }
  return total
}

/** Total pieces across counted cells for one reserve, restricted to a catalogue. */
export function piecesOf(
  index: StockIndex,
  variants: readonly { id: string }[],
  stockId: StockId,
): number {
  let total = 0
  for (const variant of variants) {
    const cell = cellOf(index, variant.id, stockId)
    if (cell.counted) total += cell.qty
  }
  return total
}
