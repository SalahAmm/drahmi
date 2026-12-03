import { describe, expect, it } from 'vitest'

import catalogue from './catalogue.json'
import { SEED_PRODUCTS } from './seed'

describe('catalogue My Life Mattress', () => {
  it('contains exactly 12 models × 5 sizes', () => {
    expect(catalogue.models).toHaveLength(12)
    expect(catalogue.sizes).toHaveLength(5)
    expect(SEED_PRODUCTS).toHaveLength(12)
    expect(SEED_PRODUCTS.flatMap((product) => product.variants)).toHaveLength(60)
  })

  it('keeps the exact selling-price matrix', () => {
    const vitality = SEED_PRODUCTS.find((product) => product.nameFr === 'Vitality')
    expect(vitality?.variants.map((variant) => variant.sellPriceDa)).toEqual([
      14_800, 25_500, 32_000, 42_000, 48_000,
    ])
    const assala = SEED_PRODUCTS.find((product) => product.nameFr === 'El Assala')
    expect(assala?.variants.at(-1)?.sellPriceDa).toBe(158_000)
    for (const product of SEED_PRODUCTS) {
      for (const variant of product.variants) {
        expect(variant.sellPriceDa).toBeGreaterThan(0)
        expect(variant.costPriceDa).toBeNull()
      }
    }
  })

  it('has one default 160×190 per model', () => {
    for (const product of SEED_PRODUCTS) {
      const defaults = product.variants.filter((variant) => variant.isDefault)
      expect(defaults).toHaveLength(1)
      expect(defaults[0]?.sizeLabel).toBe('160×190')
    }
  })
})
