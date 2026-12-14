import { describe, expect, it } from 'vitest'

import { groupBySize } from '@/domain/options'
import type { Variant } from '@/domain/types'

import {
  hasPickerChoices,
  resolveVariantForFamily,
  resolveVariantForSize,
  resolvedVariantForSize,
  sizeGroupFor,
} from './option-picker'

/**
 * The sale sheet and the Journal exchange share one size → couleur → nuance
 * picker. Its *layout* is a component; the contract of **which variant a tap
 * resolves to** is pure and lives in `option-picker.ts` (UX-SPEC §3.6). These
 * tests freeze that contract: a tap always resolves exactly one variant, a size
 * change keeps the shade when it exists, then the colour, then the first
 * variant — never a dead end and never a silent swap.
 */

interface VariantInput {
  id: string
  sizeLabel: string
  family?: string
  label?: string
  familyAr?: string
  labelAr?: string
  sortOrder?: number
  availability?: Variant['availability']
}

function variant(input: VariantInput): Variant {
  const base: Variant = {
    id: input.id,
    productId: 'product-niva',
    sizeLabel: input.sizeLabel,
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability: input.availability ?? 'stock',
    isDefault: false,
    sortOrder: input.sortOrder ?? 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  // Tri-state: a colourless variant must not carry the keys at all.
  if (input.family == null) return base
  return {
    ...base,
    optionFamily: input.family,
    optionFamilyAr: input.familyAr ?? null,
    optionLabel: input.label ?? null,
    optionLabelAr: input.labelAr ?? null,
    optionHex: null,
  }
}

// 160×190 — Beige Sable (default), Beige Lin, Bleu Nuit.
const SABLE = variant({ id: 'v-160-sable', sizeLabel: '160×190', family: 'Beige', label: 'Sable' })
const LIN = variant({ id: 'v-160-lin', sizeLabel: '160×190', family: 'Beige', label: 'Lin' })
const NUIT = variant({ id: 'v-160-nuit', sizeLabel: '160×190', family: 'Bleu', label: 'Nuit' })
// 180×200 — Beige Lin exists, Beige Sable does not.
const LIN_180 = variant({ id: 'v-180-lin', sizeLabel: '180×200', family: 'Beige', label: 'Lin' })
const NUIT_180 = variant({ id: 'v-180-nuit', sizeLabel: '180×200', family: 'Bleu', label: 'Nuit' })
// 90×90 — no Beige at all: the fallback has to reach Bleu Nuit.
const NUIT_90 = variant({ id: 'v-90-nuit', sizeLabel: '90×90', family: 'Bleu', label: 'Nuit' })

const THREE_SIZES = [SABLE, LIN, NUIT, LIN_180, NUIT_180, NUIT_90]

describe('size group lookup', () => {
  it('matches a size through the same normaliser as the display grouping', () => {
    const groups = groupBySize([
      variant({ id: 'a', sizeLabel: '160 x 190', family: 'Beige', label: 'Sable', sortOrder: 0 }),
      variant({ id: 'b', sizeLabel: '160×190', family: 'Beige', label: 'Lin', sortOrder: 1 }),
      variant({ id: 'c', sizeLabel: '180X200', family: 'Beige', label: 'Sable', sortOrder: 2 }),
    ])

    // One group per normalised size, not per spelling.
    expect(groups).toHaveLength(2)
    expect(groups.map((group) => group.sizeLabel)).toEqual(['160 x 190', '180X200'])
    expect(sizeGroupFor(groups, '160×190')).toBe(groups[0])
    expect(sizeGroupFor(groups, '180 x 200')).toBe(groups[1])
    expect(sizeGroupFor(groups, '200×200')).toBeNull()
  })
})

describe('resolveVariantForSize (UX-SPEC §3.6 B)', () => {
  it('keeps the exact shade when the target size has it', () => {
    expect(resolveVariantForSize(THREE_SIZES, LIN, '180×200')).toBe(LIN_180)
  })

  it('falls back to the same colour’s first shade when the shade is gone', () => {
    // Beige Sable does not exist at 180×200: the colour's first shade (Lin) wins.
    expect(resolveVariantForSize(THREE_SIZES, SABLE, '180×200')).toBe(LIN_180)
  })

  it('falls back to the size’s first variant when the colour is gone', () => {
    // No Beige at 90×90 at all.
    expect(resolveVariantForSize(THREE_SIZES, LIN, '90×90')).toBe(NUIT_90)
  })

  it('resolves the target size’s first variant for a colourless current variant', () => {
    const legacy = variant({ id: 'legacy', sizeLabel: '160×190' })
    expect(resolveVariantForSize([legacy, LIN_180], legacy, '180×200')).toBe(LIN_180)
  })

  it('returns null instead of inventing a variant', () => {
    expect(resolveVariantForSize(THREE_SIZES, SABLE, '200×200')).toBeNull()
    expect(resolveVariantForSize([], SABLE, '160×190')).toBeNull()
    // A size group that holds no variant cannot resolve either.
    expect(resolvedVariantForSize([], SABLE, '160×190')).toBeNull()
  })

  it('normalises the current shade and family before matching', () => {
    const current: Variant = { ...SABLE, optionFamily: '  bEiGe ', optionLabel: ' sAbLe ' }
    const target: Variant = {
      ...SABLE,
      id: 'v-180-sable',
      sizeLabel: '180×200',
      optionLabel: 'Sable',
    }
    expect(resolveVariantForSize([current, target], current, '180 x 200')).toBe(target)
  })
})

describe('resolveVariantForFamily (UX-SPEC §3.6 C)', () => {
  it('selects the colour’s first shade at the active size', () => {
    expect(resolveVariantForFamily(THREE_SIZES, '160×190', 'Bleu')).toBe(NUIT)
    expect(resolveVariantForFamily(THREE_SIZES, '180×200', 'Beige')).toBe(LIN_180)
  })

  it('normalises the family name', () => {
    expect(resolveVariantForFamily(THREE_SIZES, '160×190', '  bLeU ')).toBe(NUIT)
  })

  it('returns null for a colour or a size that holds no variant', () => {
    expect(resolveVariantForFamily(THREE_SIZES, '160×190', 'Rouge')).toBeNull()
    expect(resolveVariantForFamily(THREE_SIZES, '200×200', 'Beige')).toBeNull()
  })
})

describe('hasPickerChoices', () => {
  it('hides the picker when there is nothing to choose', () => {
    const oneSizeOneShade = variant({
      id: 'simple',
      sizeLabel: '160×190',
      family: 'Gris',
      label: 'Perle',
    })
    const legacySingleSize = variant({ id: 'legacy', sizeLabel: '160×190' })

    expect(hasPickerChoices([], null)).toBe(false)
    expect(hasPickerChoices([legacySingleSize], legacySingleSize.id)).toBe(false)
    expect(hasPickerChoices([oneSizeOneShade], oneSizeOneShade.id)).toBe(false)
  })

  it('shows the shade grid for one colour with several shades', () => {
    expect(hasPickerChoices([SABLE, LIN], SABLE.id)).toBe(true)
  })

  it('shows the colour rows for several colours, even with one shade each', () => {
    expect(hasPickerChoices([SABLE, NUIT], SABLE.id)).toBe(true)
  })

  it('shows the size rail as soon as there are several sizes', () => {
    expect(hasPickerChoices([SABLE, LIN_180], SABLE.id)).toBe(true)
  })

  it('does not depend on the selected value being known', () => {
    // A stale variantId (catalogue sync) must not hide a picker that exists.
    expect(hasPickerChoices([SABLE, LIN], 'missing')).toBe(true)
    expect(hasPickerChoices([SABLE, LIN], null)).toBe(true)
  })
})
