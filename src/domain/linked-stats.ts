import { addDays, eachDay, startOfMonth, startOfYear, todayKey } from './dates'
import { lineNet } from './metrics'
import { optionFields, type OptionFields } from './options'
import type { SaleView } from './types'

/** Periods offered by the linked shop, including the yearly view. */
export type LinkedPeriod = 'today' | '7d' | 'month' | 'year'

/**
 * The window read for one period. Kept separate from `rangeFor` on purpose:
 * the owner's metrics are unchanged by the linked screen.
 */
export function linkedRange(
  period: LinkedPeriod,
  dayStartHour: number,
): { from: string; to: string } {
  const today = todayKey(dayStartHour)
  switch (period) {
    case 'today':
      return { from: today, to: today }
    case '7d':
      return { from: addDays(today, -6), to: today }
    case 'month':
      return { from: startOfMonth(today), to: today }
    case 'year':
      return { from: startOfYear(today), to: today }
  }
}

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

export interface LinkedMonthPoint {
  /** `YYYY-MM`. */
  month: string
  ca: number
  collected: number
  tickets: number
}

/**
 * Yearly view: one row per month of the window, gaps included. A year of daily
 * bars would be unreadable; twelve months are the shape an owner reads.
 */
export function linkedMonthlySeries(
  views: SaleView[],
  from: string,
  to: string,
): LinkedMonthPoint[] {
  const months: string[] = []
  let year = Number(from.slice(0, 4))
  let month = Number(from.slice(5, 7))
  const endYear = Number(to.slice(0, 4))
  const endMonth = Number(to.slice(5, 7))
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`)
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }

  const byMonth = new Map<string, LinkedMonthPoint>(
    months.map((key) => [key, { month: key, ca: 0, collected: 0, tickets: 0 }]),
  )
  for (const view of views) {
    if (view.canceled) continue
    const entry = byMonth.get(view.sale.businessDate.slice(0, 7))
    if (!entry) continue
    entry.ca += view.totalDa
    entry.collected += view.paidDa
    entry.tickets += 1
  }

  return months.map((key) => byMonth.get(key) as LinkedMonthPoint)
}

export interface LinkedSoldLine extends OptionFields {
  id: string
  saleId: string
  /** Business date of the ticket. */
  date: string
  createdAt: string
  nameFr: string
  nameAr: string
  sizeLabel: string
  qty: number
  unitPriceDa: number
  /** Selling amount of the line (`unit × qty − discount`). */
  totalDa: number
}

/** Every sold line of the window, newest ticket first. */
export function linkedSoldLines(views: SaleView[]): LinkedSoldLine[] {
  const rows: LinkedSoldLine[] = []
  for (const view of views) {
    if (view.canceled) continue
    for (const line of view.lines) {
      rows.push({
        id: line.id,
        saleId: view.sale.id,
        date: view.sale.businessDate,
        createdAt: view.sale.createdAt,
        nameFr: line.nameFr,
        nameAr: line.nameAr,
        sizeLabel: line.sizeLabel,
        ...optionFields(line),
        qty: line.qty,
        unitPriceDa: line.unitPriceDa,
        totalDa: lineNet(line),
      })
    }
  }
  return rows.sort(
    (a, b) =>
      b.createdAt.localeCompare(a.createdAt) ||
      a.nameFr.localeCompare(b.nameFr) ||
      a.sizeLabel.localeCompare(b.sizeLabel),
  )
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
