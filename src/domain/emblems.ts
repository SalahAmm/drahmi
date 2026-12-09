import type { CategoryId, Emblem } from './types'

/**
 * The current product-mark set, in picker order. Every icon comes from the
 * Hugeicons library (stroke-rounded, 24px grid) and is labelled in the UI.
 */
export const EMBLEM_IDS = [
  'matelas',
  'lit',
  'litSuperpose',
  'chevet',
  'armoire',
  'commode',
  'oreiller',
  'surMesure',
] as const satisfies readonly Emblem[]

/**
 * Marks written by older versions of the app (products, sale lines, backups,
 * cloud rows). They are still valid data, but they are never offered in the
 * picker: `resolveEmblem` maps them to the closest current mark.
 */
export const LEGACY_EMBLEMS = [
  'ortho',
  'springs',
  'kids',
  'capitonne',
  'coffre',
  'sommier',
  'pillow',
  'custom',
  'teteDeLit',
] as const satisfies readonly Emblem[]

export type LegacyEmblem = (typeof LEGACY_EMBLEMS)[number]
export type CurrentEmblem = (typeof EMBLEM_IDS)[number]

/** Legacy mark → current mark. A current mark maps to itself. */
export const EMBLEM_ALIAS: Record<LegacyEmblem, CurrentEmblem> = {
  ortho: 'matelas',
  springs: 'matelas',
  kids: 'litSuperpose',
  capitonne: 'lit',
  coffre: 'lit',
  sommier: 'lit',
  pillow: 'oreiller',
  custom: 'surMesure',
  teteDeLit: 'lit',
}

const EMBLEM_SET: ReadonlySet<string> = new Set([...EMBLEM_IDS, ...LEGACY_EMBLEMS])

export function isEmblem(value: unknown): value is Emblem {
  return typeof value === 'string' && EMBLEM_SET.has(value)
}

/** Current mark used to render a product, a sale line or a picker value. */
export function resolveEmblem(emblem: Emblem): CurrentEmblem {
  if ((EMBLEM_IDS as readonly string[]).includes(emblem)) return emblem as CurrentEmblem
  return EMBLEM_ALIAS[emblem as LegacyEmblem] ?? 'surMesure'
}

/**
 * Icon a brand-new product receives when its category changes and the operator
 * has not picked an icon yet. This is what stops an "Autre" product from
 * inheriting the mattress icon.
 */
export function defaultEmblemForCategory(categoryId: CategoryId): CurrentEmblem {
  if (categoryId === 'matelas') return 'matelas'
  if (categoryId === 'lits') return 'lit'
  return 'surMesure'
}
