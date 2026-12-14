import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildSaleViews, computeMetrics, computeTop } from './metrics'
import {
  computeRevenueReport,
  monthKeyOf,
  monthName,
  monthRange,
  pendingRevenueIn,
  yearRange,
} from './revenue-report'
import type { PeriodMetrics } from './metrics'
import type { RevenueMonth, RevenueReport, RevenueYear } from './revenue-report'
import type { Movement, Payment, Sale, SaleLine, SaleView, Settings } from './types'

const settings: Settings = {
  shopName: 'Literie & Lits',
  language: 'fr',
  theme: 'light',
  currency: 'da',
  dayStartHour: 0,
  floatDa: 5_000,
  onboarded: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  version: 1,
}

// The report derives "the year being lived" from the wall clock, so pin it.
const NOW = '2026-06-15T12:00:00.000Z'
const CURRENT_YEAR = 2026

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) })
})

afterEach(() => {
  vi.useRealTimers()
})

function sale(partial: Partial<Sale> & Pick<Sale, 'id' | 'businessDate'>): Sale {
  return {
    createdAt: `${partial.businessDate}T10:00:00.000Z`,
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: `${partial.businessDate}T10:00:00.000Z`,
    ...partial,
  }
}

function line(saleId: string, overrides: Partial<SaleLine> = {}): SaleLine {
  return {
    id: `${saleId}-line`,
    saleId,
    productId: 'p1',
    variantId: 'v1',
    nameFr: 'Matelas Ortho',
    nameAr: 'مرتبة',
    emblem: 'ortho',
    sizeLabel: '160×190',
    unitPriceDa: 38_000,
    discountDa: 0,
    costDa: 28_000,
    qty: 1,
    ...overrides,
  }
}

function payment(
  overrides: Partial<Payment> & Pick<Payment, 'saleId' | 'amountDa' | 'businessDate'>,
): Payment {
  const { saleId, amountDa, businessDate } = overrides
  return {
    id: `pay-${saleId}-${businessDate}-${amountDa}`,
    paidAt: `${businessDate}T10:00:00.000Z`,
    kind: 'total',
    note: null,
    ...overrides,
  }
}

function movement(
  overrides: Partial<Movement> & Pick<Movement, 'category' | 'amountDa' | 'businessDate'>,
): Movement {
  const { category, amountDa, businessDate } = overrides
  return {
    id: `mov-${category}-${businessDate}-${amountDa}`,
    createdAt: `${businessDate}T12:00:00.000Z`,
    note: null,
    saleId: null,
    marginDeltaDa: null,
    ...overrides,
  }
}

/** Builds the report exactly the way the Bilans screen will feed it. */
function reportFor(
  sales: Sale[],
  lines: SaleLine[],
  payments: Payment[],
  movements: Movement[] = [],
): RevenueReport {
  const views = buildSaleViews(sales, lines, payments)
  return computeRevenueReport(views, payments, movements, settings)
}

function yearOf(report: RevenueReport, year: number): RevenueYear {
  const found = report.years.find((entry) => entry.year === year)
  if (!found) throw new Error(`report is missing year ${year}`)
  return found
}

function monthOf(year: RevenueYear, monthIndex: number): RevenueMonth {
  const found = year.months.find((month) => month.monthIndex === monthIndex)
  if (!found) throw new Error(`year ${year.year} is missing month ${monthIndex}`)
  return found
}

type InvariantMetric =
  | 'ca'
  | 'encaisse'
  | 'rasElMal'
  | 'faydaBrute'
  | 'marginReversals'
  | 'faydaNette'
  | 'charges'
  | 'sorties'
  | 'nbVentes'
  | 'pendingCostCount'
  | 'pendingCostValue'
  | 'resteEnAttente'

const INVARIANT_METRICS: readonly InvariantMetric[] = [
  'ca',
  'encaisse',
  'rasElMal',
  'faydaBrute',
  'marginReversals',
  'faydaNette',
  'charges',
  'sorties',
  'nbVentes',
  'pendingCostCount',
  'pendingCostValue',
  'resteEnAttente',
]

