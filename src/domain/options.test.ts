import { describe, expect, it } from 'vitest'

import { sizeText } from './money'
import {
  chipOptionLabel,
  clearedOptionFields,
  duplicateVariantKey,
  familyLabel,
  flattenSortOrder,
  groupByFamily,
  groupBySize,
  hasOptions,
  isOptionHex,
  isOptionTextValid,
  lineVariantLabel,
  needsFamilyRail,
  needsShadeRail,
  normalizeKey,
  normalizeOptionKey,
  optionFields,
  optionHexOf,
  optionLabelText,
  optionsOfObject,
  optionsOfRow,
  optionSnapshotOf,
  shadeLabel,
  sizeKey,
  variantKey,
  type OptionFields,
} from './options'
import type { Language, Variant } from './types'

let nextId = 0

function variant(patch: Partial<Variant> & { sizeLabel: string }): Variant {
  nextId += 1
  return {
    id: `variant-${String(nextId).padStart(4, '0')}`,
    productId: 'product-1',
    sellPriceDa: 10_000,
    costPriceDa: null,
    availability: 'stock',
    isDefault: false,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...patch,
  }
}

function shades(patch: OptionFields): OptionFields {
  return patch
}

describe('normalizeKey / sizeKey / variantKey (F2)', () => {
  it('normalises NFC, casing, surrounding and repeated spaces', () => {
    expect(normalizeKey('  Beige   Sable ')).toBe('beige sable')
    expect(normalizeKey('Beige sable')).toBe(normalizeKey('  BEIGE   SABLE  '))
    // NFC: a decomposed « e » + combining accent equals the precomposed one.
    expect(normalizeKey('Beige\u0301')).toBe(normalizeKey('Beig\u00e9'))
    expect(normalizeOptionKey('Beige Sable')).toBe('beige sable')
  })

  it('treats 160 x 190, 160X190 and 160×190 as the same size', () => {
    const expected = sizeKey('160×190')
    expect(sizeKey('160 x 190')).toBe(expected)
    expect(sizeKey('160X190')).toBe(expected)
    expect(sizeKey(' 160 × 190 ')).toBe(expected)
    // Different sizes stay different.
    expect(sizeKey('160×200')).not.toBe(expected)
  })

  it('keys a variant on its normalised (size, family, shade) triple', () => {
    const first = variant({
      sizeLabel: '160 x 190',
      optionFamily: 'Beige',
      optionLabel: 'Beige sable',
    })
    const second = variant({
      sizeLabel: '160X190',
      optionFamily: ' BEIGE ',
      optionLabel: 'beige   SABLE',
    })
    expect(variantKey(first)).toBe(variantKey(second))
    // The empty family/shade triple is a key too: two colourless variants of
    // the same size share it, they are not "always distinct".
    expect(variantKey(variant({ sizeLabel: '160×190' }))).toBe(
      variantKey(variant({ sizeLabel: '160 x 190' })),
    )
  })
})

