import {
  STOCK_IDS,
  contributionTo,
  isAfter,
  isCardImpact,
  pendingOrders,
  type BedOrder,
  type StockIndex,
} from './stock'
import type { Sale, SaleLine, StockCountScope, StockId, StockMovement, Variant } from './types'

/**
 * The simple visible stock: ONE line per variant (model × size × shade), and
 * since ADR 0014 possibly TWO counters on that line — pieces on the shelf AND
 * pending orders — because the nature is chosen per sale, not per product.
 *
 * This module is a pure projection over the ledger in `stock.ts`. It stores
 * nothing: every number is recomputed from the movements, so two offline
 * devices converge by addition and a sale can never be blocked by a count.
 * Nothing here touches IndexedDB, React or money.
 *
 * Product invariant (INV-S1): for the orders counter,
 *   orderTotal === Σ(active card impacts) + anonymousQty
 * by construction, because total and card list share `isCardImpact`.
 *
 * Counted baselines are scoped (ADR 0014): an `inventaire` row counts either
 * the shelf or the orders (`countScope`). Historical rows without the marker
 * keep their old meaning through the variant's historical nature: a
 * `commande` variant's unmarked count was an orders baseline, a `stock`
 * variant's was a shelf baseline. The variant's `availability` is therefore
 * only a DEFAULT (pres preselected at sale time) and a legacy interpreter,
 * never a gate on what a line may hold.
 */

export type StockNature = 'stock' | 'commande'
export type ShelfState = 'connu' | 'partiel' | 'inconnu'

export interface StockReserveView {
  /** Shelf quantity when shelf-counted, else null (unknown, never 0). */
  qty: number | null
  /** Raw shelf sum before any shelf count (diagnostic only). */
  raw: number
  counted: boolean
  /** Pending orders of this reserve: cards + anonymous baseline. */
  orderQty: number
}

export interface StockLineView {
  variantId: string
  productId: string
  /** Historical/default nature of the variant — a preselection, not a gate. */
  nature: StockNature
  shelfState: ShelfState
  /** Shelf pieces summed over the shelf-counted reserves (0 when none counted). */
  shelfTotal: number
  reserves: Record<StockId, StockReserveView>
  /** Cards + anonymous baseline, both reserves. Always displayed when > 0. */
  orderTotal: number
  /** Pre-app pending orders counted by the operator, without a buyer name. */
  anonymousQty: number
  /** Legacy negative orders baseline, hors total. */
  unexplainedQty: number
  /** Shelf-counted cells at or below zero. */
  ruptures: number
  /** Any shelf movement ever (vente/reception/transfert/shelf count). */
  hasShelfActivity: boolean
  /** Any order movement ever (commande impact or orders count). */
  hasOrderActivity: boolean
  lastMovementAt: string | null
}

export interface StockBoardTotals {
  /** Total shelf-counted pieces, both reserves, every variant. Null = none counted. */
  pieces: number | null
  shelfState: ShelfState
  /** Pending orders everywhere (cards + anonymous). */
  onOrder: number
  ruptures: number
  /** Never-counted shelf cells of `stock`-default variants (the guided queue). */
  toCountCells: number
  countedShelfCells: number
  shelfCells: number
}

export interface StockBoard {
  lines: Map<string, StockLineView>
  totals: StockBoardTotals
}

type VariantLike = Pick<Variant, 'id' | 'productId' | 'availability'>

/** The scope an inventory row counts in, historical rows included. */
export function countScopeOf(
  movement: StockMovement,
  legacyNature: StockNature,
): StockCountScope | null {
  if (movement.kind !== 'inventaire') return null
  if (movement.countScope === 'shelf' || movement.countScope === 'orders') {
    return movement.countScope
  }
  return legacyNature === 'commande' ? 'orders' : 'shelf'
}

/** Latest active inventory row of one cell for one scope. */
export function latestScopedInventory(
  movements: readonly StockMovement[],
  variantId: string,
  stockId: StockId,
  scope: StockCountScope,
  legacyNature: StockNature,
): StockMovement | null {
  let latest: StockMovement | null = null
  for (const movement of movements) {
    if (!movement.active || movement.variantId !== variantId || movement.stockId !== stockId) {
      continue
    }
    if (countScopeOf(movement, legacyNature) !== scope) continue
    if (!latest || isAfter(movement, latest)) latest = movement
  }
  return latest
}

/**
 * Shelf quantity of one cell under the mixed model: latest shelf baseline +
 * shelf contributions after it; without a shelf baseline, the raw sum and
 * `counted: false` (unknown, never presented as a verified quantity).
 */
