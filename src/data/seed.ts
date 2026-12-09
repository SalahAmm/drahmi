import { DEFAULT_CATEGORIES } from '@/domain/categories'
import type { Availability, Emblem, Family, Settings, Variant } from '@/domain/types'

import catalogue from './catalogue.json'

interface SeedVariant {
  sizeLabel: string
  sellPriceDa: number
  costPriceDa: number | null
  availability: Availability
  isDefault?: boolean
}

export interface SeedProduct {
  nameFr: string
  nameAr: string
  family: Family
  emblem: Emblem
  pinned?: boolean
  variants: SeedVariant[]
}

/** A bundled model with the stable ids it must always be written under. */
export interface SeedEntry {
  product: SeedProduct
  productId: string
  variantIds: string[]
  /** Position in the bundled catalogue, used as the product sort order. */
  sortOrder: number
}

/**
 * Canonical source: src/data/catalogue.json — the My Life Mattress mattresses
 * followed by the bed price list. Increment `version` there whenever the
 * bundled catalogue gains models: `mergeCatalogue()` uses it to deliver the new
 * products to devices that were seeded with an older catalogue.
 */
export const CATALOGUE_VERSION: number = catalogue.version

/**
 * Stable id for a bundled catalogue row. The slot scheme is shared with
 * `scripts/generate-seed-sql.mjs` and `supabase/seed.sql`: products start at
 * 101, variants at 201, in catalogue order. Every device therefore targets the
 * same rows, so catalogue pushes are idempotent instead of duplicated.
 */
export function catalogueUuid(slot: number): string {
  return `00000000-0000-4000-8000-${String(slot).padStart(12, '0')}`
}

const PRODUCT_SLOT_BASE = 101
const VARIANT_SLOT_BASE = 201

function toSeedProduct(model: (typeof catalogue.models)[number]): SeedProduct {
  const availability = (model.availability ?? 'stock') as Availability
  return {
    nameFr: model.fr,
    nameAr: model.ar,
    family: model.family as Family,
    emblem: model.emblem as Emblem,
    pinned: false,
    // A null price means the size is not offered for that model: no variant is
    // created, never a zero-priced one. Costs are intentionally null: only the
    // shop owner knows his purchase prices.
    variants: catalogue.sizes.flatMap((sizeLabel, index) => {
      const sellPriceDa = model.prices[index]
      if (sellPriceDa == null) return []
      return [
        {
          sizeLabel,
          sellPriceDa,
          costPriceDa: null,
          availability,
          isDefault: index === catalogue.defaultSizeIndex,
        },
      ]
    }),
  }
}

export const SEED_ENTRIES: SeedEntry[] = (() => {
  let variantSlot = VARIANT_SLOT_BASE
  return catalogue.models.map((model, index) => {
    const product = toSeedProduct(model)
    return {
      product,
      productId: catalogueUuid(PRODUCT_SLOT_BASE + index),
      variantIds: product.variants.map(() => catalogueUuid(variantSlot++)),
      sortOrder: index,
    }
  })
})()

export const SEED_PRODUCTS: SeedProduct[] = SEED_ENTRIES.map((entry) => entry.product)

export const DEFAULT_SETTINGS: Settings = {
  shopName: 'Literie & Lits',
  language: 'fr',
  theme: 'system',
  currency: 'da',
  dayStartHour: 0,
  floatDa: 0,
  onboarded: false,
  createdAt: new Date().toISOString(),
  version: 1,
  categories: [...DEFAULT_CATEGORIES],
}

export function seedVariants(): Omit<Variant, 'id' | 'productId'>[] {
  return SEED_PRODUCTS.flatMap((product) =>
    product.variants.map((variant, index) => ({
      sizeLabel: variant.sizeLabel,
      sellPriceDa: variant.sellPriceDa,
      costPriceDa: variant.costPriceDa,
      availability: variant.availability,
      isDefault: variant.isDefault ?? false,
      sortOrder: index,
      updatedAt: new Date().toISOString(),
    })),
  )
}