describe('optionFields / hasOptions / optionSnapshotOf (tri-state D3, F1)', () => {
  it('returns {} for a record that never carried a colour (absent keys)', () => {
    expect(optionFields({})).toEqual({})
    expect(optionFields(null)).toEqual({})
    expect(optionFields(undefined)).toEqual({})
    expect(optionSnapshotOf({})).toEqual({})
    expect(hasOptions({})).toBe(false)
  })

  it('keeps « colour removed » explicit with the five null keys', () => {
    const removed = optionFields({ ...clearedOptionFields() })
    expect(Object.keys(removed).sort()).toEqual([
      'optionFamily',
      'optionFamilyAr',
      'optionHex',
      'optionLabel',
      'optionLabelAr',
    ])
    expect(removed.optionFamily).toBeNull()
    // Removed is not the same thing as "never coloured": no colour to show.
    expect(hasOptions(removed)).toBe(false)
    // A sale line snapshot never carries the five nulls: `{}` keeps the
    // historical payload exactly (SPEC §3.2).
    expect(optionSnapshotOf(removed)).toEqual({})
  })

  it('normalises a real colour to the five fields, trimming and dropping empties', () => {
    const fields = optionSnapshotOf(
      shades({
        optionFamily: '  Beige ',
        optionFamilyAr: '',
        optionLabel: ' Beige sable ',
        optionLabelAr: 'بيج رملي',
        optionHex: '#D8C3A5',
      }),
    )
    expect(fields).toEqual({
      optionFamily: 'Beige',
      optionFamilyAr: null,
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    })
  })

  it('ignores a shade without its family (F1 normalises to « no colour »)', () => {
    const orphan = { optionFamily: '   ', optionLabel: 'Sable' }
    expect(hasOptions(orphan)).toBe(false)
    expect(optionSnapshotOf(orphan)).toEqual({})
    // The record still has an opinion: an import merge must not fabricate a
    // colour out of the orphan label.
    expect(optionFields(orphan).optionLabel).toBeNull()
  })

  it('ignores an invalid pastille at write time (F3/R-MIN-4)', () => {
    const fields = optionSnapshotOf({
      optionFamily: 'Beige',
      optionLabel: 'Sable',
      optionHex: 'url(javascript:alert(1))',
    })
    expect(fields.optionHex).toBeNull()
    expect(isOptionHex('#d8c3a5')).toBe(true)
    expect(isOptionHex('#D8C3A5')).toBe(true)
    expect(isOptionHex('beige')).toBe(false)
    expect(isOptionHex('#fff')).toBe(false)
    expect(optionHexOf({ optionHex: '#1f3a5f' })).toBe('#1f3a5f')
    expect(optionHexOf({ optionHex: 'red' })).toBeNull()
  })

  it('validates editor lengths and requires a non-empty name (F4)', () => {
    expect(isOptionTextValid('Beige')).toBe(true)
    expect(isOptionTextValid('  ')).toBe(false)
    expect(isOptionTextValid('a'.repeat(24))).toBe(true)
    expect(isOptionTextValid('a'.repeat(25))).toBe(false)
  })
})

describe('shadeLabel (display contract)', () => {
  it('never repeats the family', () => {
    expect(shadeLabel({ optionFamily: 'Beige', optionLabel: 'Beige sable' }, 'fr')).toBe(
      'Beige sable',
    )
    expect(shadeLabel({ optionFamily: 'beige', optionLabel: 'BEIGE sable' }, 'fr')).toBe(
      'BEIGE sable',
    )
    // The family is shown once, even when the shade does not contain it.
    expect(shadeLabel({ optionFamily: 'Beige', optionLabel: 'Sable' }, 'fr')).toBe('Beige Sable')
  })

  it('falls back shade → family → empty', () => {
    expect(shadeLabel({ optionLabel: 'Sable' }, 'fr')).toBe('Sable')
    expect(shadeLabel({ optionFamily: 'Beige' }, 'fr')).toBe('Beige')
    expect(shadeLabel({ optionFamily: '  ', optionLabel: null }, 'fr')).toBe('')
    expect(shadeLabel({}, 'fr')).toBe('')
    expect(familyLabel({ optionFamily: 'Beige', optionFamilyAr: 'بيج' }, 'ar')).toBe('بيج')
  })

  it('shows the Arabic shade, falls back to French, never shows a hole', () => {
    const full = { optionFamily: 'Beige', optionFamilyAr: 'بيج', optionLabel: 'Sable' }
    const arabic = shadeLabel({ ...full, optionLabelAr: 'رملي' }, 'ar')
    expect(arabic).toBe('بيج رملي')
    // No Latin character when the Arabic names exist (§7.1).
    expect(arabic).toMatch(/\p{Script=Arabic}/u)
    expect(arabic).not.toMatch(/[A-Za-z]/)
    // Empty Arabic label falls back to French.
    expect(shadeLabel({ ...full, optionFamilyAr: null, optionLabelAr: '' }, 'ar')).toBe(
      'Beige Sable',
    )
    // French UI never shows the Arabic name.
    expect(
      shadeLabel({ optionFamily: 'Beige', optionLabel: 'Sable', optionLabelAr: 'رملي' }, 'fr'),
    ).toBe('Beige Sable')
  })

  it('exposes the same display label through its aliases', () => {
    const source = { optionFamily: 'Beige', optionLabel: 'Sable' }
    const lang: Language = 'fr'
    expect(optionLabelText(source, lang)).toBe('Beige Sable')
    expect(chipOptionLabel(source, lang)).toBe('Beige Sable')
  })
})