export function shelfQtyOf(
  movements: readonly StockMovement[],
  variantId: string,
  stockId: StockId,
  legacyNature: StockNature,
): { qty: number; counted: boolean } {
  // ADR 0014: the shelf counter reads shelf rows only — a `commande` impact
  // is a workshop order, never a piece on the shelf, whichever variant it
  // was sold from.
  const shelfContribution = (movement: StockMovement): number =>
    movement.kind === 'commande' ? 0 : contributionTo(movement, stockId)
  const baseline = latestScopedInventory(movements, variantId, stockId, 'shelf', legacyNature)
  if (!baseline) {
    let raw = 0
    for (const movement of movements) {
      if (movement.variantId !== variantId) continue
      raw += shelfContribution(movement)
    }
    return { qty: raw, counted: false }
  }
  let qty = baseline.deltaQty
  for (const movement of movements) {
    if (movement.variantId !== variantId) continue
    if (!isAfter(movement, baseline)) continue
    qty += shelfContribution(movement)
  }
  return { qty, counted: true }
}

/** Sum of the card impacts of one cell (or of the whole variant when omitted). */
export function cardQtyOf(
  movements: readonly StockMovement[],
  variantId: string,
  stockId?: StockId,
): number {
  let total = 0
  for (const movement of movements) {
    if (!isCardImpact(movement)) continue
    if (movement.variantId !== variantId) continue
    if (stockId && movement.stockId !== stockId) continue
    total += Math.trunc(movement.deltaQty)
  }
  return total
}

/**
 * The unnamed starting count of one orders cell: the latest orders-scoped
 * inventory stores `counted − named at count time`, so a positive remainder
 * is exactly the pre-app orders no sale explains.
 */
export function anonymousQtyOf(
  index: StockIndex,
  variantId: string,
  stockId: StockId,
  legacyNature: StockNature,
): number {
  const baseline = latestScopedInventory(
    index.movements,
    variantId,
    stockId,
    'orders',
    legacyNature,
  )
  return Math.max(0, baseline?.deltaQty ?? 0)
}

export function unexplainedQtyOf(
  index: StockIndex,
  variantId: string,
  stockId: StockId,
  legacyNature: StockNature,
): number {
  const baseline = latestScopedInventory(
    index.movements,
    variantId,
    stockId,
    'orders',
    legacyNature,
  )
  return Math.max(0, -(baseline?.deltaQty ?? 0))
}

/** Pending orders of one cell: named cards + anonymous baseline (INV-S1). */
export function orderQtyOf(
  index: StockIndex,
  variantId: string,
  stockId: StockId,
  legacyNature: StockNature,
): number {
  return (
    cardQtyOf(index.movements, variantId, stockId) +
    anonymousQtyOf(index, variantId, stockId, legacyNature)
  )
}

function reserveView(index: StockIndex, variant: VariantLike, stockId: StockId): StockReserveView {
  const shelf = shelfQtyOf(index.movements, variant.id, stockId, variant.availability)
  return {
    qty: shelf.counted ? shelf.qty : null,
    raw: shelf.qty,
    counted: shelf.counted,
    orderQty: orderQtyOf(index, variant.id, stockId, variant.availability),
  }
}

/** The visible line of one variant: shelf counter AND orders counter. Pure. */
export function stockLineView(index: StockIndex, variant: VariantLike): StockLineView {
  const reserves: Record<StockId, StockReserveView> = {
    stock1: reserveView(index, variant, 'stock1'),
    stock2: reserveView(index, variant, 'stock2'),
  }
  const countedReserves = STOCK_IDS.filter((id) => reserves[id].counted).length
  const shelfState: ShelfState =
    countedReserves === 2 ? 'connu' : countedReserves === 1 ? 'partiel' : 'inconnu'
  const shelfTotal = STOCK_IDS.reduce(
    (sum, id) => sum + (reserves[id].counted ? (reserves[id].qty ?? 0) : 0),
    0,
  )
  const anonymousQty = STOCK_IDS.reduce(
    (sum, id) => sum + anonymousQtyOf(index, variant.id, id, variant.availability),
    0,
  )
  const unexplainedQty = STOCK_IDS.reduce(
    (sum, id) => sum + unexplainedQtyOf(index, variant.id, id, variant.availability),
    0,
  )
  const orderTotal = STOCK_IDS.reduce((sum, id) => sum + reserves[id].orderQty, 0)
  const ruptures = STOCK_IDS.filter(
    (id) => reserves[id].counted && (reserves[id].qty ?? 0) <= 0,
  ).length
  const history = index.historyByVariant.get(variant.id) ?? []
  const hasShelfActivity = history.some(
    (m) =>
      m.kind === 'vente' ||
      m.kind === 'reception' ||
      m.kind === 'transfert' ||
      countScopeOf(m, variant.availability) === 'shelf',
  )
  const hasOrderActivity = history.some(
    (m) => m.kind === 'commande' || countScopeOf(m, variant.availability) === 'orders',
  )

  return {
    variantId: variant.id,
    productId: variant.productId,
    nature: variant.availability,
    shelfState,
    shelfTotal,
    reserves,
    orderTotal,
    anonymousQty,
    unexplainedQty,
    ruptures,
    hasShelfActivity,
    hasOrderActivity,
    lastMovementAt: history[0]?.createdAt ?? null,
  }
}

