import type { CategoryId, Emblem } from './types'

/**
 * The single ordered list of product marks. The order is the picker order:
 * mattress marks, bed marks, furniture marks, then the generic ones.
 */
export const EMBLEM_IDS = [
  'ortho',
  'springs',
  'kids',
  'matelas',
  'capitonne',
  'coffre',
  'sommier',
  'lit',
  'teteDeLit',
  'pillow',
  'chevet',
  'armoire',
  'commode',
  'custom',
] as const satisfies readonly Emblem[]

const EMBLEM_SET: ReadonlySet<string> = new Set(EMBLEM_IDS)

export function isEmblem(value: unknown): value is Emblem {
  return typeof value === 'string' && EMBLEM_SET.has(value)
}

/**
 * Icon a brand-new product receives when its category changes and the operator
 * has not picked an icon yet. This is what stops an "Autre" product from
 * inheriting the mattress icon.
 */
export function defaultEmblemForCategory(categoryId: CategoryId): Emblem {
  if (categoryId === 'matelas') return 'matelas'
  if (categoryId === 'lits') return 'lit'
  return 'custom'
}
