import { describe, expect, it } from 'vitest'

import { buildSaleViews } from './metrics'
import {
  linkedDailySeries,
  linkedMonthlySeries,
  linkedRange,
  linkedSoldLines,
  linkedTopProducts,
  linkedTopSizes,
  linkedTotals,
} from './linked-stats'
import type { Payment, Sale, SaleLine } from './types'

const ISO = '2026-02-01T10:00:00.000Z'

function sale(id: string, businessDate = '2026-02-01', canceledAt: string | null = null): Sale {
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
    updatedAt: ISO,
  }
}

function line(saleId: string, nameFr: string, sizeLabel: string, unitPriceDa: number): SaleLine {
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
    qty: 1,
  }
}

function payment(saleId: string, amountDa: number): Payment {
  return {
    id: `${saleId}-p`,
    saleId,
    amountDa,
    paidAt: ISO,
    businessDate: '2026-02-01',
    kind: 'avance',
    note: null,
  }
}

describe('linkedTotals', () => {
  it('sums live tickets, collected cash and what remains', () => {
    const views = buildSaleViews(
      [sale('a'), sale('b')],
      [line('a', 'Ortho', '160×190', 38_000), line('b', 'Vitality', '90×190', 14_800)],
      [payment('a', 20_000), payment('b', 14_800)],
    )

    expect(linkedTotals(views)).toEqual({
      ca: 52_800,
      collected: 34_800,
      remaining: 18_000,
      tickets: 2,
      basketDa: 26_400,
    })
  })

  it('ignores a deleted (mistake) ticket and never divides by zero', () => {
    const views = buildSaleViews(
      [sale('a', '2026-02-01', ISO)],
      [line('a', 'Ortho', '160×190', 38_000)],
      [],
    )
    expect(linkedTotals(views).tickets).toBe(0)
    expect(linkedTotals(views).ca).toBe(0)
    expect(linkedTotals([]).basketDa).toBe(0)
  })

  it('keeps integer dinars', () => {
    const views = buildSaleViews(
      [sale('a'), sale('b'), sale('c')],
      [
        line('a', 'Ortho', '160×190', 10_000),
        line('b', 'Ortho', '160×190', 10_000),
        line('c', 'Ortho', '160×190', 11),
      ],
      [],
    )
    const totals = linkedTotals(views)
    expect(Number.isInteger(totals.basketDa)).toBe(true)
    expect(totals.basketDa).toBe(Math.round(20_011 / 3))
  })
})

describe('linkedDailySeries', () => {
  it('fills every day of the window', () => {
    const views = buildSaleViews(
      [sale('a', '2026-02-01'), sale('b', '2026-02-03')],
      [line('a', 'Ortho', '160×190', 10_000), line('b', 'Ortho', '160×190', 20_000)],
      [],
    )
    expect(linkedDailySeries(views, '2026-02-01', '2026-02-03')).toEqual([
      { date: '2026-02-01', ca: 10_000 },
      { date: '2026-02-02', ca: 0 },
      { date: '2026-02-03', ca: 20_000 },
    ])
  })
})

describe('linkedTopProducts / linkedTopSizes', () => {
  it('ranks by sold amount then quantity', () => {
    const views = buildSaleViews(
      [sale('a'), sale('b')],
      [
        line('a', 'Ortho', '160×190', 30_000),
        line('b', 'Ortho', '160×190', 30_000),
        line('a', 'Vitality', '90×190', 14_800),
      ],
      [],
    )

    expect(
      linkedTopProducts(views).map((entry) => [entry.nameFr, entry.qty, entry.revenueDa]),
    ).toEqual([
      ['Ortho', 2, 60_000],
      ['Vitality', 1, 14_800],
    ])
    expect(linkedTopSizes(views)[0]?.key).toBe('160×190')
  })

  it('skips deleted tickets', () => {
    const views = buildSaleViews(
      [sale('a', '2026-02-01', ISO)],
      [line('a', 'Ortho', '160×190', 30_000)],
      [],
    )
    expect(linkedTopProducts(views)).toEqual([])
  })
})