/** Every variant's visible line plus the shop-wide totals, in one pass. */
export function buildStockBoard(index: StockIndex, variants: readonly VariantLike[]): StockBoard {
  const lines = new Map<string, StockLineView>()
  let pieces: number | null = null
  let countedShelfCells = 0
  let shelfCells = 0
  let onOrder = 0
  let ruptures = 0

  for (const variant of variants) {
    const line = stockLineView(index, variant)
    lines.set(variant.id, line)
    onOrder += line.orderTotal
    ruptures += line.ruptures
    for (const id of STOCK_IDS) {
      if (!line.reserves[id].counted) continue
      pieces = (pieces ?? 0) + (line.reserves[id].qty ?? 0)
      if (variant.availability === 'stock') countedShelfCells += 1
    }
    if (variant.availability === 'stock') shelfCells += 2
  }

  const shelfState: ShelfState =
    shelfCells === 0 || countedShelfCells === 0
      ? 'inconnu'
      : countedShelfCells >= shelfCells
        ? 'connu'
        : 'partiel'

  return {
    lines,
    totals: {
      pieces,
      shelfState,
      onOrder,
      ruptures,
      toCountCells: shelfCells - countedShelfCells,
      countedShelfCells,
      shelfCells,
    },
  }
}

export interface FirstCountCell {
  variantId: string
  stockId: StockId
  /** What the ledger already sums to on the shelf, when any movement exists. */
  expected: number | null
}

/**
 * The guided first-count queue: shelf cells never counted, for variants whose
 * default nature is `stock` (the normal shelf assortment), variant order
 * first, Stock 1 before Stock 2 inside one variant.
 */
export function firstCountQueue(
  variants: readonly VariantLike[],
  index: StockIndex,
): FirstCountCell[] {
  const queue: FirstCountCell[] = []
  for (const variant of variants) {
    if (variant.availability !== 'stock') continue
    for (const stockId of STOCK_IDS) {
      const shelf = shelfQtyOf(index.movements, variant.id, stockId, variant.availability)
      if (shelf.counted) continue
      const movements = index.historyByVariant.get(variant.id) ?? []
      const hasRows = movements.some((m) => m.stockId === stockId || m.toStockId === stockId)
      queue.push({
        variantId: variant.id,
        stockId,
        expected: hasRows ? shelf.qty : null,
      })
    }
  }
  return queue
}

/**
 * Pending bed orders of one variant across BOTH reserves and BOTH shops,
 * joined to their buyer. A linked-shop card exists even when the linked
 * snapshot has not loaded yet (buyer fields stay null → "Boutique 2"), so the
 * visible total never depends on a background sync.
 */
export function allPendingOrders(input: {
  variantId: string
  ownMovements: readonly StockMovement[]
  linkedMovements: readonly StockMovement[]
  lines: readonly SaleLine[]
  sales: readonly Sale[]
  linkedLines: readonly SaleLine[]
  linkedSales: readonly Sale[]
}): BedOrder[] {
  const own: BedOrder[] = []
  const linked: BedOrder[] = []
  for (const stockId of STOCK_IDS) {
    own.push(
      ...pendingOrders(
        input.ownMovements,
        input.variantId,
        stockId,
        input.lines,
        input.sales,
        'own',
      ),
    )
    linked.push(
      ...pendingOrders(
        input.linkedMovements,
        input.variantId,
        stockId,
        input.linkedLines,
        input.linkedSales,
        'linked',
      ),
    )
  }
  return [...own, ...linked].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/**
 * Sold lines chosen as pending orders (or, historically, lines of a
 * made-to-order variant) with no stock impact at all: the ticket exists in
 * the Journal but no order card can be shown until the impact is backfilled.
 * Only live, undelivered sales since `sinceBusinessDate`.
 */
export function orphanOrderLinesOf(input: {
  index: StockIndex
  variants: readonly VariantLike[]
  sales: readonly Sale[]
  lines: readonly SaleLine[]
  sinceBusinessDate: string
}): SaleLine[] {
  const natureByVariant = new Map(
    input.variants.map((variant) => [variant.id, variant.availability]),
  )
  const saleById = new Map(input.sales.map((sale) => [sale.id, sale]))
  const impacted = new Set(
    input.index.movements.map((movement) => movement.saleLineId).filter(Boolean),
  )
  const orphans: SaleLine[] = []
  for (const line of input.lines) {
    if (!line.variantId) continue
    const isOrder =
      line.saleNature === 'commande' || natureByVariant.get(line.variantId) === 'commande'
    if (!isOrder) continue
    if (impacted.has(line.id)) continue
    const sale = saleById.get(line.saleId)
    if (!sale) continue
    if (sale.canceledAt || sale.orderState === 'delivered') continue
    if (sale.businessDate < input.sinceBusinessDate) continue
    orphans.push(line)
  }
  return orphans
}