type MoneyField =
  | 'ca'
  | 'encaisse'
  | 'sorties'
  | 'caisseAttendue'
  | 'rasElMal'
  | 'faydaBrute'
  | 'marginReversals'
  | 'faydaNette'
  | 'charges'
  | 'panierMoyen'
  | 'pendingCostValue'
  | 'resteEnAttente'

const MONEY_FIELDS: readonly MoneyField[] = [
  'ca',
  'encaisse',
  'sorties',
  'caisseAttendue',
  'rasElMal',
  'faydaBrute',
  'marginReversals',
  'faydaNette',
  'charges',
  'panierMoyen',
  'pendingCostValue',
  'resteEnAttente',
]

function expectIntegerMoney(metrics: PeriodMetrics): void {
  for (const field of MONEY_FIELDS) {
    expect(Number.isInteger(metrics[field]), `${field} must be an integer`).toBe(true)
  }
}

/**
 * The report must not recompute money differently from `computeMetrics`: the
 * year total is both equal to the direct call and to the sum of its 12 months.
 */
function expectYearTotalsMatchMonths(
  report: RevenueReport,
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
): void {
  for (const year of report.years) {
    const direct = computeMetrics(views, payments, movements, settings, year.from, year.to)
    for (const metric of INVARIANT_METRICS) {
      const monthsSum = year.months.reduce((sum, month) => sum + month.metrics[metric], 0)
      expect(monthsSum, `sum of months ${metric} in ${year.year}`).toBe(direct[metric])
      expect(year.metrics[metric], `year ${year.year} ${metric}`).toBe(direct[metric])
    }

    const monthsPending = year.months.reduce((sum, month) => sum + month.pendingRevenue, 0)
    expect(monthsPending, `sum of months pendingRevenue in ${year.year}`).toBe(year.pendingRevenue)
  }
}

const richSales: Sale[] = [
  sale({ id: 's1', businessDate: '2024-02-10' }),
  sale({
    id: 's2',
    businessDate: '2024-02-20',
    canceledAt: '2024-02-21T09:00:00.000Z',
    // Data-entry mistake: no cash was received and no refund movement exists.
    // A refund (legacy, no cancelKind) keeps its payment in the cash story.
    cancelKind: 'mistake',
  }),
  sale({ id: 's3', businessDate: '2024-03-05' }),
  sale({ id: 's4', businessDate: '2024-11-30' }),
  sale({ id: 's5', businessDate: '2025-01-10' }),
  sale({ id: 's6', businessDate: '2026-05-01' }),
]

const richLines: SaleLine[] = [
  line('s1', { unitPriceDa: 38_000, costDa: 28_000 }),
  line('s2', { unitPriceDa: 20_000, costDa: 15_000 }),
  line('s3', { unitPriceDa: 50_000, costDa: null }),
  line('s4', {
    unitPriceDa: 65_000,
    costDa: 48_000,
    nameFr: 'Lit Capitonné',
    nameAr: 'سرير',
    emblem: 'capitonne',
    sizeLabel: '180×200',
  }),
  line('s5', { unitPriceDa: 30_000, costDa: 20_000 }),
  line('s6', { unitPriceDa: 40_000, costDa: 30_000 }),
]

const richPayments: Payment[] = [
  payment({ saleId: 's1', amountDa: 38_000, businessDate: '2024-02-10' }),
  payment({ saleId: 's2', amountDa: 20_000, businessDate: '2024-02-20' }),
  payment({ saleId: 's3', amountDa: 20_000, businessDate: '2024-03-05' }),
  payment({ saleId: 's4', amountDa: 30_000, businessDate: '2024-12-01' }),
  payment({ saleId: 's5', amountDa: 30_000, businessDate: '2025-01-10' }),
  payment({ saleId: 's6', amountDa: 40_000, businessDate: '2026-05-02' }),
]

