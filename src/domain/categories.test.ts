import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CATEGORIES,
  MAX_CATEGORIES,
  canDeleteCategory,
  categoryName,
  categoryOfEmblem,
  categoryProductCount,
  isDefaultCategory,
  resolveCategories,
  resolveProductCategory,
  validateCategoryDraft,
} from './categories'
import type { Category, Emblem } from './types'

function categoriesWith(extra: Category[]): Category[] {
  return [...DEFAULT_CATEGORIES, ...extra]
}

describe('resolveCategories', () => {
  it('returns the three defaults when settings or the field is missing', () => {
    expect(resolveCategories(null).map((c) => c.id)).toEqual(['matelas', 'lits', 'autre'])
    expect(resolveCategories({}).map((c) => c.id)).toEqual(['matelas', 'lits', 'autre'])
    expect(resolveCategories({ categories: [] }).map((c) => c.id)).toEqual([
      'matelas',
      'lits',
      'autre',
    ])
  })

  it('keeps a renamed default category and its stable id', () => {
    const resolved = resolveCategories({
      categories: [{ id: 'matelas', nameFr: 'Literie', nameAr: 'أسرّة', sortOrder: 0 }],
    })
    expect(resolved[0]).toMatchObject({ id: 'matelas', nameFr: 'Literie', nameAr: 'أسرّة' })
    expect(resolved.map((c) => c.id)).toEqual(['matelas', 'lits', 'autre'])
  })

  it('appends missing defaults and drops duplicate ids', () => {
    const resolved = resolveCategories({
      categories: [
        { id: 'chevet', nameFr: 'Chevets', nameAr: 'طاولات', sortOrder: 0 },
        { id: 'chevet', nameFr: 'Doublon', nameAr: 'مكرر', sortOrder: 1 },
      ],
    })
    expect(resolved.map((c) => c.id)).toEqual(['matelas', 'lits', 'autre', 'chevet'])
    expect(resolved[3]?.nameFr).toBe('Chevets')
  })

  it('ignores malformed entries and falls back Arabic → French', () => {
    const resolved = resolveCategories({
      // Deliberately corrupted values (old/broken backup).
      categories: [
        null,
        { id: '', nameFr: 'Vide', nameAr: '' },
        { id: 'armoire', nameFr: 'Armoires', nameAr: '', sortOrder: 3 },
        { id: 'sans-nom', nameFr: '', nameAr: '' },
      ] as unknown as Category[],
    })
    expect(resolved.map((c) => c.id)).toEqual(['matelas', 'lits', 'autre', 'armoire'])
    expect(resolved[3]).toMatchObject({ nameFr: 'Armoires', nameAr: 'Armoires' })
  })

  it('caps the list and always keeps the defaults', () => {
    const custom: Category[] = Array.from({ length: MAX_CATEGORIES + 4 }, (_, index) => ({
      id: `custom-${index}`,
      nameFr: `Catégorie ${index}`,
      nameAr: `فئة ${index}`,
      sortOrder: index,
    }))
    const resolved = resolveCategories({ categories: custom })
    expect(resolved).toHaveLength(MAX_CATEGORIES)
    expect(resolved.slice(0, 3).map((c) => c.id)).toEqual(['matelas', 'lits', 'autre'])
  })
})

