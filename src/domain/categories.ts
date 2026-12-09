import type { Category, CategoryId, Emblem, Language, Product, Settings } from './types'

/** Stable ids of the three base categories: never deletable, renamable. */
export const DEFAULT_CATEGORY_IDS = ['matelas', 'lits', 'autre'] as const
export type DefaultCategoryId = (typeof DEFAULT_CATEGORY_IDS)[number]

/**
 * The three base categories. They are the fallback of every legacy backup and
 * of `categoryOfEmblem`, so their ids must never change.
 */
export const DEFAULT_CATEGORIES: readonly Category[] = [
  { id: 'matelas', nameFr: 'Matelas', nameAr: 'مراتب', sortOrder: 0 },
  { id: 'lits', nameFr: 'Lits & commandes', nameAr: 'أسرّة وطلبات', sortOrder: 1 },
  { id: 'autre', nameFr: 'Autres', nameAr: 'أخرى', sortOrder: 2 },
]

/** A shop never needs more than a handful of categories; this is a guard, not UX. */
export const MAX_CATEGORIES = 32
export const MAX_CATEGORY_NAME = 48

export function isDefaultCategory(id: string): id is DefaultCategoryId {
  return (DEFAULT_CATEGORY_IDS as readonly string[]).includes(id)
}

function cloneCategory(category: Category): Category {
  return {
    id: category.id,
    nameFr: category.nameFr,
    nameAr: category.nameAr,
    sortOrder: category.sortOrder,
  }
}

function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Normalizes whatever is stored in `settings.categories` into a safe list.
 *
 * Guarantees: the three default ids always exist (renamed names are preserved),
 * ids are unique, every name is non-empty (Arabic falls back to French and vice
 * versa), and the result is capped. Any malformed entry is ignored rather than
 * throwing: a corrupted backup must never make the catalogue unusable.
 */
export function resolveCategories(settings?: Pick<Settings, 'categories'> | null): Category[] {
  const raw = Array.isArray(settings?.categories) ? settings.categories : []
  const stored = new Map<string, Category>()

  for (const entry of raw) {
    if (entry == null || typeof entry !== 'object') continue
    const id = cleanName(entry.id)
    if (!id || stored.has(id)) continue
    const nameFr = cleanName(entry.nameFr)
    const nameAr = cleanName(entry.nameAr)
    if (!nameFr && !nameAr) continue
    stored.set(id, {
      id,
      nameFr: nameFr || nameAr,
      nameAr: nameAr || nameFr,
      sortOrder: Number.isFinite(entry.sortOrder) ? Number(entry.sortOrder) : stored.size,
    })
  }

  const defaults = DEFAULT_CATEGORIES.map((category) => {
    const existing = stored.get(category.id)
    return existing ? { ...cloneCategory(category), ...existing } : cloneCategory(category)
  })
  const custom = [...stored.values()].filter((category) => !isDefaultCategory(category.id))

  // Defaults first: a corrupted array can never push them out of the cap.
  return [...defaults, ...custom].slice(0, MAX_CATEGORIES).map((category, index) => ({
    ...category,
    sortOrder: index,
  }))
}

export interface CategoryDraft {
  nameFr: string
  nameAr: string
}

/**
 * True when the stored categories are exactly the three defaults. The cloud
 * payload omits the column in that case, so an app running before migration 005
 * keeps syncing its settings normally; only a customized list requires it.
 */
export function categoriesAreDefault(categories?: readonly Category[] | null): boolean {
  if (!Array.isArray(categories) || categories.length === 0) return true
  const resolved = resolveCategories({ categories: [...categories] })
  if (resolved.length !== DEFAULT_CATEGORIES.length) return false
  return resolved.every((category, index) => {
    const base = DEFAULT_CATEGORIES[index]
    return (
      base != null &&
      category.id === base.id &&
      category.nameFr === base.nameFr &&
      category.nameAr === base.nameAr
    )
  })
}

