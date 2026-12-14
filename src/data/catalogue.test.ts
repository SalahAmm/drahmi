import { describe, expect, it } from 'vitest'

import catalogue from './catalogue.json'
import { CATALOGUE_VERSION, SEED_PRODUCTS } from './seed'

describe('bundled catalogue', () => {
  it('contains 12 mattresses and 18 beds', () => {
    expect(catalogue.models).toHaveLength(30)
    expect(catalogue.sizes).toHaveLength(5)
    expect(SEED_PRODUCTS).toHaveLength(30)
    expect(SEED_PRODUCTS.filter((product) => product.family === 'matelas')).toHaveLength(12)
    expect(SEED_PRODUCTS.filter((product) => product.family === 'lits')).toHaveLength(18)
    expect(SEED_PRODUCTS.flatMap((product) => product.variants)).toHaveLength(114)
    expect(CATALOGUE_VERSION).toBe(5)
  })

  it('keeps the exact mattress selling-price matrix', () => {
    const vitality = SEED_PRODUCTS.find((product) => product.nameFr === 'Vitality')
    expect(vitality?.variants.map((variant) => variant.sellPriceDa)).toEqual([
      14_800, 25_500, 32_000, 42_000, 48_000,
    ])
    const assala = SEED_PRODUCTS.find((product) => product.nameFr === 'El Assala')
    expect(assala?.variants.at(-1)?.sellPriceDa).toBe(158_000)
  })

  it('keeps the exact bed selling-price matrix', () => {
    const sizesAndPrices = (name: string) =>
      SEED_PRODUCTS.find((product) => product.nameFr === name)?.variants.map((variant) => [
        variant.sizeLabel,
        variant.sellPriceDa,
      ])

    expect(sizesAndPrices('Niva')).toEqual([
      ['160×190', 87_000],
      ['180×200', 97_000],
    ])
    expect(sizesAndPrices('HK')).toEqual([
      ['90×190', 54_000],
      ['120×190', 64_000],
      ['160×190', 102_000],
      ['180×200', 108_000],
    ])
    expect(sizesAndPrices('PRADA')).toEqual([
      ['160×190', 118_000],
      ['180×200', 135_000],
    ])
  })

  it('uses the current mattress and bed marks from the icon library', () => {
    for (const product of SEED_PRODUCTS.filter((item) => item.family === 'matelas')) {
      expect(product.emblem).toBe('matelas')
    }
    for (const product of SEED_PRODUCTS.filter((item) => item.family === 'lits')) {
      expect(product.emblem).toBe('lit')
    }
  })

  it('never offers a bed in 140×190 and marks beds as made to order', () => {
    for (const product of SEED_PRODUCTS.filter((item) => item.family === 'lits')) {
      expect(product.emblem).toBe('lit')
      expect(product.variants.map((variant) => variant.sizeLabel)).not.toContain('140×190')
      expect(product.variants.every((variant) => variant.availability === 'commande')).toBe(true)
    }
  })

  it('ships only positive integer prices and no invented cost', () => {
    for (const product of SEED_PRODUCTS) {
      expect(product.variants.length).toBeGreaterThan(0)
      for (const variant of product.variants) {
        expect(Number.isInteger(variant.sellPriceDa)).toBe(true)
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

  it('ships no colour at all: the operator types his own shades (V4)', () => {
    // BRIEF §2: the delivered catalogue stays colourless so a fresh install
    // looks exactly like the previous release until the owner creates a colour.
    expect(JSON.stringify(catalogue)).not.toMatch(/optionFamily|optionLabel|optionHex/)
    for (const product of SEED_PRODUCTS) {
      for (const variant of product.variants) {
        expect('optionFamily' in variant).toBe(false)
        expect('optionLabel' in variant).toBe(false)
      }
    }
  })
})
