import type { Emblem, Family, Settings, Variant } from '@/domain/types'

import catalogue from './catalogue.json'

interface SeedVariant {
  sizeLabel: string
  sellPriceDa: number
  costPriceDa: number | null
  availability: 'stock' | 'commande'
  isDefault?: boolean
}

interface SeedProduct {
  nameFr: string
  nameAr: string
  family: Family
  emblem: Emblem
  pinned?: boolean
  variants: SeedVariant[]
}

// Canonical source: src/data/catalogue.json (My Life Mattress price list).
// Costs are intentionally null: only the shop owner knows his purchase prices.
export const SEED_PRODUCTS: SeedProduct[] = catalogue.models.map((model) => ({
  nameFr: model.fr,
  nameAr: model.ar,
  family: 'matelas' as const,
  emblem: model.emblem as Emblem,
  pinned: false,
  variants: catalogue.sizes.map((sizeLabel, index) => ({
    sizeLabel,
    sellPriceDa: model.prices[index] ?? 0,
    costPriceDa: null,
    availability: 'stock' as const,
    isDefault: index === catalogue.defaultSizeIndex,
  })),
}))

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