describe('linkedRange', () => {
  it('starts the yearly window on January 1st', () => {
    const range = linkedRange('year', 0)
    expect(range.from).toMatch(/^\d{4}-01-01$/)
    expect(range.from.slice(0, 4)).toBe(range.to.slice(0, 4))
    expect(range.from <= range.to).toBe(true)
  })

  it('keeps the short windows unchanged', () => {
    const today = linkedRange('today', 0)
    expect(today.from).toBe(today.to)
    const week = linkedRange('7d', 0)
    expect(week.to).toBe(today.to)
  })
})

describe('linkedMonthlySeries', () => {
  it('returns one row per month of the window, gaps at zero', () => {
    const views = buildSaleViews(
      [sale('a', '2026-01-15'), sale('b', '2026-03-02')],
      [line('a', 'Ortho', '160×190', 10_000), line('b', 'Ortho', '160×190', 20_000)],
      [payment('a', 10_000)],
    )
    expect(linkedMonthlySeries(views, '2026-01-01', '2026-03-31')).toEqual([
      { month: '2026-01', ca: 10_000, collected: 10_000, tickets: 1 },
      { month: '2026-02', ca: 0, collected: 0, tickets: 0 },
      { month: '2026-03', ca: 20_000, collected: 0, tickets: 1 },
    ])
  })

  it('fills a whole year with twelve rows', () => {
    const rows = linkedMonthlySeries([], '2026-01-01', '2026-12-31')
    expect(rows).toHaveLength(12)
    expect(rows[0]?.month).toBe('2026-01')
    expect(rows[11]?.month).toBe('2026-12')
  })
})

describe('linkedSoldLines', () => {
  it('lists every sold line, newest ticket first, with its selling total', () => {
    const views = buildSaleViews(
      [sale('a', '2026-02-01'), sale('b', '2026-02-02')],
      [line('a', 'Ortho', '160×190', 30_000), line('b', 'Vitality', '90×190', 14_800)],
      [],
    )
    expect(linkedSoldLines(views).map((row) => [row.nameFr, row.date, row.totalDa])).toEqual([
      ['Vitality', '2026-02-02', 14_800],
      ['Ortho', '2026-02-01', 30_000],
    ])
  })

  it('skips a ticket deleted by mistake', () => {
    const views = buildSaleViews(
      [sale('a', '2026-02-01', ISO)],
      [line('a', 'Ortho', '160×190', 30_000)],
      [],
    )
    expect(linkedSoldLines(views)).toEqual([])
  })

  // GAP V4 connu (rapporté au Lead, production non corrigée dans le périmètre
  // QA) : `LinkedSoldLine` ne porte pas les cinq instantanés de couleur, donc la
  // vue « Produits vendus » de Boutique 2 retombe sur la taille au lieu de
  // « taille · couleur nuance » (UX-SPEC §6.4, SPEC §7 #17). Ce test exprime le
  // contrat attendu et reste vert tant que le défaut est ouvert : le jour où le
  // type portera les cinq champs, `it.fails` deviendra rouge et signalera qu'il
  // faut retirer le marqueur.
  it('carries the five colour snapshots of a shaded ticket', () => {
    const views = buildSaleViews(
      [sale('a')],
      [
        {
          ...line('a', 'Niva', '160×190', 87_000),
          variantId: 'variant-beige',
          optionFamily: 'Beige',
          optionFamilyAr: 'بيج',
          optionLabel: 'Beige sable',
          optionLabelAr: 'بيج رملي',
          optionHex: '#D8C3A5',
        },
      ],
      [],
    )

    const [row] = linkedSoldLines(views)
    expect(row).toMatchObject({
      optionFamily: 'Beige',
      optionLabel: 'Beige sable',
    })
  })
})