describe('lineVariantLabel', () => {
  it('composes « size · family shade »', () => {
    expect(
      lineVariantLabel({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Sable' }, 'fr'),
    ).toBe(`${sizeText('160×190')} · Beige Sable`)
  })

  it('keeps the historical tickets readable (size alone, shade alone, nothing)', () => {
    expect(lineVariantLabel({ sizeLabel: '160×190' }, 'fr')).toBe(sizeText('160×190'))
    expect(lineVariantLabel({ sizeLabel: '', optionLabel: 'Sable' }, 'fr')).toBe('Sable')
    expect(lineVariantLabel({ sizeLabel: '  ' }, 'fr')).toBe('')
  })

  it('puts the Arabic shade after the size without a French family leaking in', () => {
    const label = lineVariantLabel(
      {
        sizeLabel: '160×190',
        optionFamily: 'Beige',
        optionFamilyAr: 'بيج',
        optionLabel: 'Sable',
        optionLabelAr: 'رملي',
      },
      'ar',
    )
    expect(label).toBe(`${sizeText('160×190')} · بيج رملي`)
  })
})

describe('groupBySize / groupByFamily', () => {
  it('builds one group per size in (sortOrder, id) order, even with 8 shades', () => {
    const rows = [
      variant({ sizeLabel: '160 x 190', sortOrder: 0, optionLabel: 'Sable' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Nuit' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Ciel' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Clair' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Foncé' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Ivoire' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Taupe' }),
      variant({ sizeLabel: '160×190', sortOrder: 0, optionLabel: 'Gris' }),
      variant({ sizeLabel: '180×200', sortOrder: 5 }),
    ]
    const groups = groupBySize(rows)
    expect(groups).toHaveLength(2)
    expect(groups[0]?.sizeLabel).toBe('160 x 190')
    expect(groups[0]?.variants).toHaveLength(8)
    // Two writings of the same size never yield two displayed sizes.
    expect(new Set(groups.map((group) => group.sizeLabel))).toEqual(
      new Set(['160 x 190', '180×200']),
    )
    expect(groups[1]?.sizeLabel).toBe('180×200')
  })

  it('groups families contiguously in appearance order', () => {
    const rows = [
      variant({ sizeLabel: '160×190', sortOrder: 0, optionFamily: 'Beige', optionLabel: 'Sable' }),
      variant({ sizeLabel: '160×190', sortOrder: 1, optionFamily: 'Beige', optionLabel: 'Clair' }),
      variant({ sizeLabel: '160×190', sortOrder: 2, optionFamily: 'Bleu', optionLabel: 'Nuit' }),
      variant({ sizeLabel: '160×190', sortOrder: 3, optionFamily: 'Beige', optionLabel: 'Foncé' }),
    ]
    const groups = groupByFamily(rows)
    expect(groups.map((group) => group.familyKey)).toEqual(['beige', 'bleu'])
    expect(groups[0]?.variants.map((item) => item.optionLabel)).toEqual(['Sable', 'Clair', 'Foncé'])
    expect(groups[1]?.variants.map((item) => item.optionLabel)).toEqual(['Nuit'])
  })
})

describe('needsFamilyRail / needsShadeRail', () => {
  it('never shows colour UI for a size with one family and one shade', () => {
    const one = [variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Sable' })]
    expect(needsFamilyRail(one)).toBe(false)
    expect(needsShadeRail(one)).toBe(false)
    // A colourless size keeps its historical behaviour too.
    expect(needsFamilyRail([variant({ sizeLabel: '160×190' })])).toBe(false)
  })

  it('shows the shade rail for one family with many shades', () => {
    const rows = ['Sable', 'Clair', 'Foncé', 'Nuit'].map((optionLabel) =>
      variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel }),
    )
    expect(needsFamilyRail(rows)).toBe(false)
    expect(needsShadeRail(rows)).toBe(true)
  })

  it('shows both rails for several families', () => {
    const rows = [
      variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Sable' }),
      variant({ sizeLabel: '160×190', optionFamily: 'Bleu', optionLabel: 'Nuit' }),
    ]
    expect(needsFamilyRail(rows)).toBe(true)
    expect(needsShadeRail(rows)).toBe(true)
  })
})

describe('flattenSortOrder (SPEC §1.4)', () => {
  it('flattens sizes, then families, then shades and never loses a variant', () => {
    const rows = [
      variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Sable', sortOrder: 9 }),
      variant({ sizeLabel: '160×190', optionFamily: 'Bleu', optionLabel: 'Nuit', sortOrder: 9 }),
      variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Clair', sortOrder: 9 }),
      variant({ sizeLabel: '180×200', optionFamily: 'Beige', optionLabel: 'Sable', sortOrder: 9 }),
      variant({ sizeLabel: '160×190', sortOrder: 9 }),
    ]
    const flattened = flattenSortOrder(rows)
    expect(flattened.map((item) => item.optionLabel ?? '(sans)')).toEqual([
      'Sable',
      'Clair',
      'Nuit',
      '(sans)',
      'Sable',
    ])
    expect(flattened.map((item) => item.sortOrder)).toEqual([0, 1, 2, 3, 4])
    // Alle sizes are contiguous: 160 first, then 180.
    expect(flattened.map((item) => sizeKey(item.sizeLabel))).toEqual([
      '160×190',
      '160×190',
      '160×190',
      '160×190',
      '180×200',
    ])
  })
})

describe('duplicateVariantKey (F2 guard)', () => {
  it('detects the same shade written with another casing / spacing', () => {
    const rows = [
      variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Beige sable' }),
      variant({ sizeLabel: '160 x 190', optionFamily: ' BEIGE ', optionLabel: 'BEIGE   SABLE' }),
    ]
    expect(duplicateVariantKey(rows)).not.toBeNull()
  })

  it('detects two colourless variants of the same size, and allows distinct shades', () => {
    expect(
      duplicateVariantKey([variant({ sizeLabel: '160×190' }), variant({ sizeLabel: '160 x 190' })]),
    ).toBe('160 x 190')
    expect(
      duplicateVariantKey([
        variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Sable' }),
        variant({ sizeLabel: '160×190', optionFamily: 'Beige', optionLabel: 'Clair' }),
        variant({ sizeLabel: '180×200', optionFamily: 'Beige', optionLabel: 'Sable' }),
      ]),
    ).toBeNull()
  })
})

describe('optionsOfRow / optionsOfObject (tri-state readers)', () => {
  it('omits the keys when a 007 row has no colour columns', () => {
    expect(optionsOfRow({ id: 'v1', size_label: '160×190' })).toEqual({})
    expect(optionsOfObject({ id: 'v1', sizeLabel: '160×190' })).toEqual({})
  })

  it('reads the five snake_case columns of a migrated row', () => {
    expect(
      optionsOfRow({
        option_family: 'Beige',
        option_family_ar: 'بيج',
        option_label: 'Beige sable',
        option_label_ar: 'بيج رملي',
        option_hex: '#D8C3A5',
      }),
    ).toEqual({
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    })
    // A removed colour arrives as present keys at null: it is preserved.
    expect(
      optionsOfRow({
        option_family: null,
        option_family_ar: null,
        option_label: null,
        option_label_ar: null,
        option_hex: null,
      }),
    ).toEqual(clearedOptionFields())
  })

  it('reads the camelCase payload of linked_catalogue()', () => {
    expect(
      optionsOfObject({
        id: 'v1',
        optionFamily: 'Bleu',
        optionLabel: 'Bleu nuit',
        optionHex: '#1F3A5F',
      }),
    ).toEqual({
      optionFamily: 'Bleu',
      optionFamilyAr: null,
      optionLabel: 'Bleu nuit',
      optionLabelAr: null,
      optionHex: '#1F3A5F',
    })
  })
})