describe('validateCategoryDraft', () => {
  const base = categoriesWith([])

  it('requires a French name and trims it', () => {
    expect(validateCategoryDraft(base, { nameFr: '   ', nameAr: '' })).toEqual({
      ok: false,
      reason: 'name_required',
    })
    const result = validateCategoryDraft(base, { nameFr: '  Tables  ', nameAr: '' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.category).toMatchObject({ nameFr: 'Tables', nameAr: 'Tables' })
  })

  it('refuses a name longer than 48 characters', () => {
    expect(validateCategoryDraft(base, { nameFr: 'x'.repeat(49), nameAr: '' })).toEqual({
      ok: false,
      reason: 'name_too_long',
    })
  })

  it('refuses a duplicate in either language, but allows renaming to itself', () => {
    expect(validateCategoryDraft(base, { nameFr: 'matelas', nameAr: '' })).toEqual({
      ok: false,
      reason: 'duplicate',
    })
    expect(validateCategoryDraft(base, { nameFr: 'Neuf', nameAr: 'مراتب' })).toEqual({
      ok: false,
      reason: 'duplicate',
    })
    const result = validateCategoryDraft(base, { nameFr: 'Matelas', nameAr: 'مراتب' }, 'matelas')
    expect(result.ok).toBe(true)
  })

  it('refuses a new category once the cap is reached', () => {
    const full = Array.from({ length: MAX_CATEGORIES }, (_, index) => ({
      id: `custom-${index}`,
      nameFr: `Catégorie ${index}`,
      nameAr: `فئة ${index}`,
      sortOrder: index,
    }))
    expect(validateCategoryDraft(full, { nameFr: 'Une de plus', nameAr: '' })).toEqual({
      ok: false,
      reason: 'limit',
    })
  })
})

describe('delete guard', () => {
  const products = [{ family: 'matelas' }, { family: 'chevet' }, { family: 'chevet' }]

  it('never deletes a base category', () => {
    expect(canDeleteCategory(DEFAULT_CATEGORIES, products, 'matelas')).toEqual({
      blocked: 'default',
      count: 0,
    })
    expect(isDefaultCategory('lits')).toBe(true)
  })

  it('refuses to delete a category still used by products', () => {
    expect(
      canDeleteCategory(
        categoriesWith([{ id: 'chevet', nameFr: 'Chevets', nameAr: 'طاولات', sortOrder: 3 }]),
        products,
        'chevet',
      ),
    ).toEqual({ blocked: 'in_use', count: 2 })
  })

  it('allows deleting an unused custom category', () => {
    expect(
      canDeleteCategory(
        categoriesWith([{ id: 'armoire', nameFr: 'Armoires', nameAr: 'خزائن', sortOrder: 3 }]),
        products,
        'armoire',
      ),
    ).toEqual({ blocked: null, count: 0 })
    expect(categoryProductCount(products, 'chevet')).toBe(2)
  })
})

describe('category helpers', () => {
  it('falls back to the first category when a product points at a missing one', () => {
    expect(resolveProductCategory({ family: 'chevet' }, DEFAULT_CATEGORIES)).toBe('matelas')
    const categories = categoriesWith([
      { id: 'chevet', nameFr: 'Chevets', nameAr: 'طاولات', sortOrder: 3 },
    ])
    expect(resolveProductCategory({ family: 'chevet' }, categories)).toBe('chevet')
  })

  it('maps every emblem to a base category', () => {
    const expected: Record<Emblem, string> = {
      matelas: 'matelas',
      lit: 'lits',
      litSuperpose: 'lits',
      chevet: 'autre',
      armoire: 'autre',
      commode: 'autre',
      oreiller: 'autre',
      surMesure: 'autre',
      // Legacy marks, resolved through their current equivalent.
      ortho: 'matelas',
      springs: 'matelas',
      kids: 'lits',
      capitonne: 'lits',
      coffre: 'lits',
      sommier: 'lits',
      teteDeLit: 'lits',
      pillow: 'autre',
      custom: 'autre',
    }
    for (const [emblem, category] of Object.entries(expected)) {
      expect(categoryOfEmblem(emblem as Emblem)).toBe(category)
    }
  })

  it('labels a category in the active language', () => {
    expect(categoryName(DEFAULT_CATEGORIES, 'lits', 'fr')).toBe('Lits & commandes')
    expect(categoryName(DEFAULT_CATEGORIES, 'lits', 'ar')).toBe('أسرّة وطلبات')
    expect(categoryName(DEFAULT_CATEGORIES, 'inconnue', 'fr')).toBeNull()
  })
})
