import { eachDay } from './dates'
import { lineNet } from './metrics'
import type { SaleView } from './types'

/**
 * Read-only statistics for the linked shop.
 *
 * Everything is computed from the tickets the owner is allowed to read; there
 * is no purchase price in this shop, so no Fayda, margin or cost ever appears
 * here. Money stays integer dinars.
 */
export interface LinkedTotals {
  /** Sum of the live tickets, in dinars. */
  ca: number
  collected: number
  remaining: number
  tickets: number
  /** Rounded average ticket, in dinars (0 when there is no ticket). */
  basketDa: number
}

export function linkedTotals(views: SaleView[]): LinkedTotals {
  let ca = 0
  let collected = 0
  let remaining = 0
  let tickets = 0

  for (const view of views) {
    if (view.canceled) continue
    tickets += 1
    ca += view.totalDa
    collected += view.paidDa
    remaining += view.resteDa
  }

  return {
    ca,
    collected,
    remaining,
    tickets,
    basketDa: tickets > 0 ? Math.round(ca / tickets) : 0,
  }
}

export interface LinkedDayPoint {
  date: string
  ca: number
}

/** Sold amount per business day, gaps included, so the chart keeps a shape. */
export function linkedDailySeries(views: SaleView[], from: string, to: string): LinkedDayPoint[] {
  const byDay = new Map<string, number>()
  for (const view of views) {
    if (view.canceled) continue
    const date = view.sale.businessDate
    byDay.set(date, (byDay.get(date) ?? 0) + view.totalDa)
  }
  return eachDay(from, to).map((date) => ({ date, ca: byDay.get(date) ?? 0 }))
}

export interface LinkedTopEntry {
  key: string
  nameFr: string
  nameAr: string
  qty: number
  revenueDa: number
}

function rank(entries: Iterable<LinkedTopEntry>, limit: number): LinkedTopEntry[] {
  return [...entries]
    .sort((a, b) => b.revenueDa - a.revenueDa || b.qty - a.qty || a.key.localeCompare(b.key))
    .slice(0, Math.max(0, limit))
}

/** Best models by sold amount, then by quantity. */
export function linkedTopProducts(views: SaleView[], limit = 5): LinkedTopEntry[] {
  const byKey = new Map<string, LinkedTopEntry>()
  for (const view of views) {
    if (view.canceled) continue
    for (const line of view.lines) {
      const key = `${line.nameFr}|${line.sizeLabel}`
      const entry = byKey.get(key) ?? {
        key,
        nameFr: line.nameFr,
        nameAr: line.nameAr,
        qty: 0,
        revenueDa: 0,
      }
      entry.qty += line.qty
      entry.revenueDa += lineNet(line)
      byKey.set(key, entry)
    }
  }
  return rank(byKey.values(), limit)
}

/** Best sizes by sold amount. */
export function linkedTopSizes(views: SaleView[], limit = 5): LinkedTopEntry[] {
  const byKey = new Map<string, LinkedTopEntry>()
  for (const view of views) {
    if (view.canceled) continue
    for (const line of view.lines) {
      const key = line.sizeLabel || '—'
      const entry = byKey.get(key) ?? {
        key,
        nameFr: line.sizeLabel,
        nameAr: line.sizeLabel,
        qty: 0,
        revenueDa: 0,
      }
      entry.qty += line.qty
      entry.revenueDa += lineNet(line)
      byKey.set(key, entry)
    }
  }
  return rank(byKey.values(), limit)
}
