import { eachDay } from './dates'
import {
  linkedDailySeries,
  linkedMonthlySeries,
  linkedTopProducts,
  linkedTopSizes,
  linkedTotals,
  type LinkedDayPoint,
  type LinkedMonthPoint,
  type LinkedTopEntry,
  type LinkedTotals,
} from './linked-stats'
import type { SaleView } from './types'

/** A window up to this many days is printed day by day; longer ones monthly. */
export const LINKED_REPORT_DAILY_LIMIT_DAYS = 62

/**
 * The printable balance of the linked shop ("Boutique 2").
 *
 * Pure data, no DOM: the canvas renderer only formats and paints it. This shop
 * stores no purchase price, no Fayda, no charges and no cashier, so the model
 * has no field for them — a PDF can never invent a margin it was not given.
 * Every aggregate comes from `linked-stats`, which already excludes canceled
 * tickets, so the screen and the PDF can never disagree on a number.
 */
export interface LinkedReport {
  label: string
  shopName: string | null
  /** Business window covered by the export, 'YYYY-MM-DD' (inclusive). */
  from: string
  to: string
  /** ISO timestamp of the export itself. */
  generatedAt: string
  /** ISO timestamp of the cloud read the numbers come from (`fetchedAt`). */
  dataAt: string
  totals: LinkedTotals
  /** Canceled tickets of the window: counted here, excluded from `totals`. */
  canceledTickets: number
  /** Twelve rows, January→December of the year `to` belongs to. */
  months: LinkedMonthPoint[]
  /** One row per day, only for a short window; empty for a yearly one. */
  days: LinkedDayPoint[]
  topProducts: LinkedTopEntry[]
  topSizes: LinkedTopEntry[]
  /** The cloud read hit the row cap: the totals are a lower bound. */
  truncated: boolean
}

export interface LinkedReportInput {
  /** The tickets of the exported window, canceled ones included. */
  views: SaleView[]
  label: string
  shopName: string | null
  from: string
  to: string
  /** ISO timestamp of the snapshot those tickets were read from. */
  fetchedAt: string
  truncated: boolean
  /** Injected clock, so a test can pin `generatedAt`. */
  now?: Date
}

/** January→December of the calendar year `to` belongs to. */
function yearOf(to: string): { from: string; to: string } {
  const year = to.slice(0, 4)
  return { from: `${year}-01-01`, to: `${year}-12-31` }
}

/**
 * Number of business days in the window, stopping one past the daily limit:
 * the renderer only needs to know whether a daily table is worth it, not the
 * exact length of a multi-year window.
 */
function windowDays(from: string, to: string): number {
  return eachDay(from, to, LINKED_REPORT_DAILY_LIMIT_DAYS + 1).length
}

/**
 * Build the report the linked-shop PDF prints.
 *
 * Money stays integer dinars and is delegated: totals to `linkedTotals`,
 * series and rankings to `linked-stats`. A canceled ticket is counted in
 * `canceledTickets` and stays out of every figure, which the helpers already
 * enforce — the count is only there so the sheet can say so.
 */
export function buildLinkedReport(input: LinkedReportInput): LinkedReport {
  const { views, label, shopName, from, to, fetchedAt, truncated, now } = input
  const year = yearOf(to)
  const months = linkedMonthlySeries(views, year.from, year.to)
  const days =
    windowDays(from, to) <= LINKED_REPORT_DAILY_LIMIT_DAYS ? linkedDailySeries(views, from, to) : []

  let canceledTickets = 0
  for (const view of views) {
    if (view.canceled) canceledTickets += 1
  }

  return {
    label,
    shopName,
    from,
    to,
    generatedAt: (now ?? new Date()).toISOString(),
    dataAt: fetchedAt,
    totals: linkedTotals(views),
    canceledTickets,
    months,
    days,
    topProducts: linkedTopProducts(views),
    topSizes: linkedTopSizes(views),
    truncated,
  }
}
