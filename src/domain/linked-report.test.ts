import { describe, expect, it } from 'vitest'

import { buildLinkedReport, LINKED_REPORT_DAILY_LIMIT_DAYS } from './linked-report'
import { linkedTotals } from './linked-stats'
import { buildSaleViews } from './metrics'
import type { Payment, Sale, SaleLine, SaleView } from './types'

const FETCHED_AT = '2026-02-01T08:30:00.000Z'
const NOW = new Date('2026-02-01T09:00:00.000Z')

function sale(id: string, businessDate = '2026-01-15', canceledAt: string | null = null): Sale {
  return {
    id,
    createdAt: `${businessDate}T10:00:00.000Z`,
    businessDate,
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    canceledAt,
    cancelReason: null,
    updatedAt: `${businessDate}T10:00:00.000Z`,
    ...(canceledAt === null ? {} : { cancelKind: 'mistake' as const }),
  }
}

function line(
  saleId: string,
  nameFr: string,
  sizeLabel: string,
  unitPriceDa: number,
  qty = 1,
): SaleLine {
  return {
    id: `${saleId}-${nameFr}-${sizeLabel}`,
    saleId,
    productId: null,
    variantId: null,
    nameFr,
    nameAr: nameFr,
    emblem: 'matelas',
    sizeLabel,
    unitPriceDa,
    discountDa: 0,
    costDa: null,
    qty,
  }
}

function payment(saleId: string, amountDa: number, businessDate = '2026-01-15'): Payment {
  return {
    id: `${saleId}-p`,
    saleId,
    amountDa,
    paidAt: `${businessDate}T10:00:00.000Z`,
    businessDate,
    kind: 'avance',
    note: null,
  }
}

function reportFor(
  views: SaleView[],
  window: { from: string; to: string } = { from: '2026-01-01', to: '2026-01-31' },
) {
  return buildLinkedReport({
    views,
    label: 'Boutique 2',
    shopName: 'Magasin 2',
    from: window.from,
    to: window.to,
    fetchedAt: FETCHED_AT,
    truncated: false,
    now: NOW,
  })
}

