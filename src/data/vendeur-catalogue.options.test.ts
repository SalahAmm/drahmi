import { describe, expect, it } from 'vitest'

import { parseCataloguePayload } from './vendeur-catalogue'

function payload(variant: Record<string, unknown>): Record<string, unknown> {
  return {
    shopName: 'Literie & Lits',
    dayStartHour: 0,
    categories: [],
    products: [
      {
        id: 'p1',
        nameFr: 'Niva',
        nameAr: 'نيفا',
        family: 'lits',
        emblem: 'lit',
        pinned: false,
        sortOrder: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    variants: [
      {
        id: 'v1',
        productId: 'p1',
        sizeLabel: '160×190',
        sellPriceDa: 87_000,
        availability: 'stock',
        isDefault: true,
        sortOrder: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...variant,
      },
    ],
  }
}

describe('parseCataloguePayload — colours (migration 008)', () => {
  it('reads the five camelCase keys of linked_catalogue()', () => {
    // R-MAJ-7: the JSON keys of the SQL function are camelCase; if the SQL ever
    // wrote snake_case, the seller would silently receive empty shades.
    const parsed = parseCataloguePayload(
      payload({
        optionFamily: 'Beige',
        optionFamilyAr: 'بيج',
        optionLabel: 'Beige sable',
        optionLabelAr: 'بيج رملي',
        optionHex: '#D8C3A5',
      }),
    )
    expect(parsed?.variants[0]).toMatchObject({
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    })
  })

  it('does not read snake_case columns: the wire contract is camelCase', () => {
    const parsed = parseCataloguePayload(
      payload({
        option_family: 'Beige',
        option_label: 'Beige sable',
      }),
    )
    expect(parsed?.variants[0] && 'optionFamily' in parsed.variants[0]).toBe(false)
  })

  it('creates no key when the owner still runs v3 (payload without colours)', () => {
    const parsed = parseCataloguePayload(payload({}))
    const variant = parsed?.variants[0]
    expect(variant).toBeDefined()
    expect(variant && 'optionFamily' in variant).toBe(false)
    expect(variant && 'optionLabel' in variant).toBe(false)
  })

  it('keeps an explicit « colour removed » (keys present at null)', () => {
    const parsed = parseCataloguePayload(
      payload({
        optionFamily: null,
        optionFamilyAr: null,
        optionLabel: null,
        optionLabelAr: null,
        optionHex: null,
      }),
    )
    expect(parsed?.variants[0] && 'optionFamily' in parsed.variants[0]).toBe(true)
    expect(parsed?.variants[0]?.optionFamily).toBeNull()
  })

  it('never carries a purchase price, even with colours (ADR 0010)', () => {
    const parsed = parseCataloguePayload(
      payload({
        optionFamily: 'Beige',
        optionLabel: 'Beige sable',
        costPriceDa: 12_000,
        cost_price_da: 12_000,
      }),
    )
    expect(parsed?.variants[0]?.costPriceDa).toBeNull()
    expect(JSON.stringify(parsed)).not.toContain('12000')
  })
})
