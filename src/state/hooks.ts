import { useMemo } from 'react'

import { buildSaleViews, computeMetrics, computeTop, type PeriodMetrics } from '@/domain/metrics'
import { addDays, previousRange, rangeFor, todayKey } from '@/domain/dates'
import {
  buildStockIndex,
  namedPendingQty,
  pendingOrders,
  pendingQtyOf,
  type BedOrder,
  type StockIndex,
} from '@/domain/stock'
import {
  allPendingOrders,
  buildStockBoard,
  orphanOrderLinesOf,
  type StockBoard,
  type StockLineView,
} from '@/domain/stock-view'
import type { Period, StockId } from '@/domain/types'
import { useAppStore } from '@/state/store'
import { useLinkedShopStore } from '@/state/linked-shop'

export function useSaleViews() {
  const sales = useAppStore((state) => state.sales)
  const lines = useAppStore((state) => state.lines)
  const payments = useAppStore((state) => state.payments)

  return useMemo(() => buildSaleViews(sales, lines, payments), [sales, lines, payments])
}

export function usePeriodMetrics(period: Period): {
  metrics: PeriodMetrics
  previous: PeriodMetrics
  range: { from: string; to: string }
} {
  const views = useSaleViews()
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const settings = useAppStore((state) => state.settings)

  return useMemo(() => {
    const range = rangeFor(period, settings.dayStartHour)
    let prevRange: { from: string; to: string }
    if (period === 'month') {
      const monthStart = range.from
      const previousMonthEnd = addDays(monthStart, -1)
      prevRange = { from: `${previousMonthEnd.slice(0, 7)}-01`, to: previousMonthEnd }
    } else {
      prevRange = previousRange(range.from, range.to)
    }
    return {
      range,
      metrics: computeMetrics(views, payments, movements, settings, range.from, range.to),
      previous: computeMetrics(views, payments, movements, settings, prevRange.from, prevRange.to),
    }
  }, [views, payments, movements, settings, period])
}

export function useTopEntries(period: Period, mode: 'product' | 'size') {
  const views = useSaleViews()
  const settings = useAppStore((state) => state.settings)

  return useMemo(() => {
    const range = rangeFor(period, settings.dayStartHour)
    return computeTop(views, range.from, range.to, mode)
  }, [views, settings, period, mode])
}

/**
 * The stock projection: the device's own ledger plus the read-only mirror of
 * the linked shop, deduplicated by id. Memoised on the two source arrays so a
 * render never rebuilds the index unless a row actually changed.
 */
export function useStockIndex(): StockIndex {
  const stockMovements = useAppStore((state) => state.stockMovements)
  const linkedStock = useAppStore((state) => state.linkedStock)

  return useMemo(() => buildStockIndex(stockMovements, linkedStock), [stockMovements, linkedStock])
}

/**
 * The simple stock board (ADR 0013): one visible line per variant — both
 * reserves combined — plus shop-wide totals. Memoised on the ledger, the
 * catalogue and nothing else: quantities never wait on sales or the network.
 */
export function useStockBoard(): StockBoard {
  const index = useStockIndex()
  const variants = useAppStore((state) => state.variants)

  return useMemo(() => buildStockBoard(index, variants), [index, variants])
}

/**
 * Pending bed orders of one variant across BOTH reserves and both shops,
 * joined to their buyer, plus the anonymous baseline and the legacy
 * unexplained remainder. The card list and the quantity share the board's
 * line view, so they agree by construction (INV-S1).
 */
export function useVariantOrders(variantId: string | null): {
  orders: BedOrder[]
  line: StockLineView | null
  orphanLineIds: string[]
} {
  const board = useStockBoard()
  const index = useStockIndex()
  const ownMovements = useAppStore((state) => state.stockMovements)
  const linkedMovements = useAppStore((state) => state.linkedStock)
  const lines = useAppStore((state) => state.lines)
  const sales = useAppStore((state) => state.sales)
  const variants = useAppStore((state) => state.variants)
  const settings = useAppStore((state) => state.settings)
  const linkedSnapshot = useLinkedShopStore((state) => state.snapshot)

  return useMemo(() => {
    if (!variantId) return { orders: [], line: null, orphanLineIds: [] }
    const line = board.lines.get(variantId) ?? null
    const orders = allPendingOrders({
      variantId,
      ownMovements,
      linkedMovements,
      lines,
      sales,
      linkedLines: linkedSnapshot?.lines ?? [],
      linkedSales: linkedSnapshot?.sales ?? [],
    })
    const sinceBusinessDate = addDays(todayKey(settings.dayStartHour), -90)
    const orphanLineIds = orphanOrderLinesOf({
      index,
      variants,
      sales,
      lines,
      sinceBusinessDate,
    })
      .filter((orphan) => orphan.variantId === variantId)
      .map((orphan) => orphan.id)
    return { orders, line, orphanLineIds }
  }, [
    board,
    index,
    ownMovements,
    linkedMovements,
    lines,
    sales,
    variants,
    settings,
    linkedSnapshot,
    variantId,
  ])
}

/**
 * Pending bed orders of one cell, joined to their buyer.
 *
 * Pure projection: no IndexedDB read, no query. The linked shop's orders are
 * included (their buyer is read from the read-only linked snapshot when the
 * window covers it) so the owner sees the whole shared stock. `pendingQty` is
 * the displayed quantity (nameless baseline + active orders, clamped at zero);
 * `unnamedQty` is the part the operator entered as a starting count.
 */
export function useBedOrders(
  variantId: string | null,
  stockId: StockId,
): {
  orders: BedOrder[]
  namedQty: number
  unnamedQty: number
  pendingQty: number
  counted: boolean
} {
  const index = useStockIndex()
  const ownMovements = useAppStore((state) => state.stockMovements)
  const linkedMovements = useAppStore((state) => state.linkedStock)
  const lines = useAppStore((state) => state.lines)
  const sales = useAppStore((state) => state.sales)
  const linkedSnapshot = useLinkedShopStore((state) => state.snapshot)

  return useMemo(() => {
    if (!variantId) {
      return { orders: [], namedQty: 0, unnamedQty: 0, pendingQty: 0, counted: false }
    }
    const own = pendingOrders(ownMovements, variantId, stockId, lines, sales, 'own')
    const linked = pendingOrders(
      linkedMovements,
      variantId,
      stockId,
      linkedSnapshot?.lines ?? [],
      linkedSnapshot?.sales ?? [],
      'linked',
    )
    const orders = [...own, ...linked].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const namedQty = namedPendingQty(orders)
    const pending = pendingQtyOf(index, variantId, stockId)
    return {
      orders,
      namedQty,
      unnamedQty: Math.max(0, pending.qty - namedQty),
      pendingQty: Math.max(0, pending.qty),
      counted: pending.counted,
    }
  }, [index, ownMovements, linkedMovements, lines, sales, linkedSnapshot, variantId, stockId])
}