const richMovements: Movement[] = [
  movement({ category: 'retrait', amountDa: 7_000, businessDate: '2023-07-01' }),
  movement({ category: 'masrouf', amountDa: 2_000, businessDate: '2024-02-11' }),
  movement({ category: 'fournisseur', amountDa: 30_000, businessDate: '2024-02-12' }),
  movement({
    category: 'remboursement',
    amountDa: 3_000,
    businessDate: '2024-03-06',
    saleId: 's1',
    marginDeltaDa: -3_000,
  }),
  movement({
    category: 'remboursement',
    amountDa: 1_500,
    businessDate: '2025-03-06',
    saleId: 's5',
    marginDeltaDa: -1_500,
  }),
  movement({ category: 'masrouf', amountDa: 2_500, businessDate: '2026-06-01' }),
]

const richViews = buildSaleViews(richSales, richLines, richPayments)

describe('revenue report helpers', () => {
  it('builds whole-year and month ranges that respect leap years', () => {
    expect(yearRange(2024)).toEqual({ from: '2024-01-01', to: '2024-12-31' })
    expect(monthRange(2024, 0)).toEqual({ from: '2024-01-01', to: '2024-01-31' })
    expect(monthRange(2024, 1)).toEqual({ from: '2024-02-01', to: '2024-02-29' })
    expect(monthRange(2025, 1)).toEqual({ from: '2025-02-01', to: '2025-02-28' })
    expect(monthRange(2024, 11)).toEqual({ from: '2024-12-01', to: '2024-12-31' })
  })

  it('keys and names months in both languages with Latin digits', () => {
    expect(monthKeyOf(2024, 0)).toBe('2024-01')
    expect(monthKeyOf(2024, 11)).toBe('2024-12')

    // Table rows sit under an "Année 2024" heading: name only, never the year.
    expect(monthName(2024, 0, 'fr')).toBe('janvier')
    expect(monthName(2024, 11, 'fr')).toBe('décembre')
    expect(monthName(2024, 0, 'ar')).toBe('جانفي')
    expect(monthName(2024, 11, 'ar')).toBe('ديسمبر')
    expect(monthName(2024, 11, 'fr')).not.toContain('2024')
    expect(monthName(2024, 11, 'ar')).not.toContain('2024')
    // Arabic-Indic digits would make the headings unreadable next to the KPI columns.
    expect(monthName(2024, 11, 'ar')).not.toMatch(/[\u0660-\u0669]/)
  })
})