export type CategoryValidationReason = 'name_required' | 'name_too_long' | 'duplicate' | 'limit'

export type CategoryValidationResult =
  { ok: true; category: Category } | { ok: false; reason: CategoryValidationReason }

function normalized(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('fr')
}

/**
 * Validates a create/rename draft. French is required, Arabic optional (it
 * falls back to French, like product names). Duplicates are checked in both
 * languages so two categories can never read the same in the UI.
 */
export function validateCategoryDraft(
  categories: readonly Category[],
  draft: CategoryDraft,
  editingId: string | null = null,
): CategoryValidationResult {
  const nameFr = draft.nameFr.trim()
  const nameAr = draft.nameAr.trim() || nameFr
  if (!nameFr) return { ok: false, reason: 'name_required' }
  if (nameFr.length > MAX_CATEGORY_NAME || nameAr.length > MAX_CATEGORY_NAME) {
    return { ok: false, reason: 'name_too_long' }
  }

  const frKey = normalized(nameFr)
  const arKey = normalized(nameAr)
  for (const category of categories) {
    if (category.id === editingId) continue
    const otherFr = normalized(category.nameFr)
    const otherAr = normalized(category.nameAr)
    if (otherFr === frKey || otherAr === arKey || otherFr === arKey || otherAr === frKey) {
      return { ok: false, reason: 'duplicate' }
    }
  }

  if (editingId == null && categories.length >= MAX_CATEGORIES) {
    return { ok: false, reason: 'limit' }
  }

  const existing = editingId == null ? undefined : categories.find((c) => c.id === editingId)
  return {
    ok: true,
    category: {
      id: existing?.id ?? crypto.randomUUID(),
      nameFr,
      nameAr,
      sortOrder: existing?.sortOrder ?? categories.length,
    },
  }
}

export function categoryProductCount(
  products: readonly Pick<Product, 'family'>[],
  categoryId: CategoryId,
): number {
  return products.filter((product) => product.family === categoryId).length
}

export type CategoryDeleteBlock = 'default' | 'in_use'

export interface CategoryDeleteCheck {
  blocked: CategoryDeleteBlock | null
  count: number
}

/**
 * A category may be removed only when it is not one of the three base ids and
 * no product points at it. Deleting an in-use category would silently orphan
 * products; deleting a base one would break legacy fallbacks.
 */
export function canDeleteCategory(
  categories: readonly Category[],
  products: readonly Pick<Product, 'family'>[],
  categoryId: CategoryId,
): CategoryDeleteCheck {
  if (isDefaultCategory(categoryId) || !categories.some((c) => c.id === categoryId)) {
    return { blocked: 'default', count: 0 }
  }
  const count = categoryProductCount(products, categoryId)
  return { blocked: count > 0 ? 'in_use' : null, count }
}

/** The category a product editor should show: its own, or the first available. */
export function resolveProductCategory(
  product: Pick<Product, 'family'> | null | undefined,
  categories: readonly Category[],
): CategoryId {
  if (product && categories.some((category) => category.id === product.family)) {
    return product.family
  }
  return categories[0]?.id ?? 'autre'
}

/** Fallback grouping for a sold line whose product no longer exists. */
export function categoryOfEmblem(emblem: Emblem): CategoryId {
  if (emblem === 'ortho' || emblem === 'springs' || emblem === 'kids' || emblem === 'matelas') {
    return 'matelas'
  }
  if (
    emblem === 'capitonne' ||
    emblem === 'coffre' ||
    emblem === 'sommier' ||
    emblem === 'lit' ||
    emblem === 'teteDeLit'
  ) {
    return 'lits'
  }
  return 'autre'
}

export function categoryLabel(category: Category, language: Language): string {
  return language === 'ar' ? category.nameAr : category.nameFr
}

export function categoryName(
  categories: readonly Category[],
  categoryId: CategoryId | null | undefined,
  language: Language,
): string | null {
  const category = categories.find((item) => item.id === categoryId)
  return category ? categoryLabel(category, language) : null
}
