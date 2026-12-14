import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildSaleViews,
  canVoidSale,
  computeChartBuckets,
  computeMetrics,
  computeSoldItems,
  computeTop,
  expectedDrawer,
  mistakeVoidedSaleIds,
  voidSaleBlock,
} from './metrics'
import type { Movement, Payment, Sale, SaleLine, Settings } from './types'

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

function line(
  saleId: string,
  unitPriceDa: number,
  costDa: number | null,
  id = `${saleId}-line`,
): SaleLine {
  return {
    id,
    saleId,
    productId: 'p1',
    variantId: 'v1',
    nameFr: 'Matelas Ortho',
    nameAr: 'Ù…Ø±ØªØ¨Ø©',
    emblem: 'ortho',
    sizeLabel: '160×190',
    unitPriceDa,
    discountDa: 0,
    costDa,
    qty: 1,
  }
}

function payment(
  saleId: string,
  amountDa: number,
  businessDate: string,
  id = `${saleId}-${amountDa}`,
): Payment {
  return {
    id,
    saleId,
    amountDa,
    paidAt: `${businessDate}T10:00:00.000Z`,
    businessDate,
    kind: 'total',
    note: null,
  }
}

const TODAY = '2026-12-03'
const YESTERDAY = '2026-12-02'

// `computeChartBuckets` derives "today" from the wall clock, so the fixtures
// above only mean anything with the clock pinned to their day.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-03T12:00:00.000Z') })
})

afterEach(() => {
  vi.useRealTimers()
})

const sales: Sale[] = [
  sale({ id: 's1', businessDate: TODAY }),
  sale({ id: 's2', businessDate: YESTERDAY, orderState: 'ordered' }),
  sale({ id: 's3', businessDate: TODAY }),
  sale({
    id: 's4',
    businessDate: TODAY,
    canceledAt: '2026-12-03T11:00:00.000Z',
    // A data-entry mistake: no cash was ever received. A *refund* (no
    // cancelKind, legacy) keeps its payment and its refund movement, which
    // cancel each other in the drawer.
    cancelKind: 'mistake',
  }),
]

const lines: SaleLine[] = [
  line('s1', 38_000, 28_000),
  line('s2', 65_000, 48_000),
  line('s3', 50_000, null, 's3-line'),
  line('s4', 20_000, 15_000, 's4-line'),
]

const payments: Payment[] = [
  payment('s1', 38_000, TODAY, 'p1'),
  payment('s2', 20_000, YESTERDAY, 'p2'),
  payment('s2', 10_000, TODAY, 'p3'),
  payment('s4', 20_000, TODAY, 'p4'),
]

const movements: Movement[] = [
  {
    id: 'm1',
    category: 'masrouf',
    amountDa: 2_000,
    createdAt: `${TODAY}T12:00:00.000Z`,
    businessDate: TODAY,
    note: null,
    saleId: null,
    marginDeltaDa: null,
  },
  {
    id: 'm2',
    category: 'fournisseur',
    amountDa: 30_000,
    createdAt: `${TODAY}T12:00:00.000Z`,
    businessDate: TODAY,
    note: null,
    saleId: null,
    marginDeltaDa: null,
  },
  {
    id: 'm3',
    category: 'retrait',
    amountDa: 5_000,
    createdAt: `${TODAY}T12:00:00.000Z`,
    businessDate: TODAY,
    note: null,
    saleId: null,
    marginDeltaDa: null,
  },
]

describe('sale views', () => {
  it('derives totals, reste and margin from snapshots', () => {
    const views = buildSaleViews(sales, lines, payments)
    const view = views.find((item) => item.sale.id === 's2')

    expect(view?.totalDa).toBe(65_000)
    expect(view?.paidDa).toBe(30_000)
    expect(view?.resteDa).toBe(35_000)
    expect(view?.marginDa).toBe(17_000)
    expect(view?.costPending).toBe(false)

    const pending = views.find((item) => item.sale.id === 's3')
    expect(pending?.costPending).toBe(true)
    expect(pending?.marginDa).toBe(0)
  })
})