describe('buildLinkedReport', () => {
  it('delegates the totals to linked-stats and keeps whole dinars', () => {
    const views = buildSaleViews(
      [sale('a'), sale('b')],
      [line('a', 'Ortho', '160×190', 38_000), line('b', 'Vitality', '90×190', 14_800)],
      [payment('a', 20_000), payment('b', 14_800)],
    )

    const report = reportFor(views)

    // The screen and the PDF must print the same figures: the model never
    // recomputes a money formula, it carries the domain's result.
    expect(report.totals).toEqual(linkedTotals(views))
    expect(report.totals).toEqual({
      ca: 52_800,
      collected: 34_800,
      remaining: 18_000,
      tickets: 2,
      basketDa: 26_400,
    })
    expect(Number.isInteger(report.totals.basketDa)).toBe(true)
    expect(Number.isInteger(report.totals.ca)).toBe(true)

    expect(report.label).toBe('Boutique 2')
    expect(report.shopName).toBe('Magasin 2')
    expect(report.from).toBe('2026-01-01')
    expect(report.to).toBe('2026-01-31')
    expect(report.generatedAt).toBe(NOW.toISOString())
    expect(report.dataAt).toBe(FETCHED_AT)
    expect(report.truncated).toBe(false)
  })

  it('counts the canceled tickets and keeps them out of every aggregate', () => {
    const views = buildSaleViews(
      [sale('a', '2026-01-10'), sale('b', '2026-01-11', '2026-01-11T12:00:00.000Z')],
      [line('a', 'Ortho', '160×190', 38_000), line('b', 'Sommeil', '140×190', 45_000)],
      [payment('a', 20_000, '2026-01-10'), payment('b', 45_000, '2026-01-11')],
    )

    const report = reportFor(views)

    // The trace is reported, and the public note can say how many it hides…
    expect(report.canceledTickets).toBe(1)
    // …but no total, ranking or series may see the 45 000 canceled ticket.
    expect(report.totals).toEqual({
      ca: 38_000,
      collected: 20_000,
      remaining: 18_000,
      tickets: 1,
      basketDa: 38_000,
    })
    expect(report.topProducts.map((entry) => entry.nameFr)).toEqual(['Ortho'])
    expect(report.topSizes.map((entry) => entry.key)).toEqual(['160×190'])
    expect(report.days.find((day) => day.date === '2026-01-11')?.ca).toBe(0)
    expect(report.months[0]).toMatchObject({ month: '2026-01', ca: 38_000, tickets: 1 })
  })

  it('prints the twelve months of the year `to` belongs to, gaps at zero', () => {
    const views = buildSaleViews(
      [sale('a', '2026-03-14')],
      [line('a', 'Ortho', '160×190', 20_000)],
      [],
    )

    const report = reportFor(views, { from: '2026-01-01', to: '2026-12-31' })

    expect(report.months).toHaveLength(12)
    expect(report.months.map((month) => month.month)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ])
    expect(report.months[2]).toEqual({
      month: '2026-03',
      ca: 20_000,
      collected: 0,
      tickets: 1,
    })
    expect(report.months[0]).toEqual({ month: '2026-01', ca: 0, collected: 0, tickets: 0 })
    // A yearly window is printed month by month: no daily table.
    expect(report.days).toEqual([])
  })

  it('follows `to` across New Year while the totals stay on the exported window', () => {
    const views = buildSaleViews(
      [sale('old', '2025-12-31'), sale('new', '2026-01-05')],
      [line('old', 'Ortho', '160×190', 30_000), line('new', 'Vitality', '90×190', 20_000)],
      [],
    )

    const report = reportFor(views, { from: '2025-12-20', to: '2026-01-10' })

    // The window still totals both tickets…
    expect(report.totals.ca).toBe(50_000)
    expect(report.totals.tickets).toBe(2)
    // …but the monthly table is the year of `to`, not a mixed two-year window.
    expect(report.months).toHaveLength(12)
    expect(report.months[0]?.month).toBe('2026-01')
    expect(report.months[11]?.month).toBe('2026-12')
    expect(report.months[0]).toMatchObject({ ca: 20_000, tickets: 1 })
    expect(report.months.reduce((sum, month) => sum + month.ca, 0)).toBe(20_000)

    // A short window keeps its daily series, the December sale included.
    expect(report.days).toHaveLength(22)
    expect(report.days[0]?.date).toBe('2025-12-20')
    expect(report.days[11]).toEqual({ date: '2025-12-31', ca: 30_000 })
    expect(report.days[16]).toEqual({ date: '2026-01-05', ca: 20_000 })
    expect(report.days[report.days.length - 1]?.date).toBe('2026-01-10')
  })

  it('returns an empty but printable model for a window without sales', () => {
    const report = reportFor([], { from: '2026-01-01', to: '2026-01-03' })

    expect(report.totals).toEqual({
      ca: 0,
      collected: 0,
      remaining: 0,
      tickets: 0,
      basketDa: 0,
    })
    expect(report.canceledTickets).toBe(0)
    expect(report.topProducts).toEqual([])
    expect(report.topSizes).toEqual([])
    expect(report.months).toHaveLength(12)
    // A short empty window still prints its zeroed days.
    expect(report.days).toEqual([
      { date: '2026-01-01', ca: 0 },
      { date: '2026-01-02', ca: 0 },
      { date: '2026-01-03', ca: 0 },
    ])
  })

  it('keeps the daily series for short windows only', () => {
    const views = buildSaleViews([], [], [])

    // 2026: January 31 days + February 28 + 3 = 62 days, the daily limit.
    const lastDaily = reportFor(views, { from: '2026-01-01', to: '2026-03-03' })
    expect(LINKED_REPORT_DAILY_LIMIT_DAYS).toBe(62)
    expect(lastDaily.days).toHaveLength(LINKED_REPORT_DAILY_LIMIT_DAYS)

    // One day more and the PDF switches to the monthly table.
    const monthlyOnly = reportFor(views, { from: '2026-01-01', to: '2026-03-04' })
    expect(monthlyOnly.days).toEqual([])
    expect(monthlyOnly.months).toHaveLength(12)
  })

  it('carries no purchase price, Fayda, charge or cashier field', () => {
    const views = buildSaleViews(
      [sale('a')],
      [line('a', 'Ortho', '160×190', 38_000)],
      [payment('a', 20_000)],
    )

    const report = reportFor(views)

    expect(Object.keys(report)).toEqual([
      'label',
      'shopName',
      'from',
      'to',
      'generatedAt',
      'dataAt',
      'totals',
      'canceledTickets',
      'months',
      'days',
      'topProducts',
      'topSizes',
      'truncated',
    ])
    // A linked-shop balance has no cost, margin, charge or drawer: the sheet
    // must not even have the data to print one.
    expect(JSON.stringify(report)).not.toMatch(/fayda|cost|charge|caisse|drawer/i)
  })
})