describe('revenue report', () => {
  it('keeps year totals equal to computeMetrics and to the sum of twelve months', () => {
    const report = computeRevenueReport(richViews, richPayments, richMovements, settings)

    expect(report.currentYear).toBe(CURRENT_YEAR)
    expect(report.empty).toBe(false)
    expect(report.years.map((year) => year.year)).toEqual([2026, 2025, 2024, 2023])

    for (const year of report.years) {
      expect(year.from).toBe(yearRange(year.year).from)
      expect(year.to).toBe(yearRange(year.year).to)
      expect(year.months).toHaveLength(12)
      expect(year.months.map((month) => month.monthIndex)).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
      ])
      expect(year.months[0]?.key).toBe(`${year.year}-01`)
      expect(year.months[11]?.key).toBe(`${year.year}-12`)

      for (const month of year.months) {
        expect(month.from).toBe(monthRange(year.year, month.monthIndex).from)
        expect(month.to).toBe(monthRange(year.year, month.monthIndex).to)
      }
    }

    expectYearTotalsMatchMonths(report, richViews, richPayments, richMovements)
  })

  it('consolidates a year with computeMetrics money, boundaries included', () => {
    const report = computeRevenueReport(richViews, richPayments, richMovements, settings)
    const year = yearOf(report, 2024)

    expect(year.metrics.ca).toBe(153_000)
    expect(year.metrics.encaisse).toBe(88_000)
    expect(year.metrics.rasElMal).toBe(76_000)
    expect(year.metrics.faydaNette).toBe(22_000)
    expect(year.metrics.sorties).toBe(35_000)
    expect(year.metrics.nbVentes).toBe(3)
    expect(year.metrics.pendingCostCount).toBe(1)
    expect(year.metrics.pendingCostValue).toBe(50_000)
    expect(year.pendingRevenue).toBe(50_000)
    expect(year.metrics.resteEnAttente).toBe(65_000)

    // November's last-day sale and December's first-day payment stay in the year.
    expect(monthOf(year, 10).metrics.ca).toBe(65_000)
    expect(monthOf(year, 11).metrics.encaisse).toBe(30_000)
  })

  it('keeps a refunded sale payment and its refund movement in the year cash', () => {
    const refunded = sale({
      id: 'r1',
      businessDate: '2023-04-12',
      canceledAt: '2023-04-13T08:00:00.000Z',
      cancelKind: 'refund',
    })
    const report = reportFor(
      [refunded],
      [line('r1', { unitPriceDa: 20_000, costDa: 15_000 })],
      [payment({ saleId: 'r1', amountDa: 20_000, businessDate: '2023-04-12' })],
      [
        movement({
          category: 'remboursement',
          amountDa: 20_000,
          businessDate: '2023-04-13',
          saleId: 'r1',
        }),
      ],
    )

    // A refunded sale still makes its year appear, contributes no CA, and its
    // payment + refund both count as cash: this is M1 from the money audit.
    expect(report.years.map((entry) => entry.year)).toContain(2023)
    expect(report.empty).toBe(false)

    const year = yearOf(report, 2023)
    expect(year.metrics.ca).toBe(0)
    expect(year.metrics.encaisse).toBe(20_000)
    expect(year.metrics.sorties).toBe(20_000)
    expect(year.metrics.caisseAttendue).toBe(5_000)
    expect(year.metrics.nbVentes).toBe(0)
    expect(monthOf(year, 3).metrics.encaisse).toBe(20_000)
  })

  it('drops the year of a sale deleted by mistake', () => {
    const deleted = sale({
      id: 'm1',
      businessDate: '2023-04-12',
      canceledAt: '2023-04-13T08:00:00.000Z',
      cancelReason: 'Erreur de saisie',
      cancelKind: 'mistake',
    })
    const report = reportFor(
      [deleted],
      [line('m1', { unitPriceDa: 20_000, costDa: 15_000 })],
      [payment({ saleId: 'm1', amountDa: 20_000, businessDate: '2023-04-12' })],
    )

    // It never happened: neither the sale nor its payment may create the year.
    expect(report.years.map((entry) => entry.year)).not.toContain(2023)
    expect(report.years.map((entry) => entry.year)).toContain(CURRENT_YEAR)
  })

  it('counts an unknown line cost in ca and pending, never in Ras El Mal or Fayda', () => {
    const report = reportFor(
      [sale({ id: 's1', businessDate: '2024-06-15' })],
      [line('s1', { unitPriceDa: 50_000, costDa: null })],
      [],
    )

    const year = yearOf(report, 2024)
    expect(year.metrics.ca).toBe(50_000)
    expect(year.metrics.pendingCostCount).toBe(1)
    expect(year.metrics.pendingCostValue).toBe(50_000)
    expect(year.metrics.rasElMal).toBe(0)
    expect(year.metrics.faydaNette).toBe(0)
    expect(year.pendingRevenue).toBe(50_000)
    expect(monthOf(year, 5).metrics.ca).toBe(50_000)
    expect(monthOf(year, 5).pendingRevenue).toBe(50_000)
  })

  it('reconciles exactly from ca, pending revenue, Ras El Mal, reversals and charges', () => {
    const sales = [
      sale({ id: 'mixed', businessDate: '2024-04-10' }),
      sale({ id: 's2', businessDate: '2024-04-20' }),
    ]
    const lines = [
      line('mixed', { unitPriceDa: 38_000, costDa: 28_000 }),
      // One sale, two lines: the unknown line cost suspends the whole sale's Fayda.
      line('mixed', { id: 'mixed-unknown', unitPriceDa: 50_000, costDa: null }),
      line('s2', { unitPriceDa: 65_000, costDa: 48_000 }),
    ]
    const movements = [
      movement({
        category: 'remboursement',
        amountDa: 3_000,
        businessDate: '2024-04-11',
        saleId: 'mixed',
        marginDeltaDa: -3_000,
      }),
      movement({ category: 'masrouf', amountDa: 2_000, businessDate: '2024-04-12' }),
    ]
    const views = buildSaleViews(sales, lines, [])
    const report = computeRevenueReport(views, [], movements, settings)
    const year = yearOf(report, 2024)

    // The excluded amount is the whole mixed sale total, not just the uncosted line.
    expect(pendingRevenueIn(views, year.from, year.to)).toBe(88_000)
    expect(year.pendingRevenue).toBe(88_000)
    expect(year.metrics.pendingCostValue).toBe(50_000)
    expect(year.metrics.ca).toBe(153_000)
    expect(year.metrics.rasElMal).toBe(48_000)
    expect(year.metrics.faydaBrute).toBe(17_000)
    expect(year.metrics.marginReversals).toBe(-3_000)
    expect(year.metrics.charges).toBe(2_000)
    expect(year.metrics.faydaNette).toBe(12_000)

    const month = monthOf(year, 3)
    expect(month.pendingRevenue).toBe(88_000)
    expect(
      month.metrics.ca -
        month.pendingRevenue -
        month.metrics.rasElMal +
        month.metrics.marginReversals -
        month.metrics.charges,
    ).toBe(month.metrics.faydaNette)
    expect(
      year.metrics.ca -
        year.pendingRevenue -
        year.metrics.rasElMal +
        year.metrics.marginReversals -
        year.metrics.charges,
    ).toBe(year.metrics.faydaNette)
  })

  it('applies a refunded margin and an operating charge to the net Fayda', () => {
    const report = reportFor(
      [sale({ id: 's1', businessDate: '2024-01-10' })],
      [line('s1', { unitPriceDa: 38_000, costDa: 28_000 })],
      [],
      [
        movement({
          category: 'remboursement',
          amountDa: 3_000,
          businessDate: '2024-01-12',
          saleId: 's1',
          marginDeltaDa: -3_000,
        }),
        movement({ category: 'masrouf', amountDa: 2_000, businessDate: '2024-01-13' }),
      ],
    )

    const year = yearOf(report, 2024)
    // 10 000 Fayda - 3 000 refunded margin - 2 000 masrouf.
    expect(year.metrics.faydaNette).toBe(5_000)
    expect(year.metrics.charges).toBe(2_000)
    expect(year.metrics.sorties).toBe(5_000)
  })

  it('puts an advance in the year it was received, not the year of its sale', () => {
    const report = reportFor(
      [sale({ id: 's1', businessDate: '2025-02-01' })],
      [line('s1', { unitPriceDa: 30_000, costDa: 20_000 })],
      [payment({ saleId: 's1', amountDa: 10_000, businessDate: '2024-12-20', kind: 'avance' })],
    )

    const received = yearOf(report, 2024)
    expect(received.metrics.ca).toBe(0)
    expect(received.metrics.encaisse).toBe(10_000)

    const sold = yearOf(report, 2025)
    expect(sold.metrics.ca).toBe(30_000)
    expect(sold.metrics.encaisse).toBe(0)
  })

  it('keeps a year with only a cash-out movement visible', () => {
    const report = reportFor(
      [],
      [],
      [],
      [movement({ category: 'fournisseur', amountDa: 4_000, businessDate: '2022-05-03' })],
    )

    expect(report.empty).toBe(false)

    const year = yearOf(report, 2022)
    expect(year.metrics.ca).toBe(0)
    expect(year.metrics.sorties).toBe(4_000)
    expect(year.months).toHaveLength(12)
    expect(monthOf(year, 4).metrics.sorties).toBe(4_000)
  })

  it('ignores malformed or out-of-range business years instead of inventing them', () => {
    const rejected = reportFor(
      [sale({ id: 'short', businessDate: '20-05-01' })],
      [line('short')],
      [payment({ saleId: 'short', amountDa: 1_000, businessDate: '0000-01-01' })],
      [
        movement({ category: 'masrouf', amountDa: 500, businessDate: '1969-12-31' }),
        movement({ category: 'masrouf', amountDa: 600, businessDate: '3000-01-01' }),
      ],
    )
    expect(rejected.empty).toBe(false)
    expect(rejected.years.map((entry) => entry.year)).toEqual([CURRENT_YEAR])

    // Well-formed 4-digit years at the edges of the accepted window are kept.
    const accepted = reportFor(
      [
        sale({ id: 'min', businessDate: '1970-01-01' }),
        sale({ id: 'max', businessDate: '2999-12-31' }),
      ],
      [line('min'), line('max')],
      [],
    )
    expect(accepted.years.map((entry) => entry.year)).toEqual([2999, CURRENT_YEAR, 1970])
  })

  it('returns an empty report with the current year and twelve zeroed months', () => {
    const report = computeRevenueReport([], [], [], settings)

    expect(report.empty).toBe(true)
    expect(report.currentYear).toBe(CURRENT_YEAR)
    expect(report.years).toHaveLength(1)

    const year = yearOf(report, CURRENT_YEAR)
    expect(year.from).toBe(yearRange(CURRENT_YEAR).from)
    expect(year.to).toBe(yearRange(CURRENT_YEAR).to)
    expect(year.topModels).toEqual([])
    expect(year.topSizes).toEqual([])
    expect(year.months).toHaveLength(12)
    expect(year.pendingRevenue).toBe(0)

    for (const month of year.months) {
      expect(month.pendingRevenue).toBe(0)
      for (const metric of INVARIANT_METRICS) {
        expect(month.metrics[metric], `${month.key} ${metric}`).toBe(0)
      }
      expect(month.metrics.caisseAttendue).toBe(settings.floatDa)
    }
    for (const metric of INVARIANT_METRICS) {
      expect(year.metrics[metric], `year ${CURRENT_YEAR} ${metric}`).toBe(0)
    }
  })

  it('keeps every money field an integer, including the rounded average basket', () => {
    const report = computeRevenueReport(richViews, richPayments, richMovements, settings)

    for (const year of report.years) {
      expectIntegerMoney(year.metrics)
      expect(Number.isInteger(year.pendingRevenue), `${year.year} pendingRevenue`).toBe(true)
      for (const month of year.months) {
        expectIntegerMoney(month.metrics)
        expect(Number.isInteger(month.pendingRevenue), `${month.key} pendingRevenue`).toBe(true)
      }
      for (const top of [...year.topModels, ...year.topSizes]) {
        expect(Number.isInteger(top.revenueDa), `${top.key} revenueDa`).toBe(true)
        expect(Number.isInteger(top.marginDa), `${top.key} marginDa`).toBe(true)
      }
    }

    // 100 000 / 3 is not an integer: computeMetrics rounds the average basket.
    const rounding = reportFor(
      [
        sale({ id: 'r1', businessDate: '2024-01-01' }),
        sale({ id: 'r2', businessDate: '2024-01-02' }),
        sale({ id: 'r3', businessDate: '2024-01-03' }),
      ],
      [
        line('r1', { unitPriceDa: 40_000 }),
        line('r2', { unitPriceDa: 30_000 }),
        line('r3', { unitPriceDa: 30_000 }),
      ],
      [],
    )
    const year = yearOf(rounding, 2024)
    expect(year.metrics.panierMoyen).toBe(33_333)
    expect(Number.isInteger(year.metrics.panierMoyen)).toBe(true)
  })

  it('reuses the shared ranking formula for the yearly tops', () => {
    const report = computeRevenueReport(richViews, richPayments, richMovements, settings)
    const year = yearOf(report, 2024)

    expect(year.topModels).toEqual(computeTop(richViews, year.from, year.to, 'product'))
    expect(year.topSizes).toEqual(computeTop(richViews, year.from, year.to, 'size'))
    expect(year.topModels[0]?.key).toBe('Matelas Ortho')
    expect(year.topModels[0]?.qty).toBe(2)
    expect(year.topSizes[0]?.key).toBe('160×190')
  })
})