describe('period metrics', () => {
  it('computes Fayda, Ras El Mal, caisse and receivable without double counting', () => {
    const views = buildSaleViews(sales, lines, payments)
    const metrics = computeMetrics(views, payments, movements, settings, TODAY, TODAY)

    expect(metrics.ca).toBe(88_000) // s1 + s3, canceled s4 excluded
    expect(metrics.rasElMal).toBe(28_000) // unknown cost excluded
    expect(metrics.faydaBrute).toBe(10_000) // s1 margin only; pending s3 excluded
    expect(metrics.marginReversals).toBe(0)
    expect(metrics.pendingCostCount).toBe(1)
    expect(metrics.pendingCostValue).toBe(50_000)
    expect(metrics.encaisse).toBe(48_000) // canceled sale's payment is excluded
    expect(metrics.sorties).toBe(37_000)
    expect(metrics.caisseAttendue).toBe(16_000) // float 5k + 48k - 37k
    expect(metrics.charges).toBe(2_000) // masrouf only; supplier & withdrawal are not charges
    expect(metrics.faydaNette).toBe(8_000) // 10k margin - 2k charges
    expect(metrics.nbVentes).toBe(2)
    expect(metrics.panierMoyen).toBe(44_000)
    expect(metrics.resteEnAttente).toBe(50_000)
  })

  it('applies refunded margin as a negative adjustment', () => {
    const views = buildSaleViews(sales, lines, payments)
    const refund: Movement = {
      id: 'm4',
      category: 'remboursement',
      amountDa: 10_000,
      createdAt: `${TODAY}T13:00:00.000Z`,
      businessDate: TODAY,
      note: null,
      saleId: 's1',
      marginDeltaDa: -3_000,
    }
    const metrics = computeMetrics(views, payments, [...movements, refund], settings, TODAY, TODAY)
    expect(metrics.faydaBrute).toBe(10_000)
    expect(metrics.marginReversals).toBe(-3_000)
    expect(metrics.faydaNette).toBe(5_000)
  })

  it('keeps a refunded sale payment and its refund movement in the cash KPIs', () => {
    const refundedSale = sale({
      id: 'refunded-day',
      businessDate: TODAY,
      canceledAt: `${TODAY}T11:00:00.000Z`,
      cancelKind: 'refund',
    })
    const refundedLine = line('refunded-day', 38_000, 28_000, 'refunded-day-line')
    const refundedPayment = payment('refunded-day', 38_000, TODAY, 'refunded-day-p')
    const refundMovement: Movement = {
      id: 'refunded-day-m',
      category: 'remboursement',
      amountDa: 38_000,
      createdAt: `${TODAY}T12:00:00.000Z`,
      businessDate: TODAY,
      note: null,
      saleId: 'refunded-day',
      marginDeltaDa: -10_000,
    }
    const views = buildSaleViews([refundedSale], [refundedLine], [refundedPayment])
    const metrics = computeMetrics(
      views,
      [refundedPayment],
      [refundMovement],
      settings,
      TODAY,
      TODAY,
    )

    // The payment was really received and the refund really paid out: both
    // stay in the cash story and cancel in the drawer. A mistake void is the
    // only case where the payment is not cash (see the fixture above).
    expect(metrics.encaisse).toBe(38_000)
    expect(metrics.sorties).toBe(38_000)
    expect(metrics.caisseAttendue).toBe(5_000)
  })

  it('ranks top products by revenue share', () => {
    const views = buildSaleViews(sales, lines, payments)
    const top = computeTop(views, TODAY, TODAY, 'product')
    expect(top.length).toBeGreaterThan(0)
    expect(top[0]?.revenueDa).toBeGreaterThan(0)
    expect(top[0]?.emblem).toBeTruthy()
    expect(top.reduce((sum, entry) => sum + entry.sharePct, 0)).toBeCloseTo(100, 0)
  })

  it('keeps the drawer expectation consistent with openings', () => {
    const views = buildSaleViews(sales, lines, payments)
    const expected = expectedDrawer(views, payments, movements, settings, TODAY)
    // Same rule as `computeMetrics`: the mistake-voided s4 payment is not cash,
    // the refunded/legacy ones are. The old 36 000 expectation counted s4 and
    // contradicted `metrics.caisseAttendue` (M1 from the money audit).
    expect(expected).toBe(16_000)
  })
  it('builds readable chart buckets for every period', () => {
    const views = buildSaleViews(sales, lines, payments)

    const today = computeChartBuckets(views, payments, movements, 'today', settings)
    expect(today).toHaveLength(4)
    expect(today.reduce((sum, bucket) => sum + bucket.encaisse, 0)).toBe(48_000)

    const week = computeChartBuckets(views, payments, movements, '7d', settings)
    expect(week).toHaveLength(7)

    const month = computeChartBuckets(views, payments, movements, 'month', settings)
    expect(month.length).toBeGreaterThanOrEqual(1)
    expect(month[0]?.kind).toBe('week')

    const all = computeChartBuckets(views, payments, movements, 'all', settings)
    expect(all).toHaveLength(1)
    expect(all[0]?.kind).toBe('month')
    expect(all[0]?.encaisse).toBe(68_000)
  })

  it('lists every sold line, including lines whose cost is still unknown', () => {
    const views = buildSaleViews(sales, lines, payments)
    const items = computeSoldItems(views, TODAY, TODAY)

    expect(items).toHaveLength(2)
    expect(items.some((item) => item.marginDa === null)).toBe(true)
    expect(items.reduce((sum, item) => sum + item.priceDa, 0)).toBe(88_000)
    expect(items[0]?.categoryId).toBe('matelas')
  })

  it('classifies a sold line by its category snapshot, never by its emblem', () => {
    const customSale = sale({ id: 'custom-sale', businessDate: TODAY })
    const customLine: SaleLine = {
      ...line('custom-sale', 12_000, 8_000, 'custom-line'),
      nameFr: 'Table de chevet',
      nameAr: 'طاولة سرير',
      emblem: 'ortho',
      categoryId: 'autre',
    }
    const views = buildSaleViews([customSale], [customLine], [])
    const items = computeSoldItems(views, TODAY, TODAY, new Map([['p1', 'matelas']]))

    expect(items).toHaveLength(1)
    expect(items[0]?.categoryId).toBe('autre')
  })

  it('falls back to the product category, then to the emblem, on legacy lines', () => {
    const legacySale = sale({ id: 'legacy-sale', businessDate: TODAY })
    const legacyLine = line('legacy-sale', 20_000, 15_000, 'legacy-line')
    const views = buildSaleViews([legacySale], [legacyLine], [])

    expect(computeSoldItems(views, TODAY, TODAY, new Map([['p1', 'lits']]))[0]?.categoryId).toBe(
      'lits',
    )
    expect(computeSoldItems(views, TODAY, TODAY)[0]?.categoryId).toBe('matelas')
  })

  // GAP V4 connu (rapporté au Lead, production non corrigée dans le périmètre
  // QA) : `SoldItemEntry` (domain/metrics.ts:483) ne porte pas les cinq
  // instantanés de couleur. L'archive « Ventes par produit » des Bilans affiche
  // donc la taille seule (`InsightsScreen.tsx:573`), alors que le Journal et les
  // tickets affichent « taille · couleur nuance » (UX-SPEC §6.1 « un seul
  // libellé, partout »). `it.fails` garde la suite verte tant que le défaut est
  // ouvert et deviendra rouge le jour où le type portera les cinq champs.
  it('carries the colour snapshots of a shaded sold line', () => {
    const shadedSale = sale({ id: 'shaded-sale', businessDate: TODAY })
    const shadedLine: SaleLine = {
      ...line('shaded-sale', 38_000, 28_000, 'shaded-line'),
      variantId: 'variant-beige',
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    }
    const views = buildSaleViews([shadedSale], [shadedLine], [])

    const [item] = computeSoldItems(views, TODAY, TODAY)
    expect(item).toMatchObject({
      optionFamily: 'Beige',
      optionLabel: 'Beige sable',
    })
  })
})

