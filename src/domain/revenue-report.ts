import { isInRange, todayKey } from './dates'
import { computeMetrics, computeTop } from './metrics'
import type { PeriodMetrics, TopEntry } from './metrics'
import type { Movement, Payment, SaleView, Settings } from './types'

/** One calendar month of a yearly revenue report. */
export interface RevenueMonth {
  /** 'YYYY-MM', e.g. '2026-02'. */
  key: string
  /** 0..11, like `Date#getMonth`. */
  monthIndex: number
  /** First business day of the month, 'YYYY-MM-DD'. */
  from: string
  /** Last business day of the month, 'YYYY-MM-DD'. */
  to: string
  /** Sale totals kept out of Fayda because a line cost is unknown. */
  pendingRevenue: number
  metrics: PeriodMetrics
}

/** A full calendar year: twelve readable months, year totals and rankings. */
export interface RevenueYear {
  year: number
  from: string
  to: string
  /** Sale totals kept out of Fayda because a line cost is unknown. */
  pendingRevenue: number
  metrics: PeriodMetrics
  /** Always twelve entries, ascending January..December, even when empty. */
  months: RevenueMonth[]
  topModels: TopEntry[]
  topSizes: TopEntry[]
}

/** Every year the shop has data for, newest first, plus the year being lived. */
export interface RevenueReport {
  years: RevenueYear[]
  currentYear: number
  /** No sale, no payment and no movement has ever been recorded. */
  empty: boolean
}

const MONTHS_PER_YEAR = 12

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** The 'YYYY-MM' key of a month, 0-indexed like `Date#getMonth`. */
export function monthKeyOf(year: number, monthIndex: number): string {
  return `${year}-${pad(monthIndex + 1)}`
}

/** First and last business day of a month; the calendar handles leap years. */
export function monthRange(year: number, monthIndex: number): { from: string; to: string } {
  const last = new Date(year, monthIndex + 1, 0)
  return {
    from: `${monthKeyOf(year, monthIndex)}-01`,
    to: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}`,
  }
}

/** First and last business day of a year. */
export function yearRange(year: number): { from: string; to: string } {
  return { from: `${year}-01-01`, to: monthRange(year, MONTHS_PER_YEAR - 1).to }
}

/** Month name alone, for the 12-row tables that already show the year above. */
export function monthName(year: number, monthIndex: number, language: 'fr' | 'ar'): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    month: 'long',
    numberingSystem: 'latn',
  }).format(new Date(year, monthIndex, 1))
}

/** Sale totals kept out of Fayda because at least one line cost is unknown. */
export function pendingRevenueIn(views: SaleView[], from: string, to: string): number {
  return views
    .filter(
      (view) => !view.canceled && view.costPending && isInRange(view.sale.businessDate, from, to),
    )
    .reduce((sum, view) => sum + view.totalDa, 0)
}

const BUSINESS_YEAR_PATTERN = /^\d{4}-/
// A malformed backup must never invent a phantom year 0 or 20.
const MIN_BUSINESS_YEAR = 1970
const MAX_BUSINESS_YEAR = 2999

/** The year a well-formed 'YYYY-MM-DD' business key names, or null when malformed. */
function yearOfBusinessDate(businessDate: string): number | null {
  if (!BUSINESS_YEAR_PATTERN.test(businessDate)) return null
  const year = Number(businessDate.slice(0, 4))
  return year >= MIN_BUSINESS_YEAR && year <= MAX_BUSINESS_YEAR ? year : null
}

/**
 * Every year that can carry a balance: the three business-date timelines plus
 * the year in progress, so the Bilans screen never hides the current year.
 */
function candidateYears(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  currentYear: number,
): number[] {
  const years = new Set<number>([currentYear])
  // A sale deleted as a data-entry mistake must not create an empty year: it
  // never happened. A refunded sale, on the other hand, did trade that year.
  const mistakeIds = new Set(
    views
      .filter((view) => view.canceled && view.cancelKind === 'mistake')
      .map((view) => view.sale.id),
  )
  const collect = (businessDate: string) => {
    const year = yearOfBusinessDate(businessDate)
    if (year !== null) years.add(year)
  }
  for (const view of views) {
    if (!mistakeIds.has(view.sale.id)) collect(view.sale.businessDate)
  }
  for (const payment of payments) {
    if (!mistakeIds.has(payment.saleId)) collect(payment.businessDate)
  }
  for (const movement of movements) collect(movement.businessDate)
  return [...years].sort((left, right) => right - left)
}

/**
 * Aggregates one year from the shared pure formulas: twelve month slices plus
 * the whole-year metrics and rankings. No money formula is written here.
 */
function buildYear(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  settings: Settings,
  year: number,
): RevenueYear {
  const range = yearRange(year)
  const months: RevenueMonth[] = []

  for (let monthIndex = 0; monthIndex < MONTHS_PER_YEAR; monthIndex += 1) {
    const month = monthRange(year, monthIndex)
    months.push({
      key: monthKeyOf(year, monthIndex),
      monthIndex,
      from: month.from,
      to: month.to,
      pendingRevenue: pendingRevenueIn(views, month.from, month.to),
      metrics: computeMetrics(views, payments, movements, settings, month.from, month.to),
    })
  }

  return {
    year,
    from: range.from,
    to: range.to,
    pendingRevenue: pendingRevenueIn(views, range.from, range.to),
    metrics: computeMetrics(views, payments, movements, settings, range.from, range.to),
    months,
    topModels: computeTop(views, range.from, range.to, 'product'),
    topSizes: computeTop(views, range.from, range.to, 'size'),
  }
}

/**
 * The pure balance behind the Bilans screen: one entry per year the shop has
 * ever traded in, newest first, with twelve months and ranking tops.
 */
export function computeRevenueReport(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  settings: Settings,
): RevenueReport {
  const currentYear = Number(todayKey(settings.dayStartHour).slice(0, 4))
  const years = candidateYears(views, payments, movements, currentYear)

  return {
    years: years.map((year) => buildYear(views, payments, movements, settings, year)),
    currentYear,
    empty: views.length === 0 && payments.length === 0 && movements.length === 0,
  }
}
