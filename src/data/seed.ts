import type { Emblem, Family, Settings, Variant } from '@/domain/types'

interface SeedVariant {
  sizeLabel: string
  sellPriceDa: number
  costPriceDa: number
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

export const SEED_PRODUCTS: SeedProduct[] = [
  {
    nameFr: 'Matelas Ortho Confort',
    nameAr: 'مرتبة طبية مريحة',
    family: 'matelas',
    emblem: 'ortho',
    pinned: true,
    variants: [
      { sizeLabel: '90×190', sellPriceDa: 28_000, costPriceDa: 20_000, availability: 'stock' },
      { sizeLabel: '140×190', sellPriceDa: 34_000, costPriceDa: 25_000, availability: 'stock' },
      {
        sizeLabel: '160×190',
        sellPriceDa: 38_000,
        costPriceDa: 28_000,
        availability: 'stock',
        isDefault: true,
      },
      { sizeLabel: '180×200', sellPriceDa: 46_000, costPriceDa: 34_000, availability: 'stock' },
    ],
  },
  {
    nameFr: 'Matelas Ressorts Ferme',
    nameAr: 'مرتبة سوستات صلبة',
    family: 'matelas',
    emblem: 'springs',
    variants: [
      { sizeLabel: '140×190', sellPriceDa: 30_000, costPriceDa: 22_000, availability: 'stock' },
      {
        sizeLabel: '160×190',
        sellPriceDa: 36_000,
        costPriceDa: 27_000,
        availability: 'stock',
        isDefault: true,
      },
      { sizeLabel: '180×200', sellPriceDa: 45_000, costPriceDa: 34_000, availability: 'stock' },
    ],
  },
  {
    nameFr: 'Matelas Enfant Doux',
    nameAr: 'مرتبة أطفال ناعمة',
    family: 'matelas',
    emblem: 'kids',
    variants: [
      {
        sizeLabel: '90×190',
        sellPriceDa: 19_000,
        costPriceDa: 14_000,
        availability: 'stock',
        isDefault: true,
      },
      { sizeLabel: '120×190', sellPriceDa: 24_000, costPriceDa: 18_000, availability: 'stock' },
    ],
  },
  {
    nameFr: 'Lit Capitonné',
    nameAr: 'سرير كابيتوني',
    family: 'lits',
    emblem: 'capitonne',
    pinned: true,
    variants: [
      {
        sizeLabel: '140×190',
        sellPriceDa: 55_000,
        costPriceDa: 41_000,
        availability: 'commande',
      },
      {
        sizeLabel: '160×190',
        sellPriceDa: 65_000,
        costPriceDa: 48_000,
        availability: 'commande',
        isDefault: true,
      },
      {
        sizeLabel: '180×200',
        sellPriceDa: 78_000,
        costPriceDa: 58_000,
        availability: 'commande',
      },
    ],
  },
  {
    nameFr: 'Lit Coffre',
    nameAr: 'سرير بصندوق',
    family: 'lits',
    emblem: 'coffre',
    variants: [
      {
        sizeLabel: '140×190',
        sellPriceDa: 62_000,
        costPriceDa: 47_000,
        availability: 'commande',
      },
      {
        sizeLabel: '160×190',
        sellPriceDa: 72_000,
        costPriceDa: 55_000,
        availability: 'commande',
        isDefault: true,
      },
    ],
  },
  {
    nameFr: 'Sommier & Tête de lit',
    nameAr: 'سوميي ورأس سرير',
    family: 'lits',
    emblem: 'sommier',
    variants: [
      { sizeLabel: '140×190', sellPriceDa: 15_000, costPriceDa: 11_000, availability: 'stock' },
      {
        sizeLabel: '160×190',
        sellPriceDa: 18_000,
        costPriceDa: 13_500,
        availability: 'stock',
        isDefault: true,
      },
    ],
  },
  {
    nameFr: 'Oreillers & Couettes',
    nameAr: 'وسائد وأغطية',
    family: 'autre',
    emblem: 'pillow',
    variants: [
      {
        sizeLabel: 'Oreiller',
        sellPriceDa: 3_500,
        costPriceDa: 2_200,
        availability: 'stock',
        isDefault: true,
      },
      { sizeLabel: 'Couette', sellPriceDa: 7_500, costPriceDa: 4_800, availability: 'stock' },
    ],
  },
]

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