describe('mistake deletion', () => {
  const mistaken = sale({
    id: 'm1',
    businessDate: TODAY,
    canceledAt: `${TODAY}T11:00:00.000Z`,
    cancelReason: 'Erreur de saisie',
    cancelKind: 'mistake',
  })
  const refunded = sale({
    id: 'r1',
    businessDate: TODAY,
    canceledAt: `${TODAY}T11:00:00.000Z`,
    cancelReason: 'Défaut',
  })
  const mistakenLine = line('m1', 40_000, 30_000, 'm1-line')
  const refundedLine = line('r1', 30_000, 20_000, 'r1-line')
  const mistakenPayment = payment('m1', 40_000, TODAY, 'mp1')
  const refundedPayment = payment('r1', 30_000, TODAY, 'rp1')
  const refundMovement: Movement = {
    id: 'rm1',
    category: 'remboursement',
    amountDa: 30_000,
    createdAt: `${TODAY}T12:00:00.000Z`,
    businessDate: TODAY,
    note: 'Défaut',
    saleId: 'r1',
    marginDeltaDa: null,
  }

  function counterpartViews() {
    return buildSaleViews(
      [mistaken, refunded],
      [mistakenLine, refundedLine],
      [mistakenPayment, refundedPayment],
    )
  }

  it('flags only the mistaken sale, never a refund or a legacy cancellation', () => {
    expect(mistakeVoidedSaleIds(counterpartViews())).toEqual(new Set(['m1']))
    const legacy = buildSaleViews(
      [sale({ id: 'l1', businessDate: TODAY, canceledAt: `${TODAY}T11:00:00.000Z` })],
      [line('l1', 20_000, 15_000, 'l1-line')],
      [payment('l1', 20_000, TODAY, 'lp1')],
    )
    expect(mistakeVoidedSaleIds(legacy)).toEqual(new Set())
  })

  it('keeps a mistaken payment out of the drawer and nets a refund exactly', () => {
    const views = counterpartViews()
    const drawer = expectedDrawer(
      views,
      [mistakenPayment, refundedPayment],
      [refundMovement],
      settings,
      TODAY,
    )
    // float only: the mistaken payment is not cash, and the refund cancels its own payment.
    expect(drawer).toBe(5_000)
  })

  it('drops a mistaken sale from totals, archive, chart and rankings but keeps the row', () => {
    const views = counterpartViews()
    const metrics = computeMetrics(views, [], [], settings, TODAY, TODAY)
    expect(metrics.ca).toBe(0)
    expect(metrics.encaisse).toBe(0)
    expect(metrics.nbVentes).toBe(0)
    expect(computeSoldItems(views, TODAY, TODAY)).toHaveLength(0)
    expect(computeChartBuckets(views, [], [], '7d', settings).every((b) => b.ca === 0)).toBe(true)
    expect(computeTop(views, TODAY, TODAY, 'product')).toHaveLength(0)
    expect(views.find((view) => view.sale.id === 'm1')?.canceled).toBe(true)
  })

  it('allows deleting a normal sale, refuses a loss and any line under cost', () => {
    const normal = buildSaleViews(
      [sale({ id: 'n1', businessDate: TODAY })],
      [line('n1', 38_000, 28_000, 'n1-line')],
      [],
    )[0]
    expect(normal && voidSaleBlock(normal)).toBeNull()
    expect(normal && canVoidSale(normal)).toBe(true)

    const unknownCost = buildSaleViews(
      [sale({ id: 'u1', businessDate: TODAY })],
      [line('u1', 38_000, null, 'u1-line')],
      [],
    )[0]
    expect(unknownCost && canVoidSale(unknownCost)).toBe(true)

    const loss = buildSaleViews(
      [sale({ id: 'x1', businessDate: TODAY })],
      [line('x1', 26_000, 28_000, 'x1-line')],
      [],
    )[0]
    expect(loss && voidSaleBlock(loss)).toBe('loss')
    expect(loss && canVoidSale(loss)).toBe(false)

    const oneLineLoss = buildSaleViews(
      [sale({ id: 'x2', businessDate: TODAY })],
      [line('x2', 60_000, 50_000, 'x2-a'), line('x2', 20_000, 25_000, 'x2-b')],
      [],
    )[0]
    // The sale is profitable overall, but one line is sold under its cost.
    expect(oneLineLoss && voidSaleBlock(oneLineLoss)).toBe('line')
    expect(oneLineLoss && canVoidSale(oneLineLoss)).toBe(false)

    const alreadyCanceled = buildSaleViews(
      [sale({ id: 'x3', businessDate: TODAY, canceledAt: `${TODAY}T11:00:00.000Z` })],
      [line('x3', 38_000, 28_000, 'x3-line')],
      [],
    )[0]
    expect(alreadyCanceled && voidSaleBlock(alreadyCanceled)).toBe('canceled')
    expect(alreadyCanceled && canVoidSale(alreadyCanceled)).toBe(false)
  })
})
