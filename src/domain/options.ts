import { sizeText } from './money'
import type { Language, Variant } from './types'

/**
 * Couleurs : familles de teintes (« Beige ») et nuances nommées (« Beige
 * sable »). Une nuance EST une variante : elle porte son prix, son coût, sa
 * nature et sa ligne de stock.
 *
 * Ce module est la seule source de vérité des règles de libellé, de clé, de
 * repli, d'ordre et de regroupement (SPEC V4 D5). Aucun écran, dépôt ou
 * adaptateur ne réimplémente un libellé de nuance : sinon deux agents écrivent
 * deux contrats incompatibles.
 *
 * Tri-état des cinq champs (SPEC V4 D3) :
 * - clé **absente** = article qui n'a jamais eu de couleur (enregistrement
 *   d'avant V4, base 007, sauvegarde V3) ;
 * - clé **présente à `null`** = couleur retirée (le retrait doit atteindre le
 *   cloud et ne pas être réanimé par une lecture qui ne connaît pas la colonne) ;
 * - clé **présente avec du texte** = couleur active.
 *
 * Tout est pur : ni React, ni IndexedDB, ni réseau.
 */

export interface OptionFields {
  optionFamily?: string | null
  optionFamilyAr?: string | null
  optionLabel?: string | null
  optionLabelAr?: string | null
  optionHex?: string | null
}

/** Une ligne qui peut porter une couleur : variante, ligne de vente, brouillon. */
export type OptionedLine = OptionFields & { sizeLabel: string }

/** Longueur maximale d'un nom de famille / de nuance (F4, éditeur seulement). */
export const OPTION_TEXT_MAX_LENGTH = 24

/** `#rrggbb` uniquement. Une valeur libre finirait dans un `style` (F3/R-MIN-4). */
const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/

const OPTION_KEYS = [
  'optionFamily',
  'optionFamilyAr',
  'optionLabel',
  'optionLabelAr',
  'optionHex',
] as const

const SNAKE_KEYS: Record<keyof OptionFields, string> = {
  optionFamily: 'option_family',
  optionFamilyAr: 'option_family_ar',
  optionLabel: 'option_label',
  optionLabelAr: 'option_label_ar',
  optionHex: 'option_hex',
}

const CAMEL_KEYS: Record<keyof OptionFields, string> = {
  optionFamily: 'optionFamily',
  optionFamilyAr: 'optionFamilyAr',
  optionLabel: 'optionLabel',
  optionLabelAr: 'optionLabelAr',
  optionHex: 'optionHex',
}

function rawText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Texte stockable : `null` quand c'est vide (jamais une chaîne vide). */
function textOrNull(value: unknown): string | null {
  const text = rawText(value)
  return text.length > 0 ? text : null
}

/** Pastille cosmétique valide, ou `null` : rien d'autre n'est conservé (F3). */
function hexOrNull(value: unknown): string | null {
  const text = rawText(value)
  return HEX_PATTERN.test(text) ? text : null
}

/** Les cinq clés à `null` : « la couleur a été retirée » (D3, tri-état). */
function allNulls(): OptionFields {
  return {
    optionFamily: null,
    optionFamilyAr: null,
    optionLabel: null,
    optionLabelAr: null,
    optionHex: null,
  }
}

/** Clé de comparaison : NFC, `trim`, espaces multiples réduits, minuscules FR (F2). */
export function normalizeKey(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr')
}

/**
 * Alias demandé par le plan V4-core. Même règle que `normalizeKey` : c'est le
 * seul normaliseur du module, il ne doit jamais en exister un second.
 */
export const normalizeOptionKey = normalizeKey

/**
 * Clé de taille : `normalizeKey` puis `160 x 190` ≡ `160X190` ≡ `160×190`
 * (F2). Sans cette règle, deux nuances de la même taille saisies avec deux
 * écritures forment deux groupes de tailles et coupent un rail en deux.
 */
export function sizeKey(sizeLabel: string): string {
  return normalizeKey(sizeLabel).replace(/\s*[x×]\s*/g, '×')
}

/** Clé d'unicité F2 d'une variante : `(taille, famille, nuance)` normalisés. */
export function variantKey(variant: { sizeLabel: string } & OptionFields): string {
  return [
    sizeKey(variant.sizeLabel),
    normalizeKey(rawText(variant.optionFamily)),
    normalizeKey(rawText(variant.optionLabel)),
  ].join('|')
}

/**
 * Les cinq champs d'un enregistrement, en gardant le tri-état : `{}` quand la
 * source ne porte **aucune** clé (article jamais coloré), sinon les cinq clés
 * — texte normalisé, ou `null` quand la valeur est vide. Un libellé sans
 * famille (F1) est normalisé en « sans couleur » (cinq `null`).
 */
export function optionFields(source: OptionFields | null | undefined): OptionFields {
  if (!source) return {}
  const carriesOptionKey = OPTION_KEYS.some((key) => key in source && source[key] !== undefined)
  if (!carriesOptionKey) return {}

  const family = textOrNull(source.optionFamily)
  const label = textOrNull(source.optionLabel)
  // F1 — tout ou rien sur l'identité : un libellé sans famille n'est pas une
  // couleur affichable. L'écran ne peut pas le produire ; le domaine le range
  // en « sans couleur » au lieu d'inventer une famille.
  if (!family || !label) return allNulls()

  return {
    optionFamily: family,
    optionFamilyAr: textOrNull(source.optionFamilyAr),
    optionLabel: label,
    optionLabelAr: textOrNull(source.optionLabelAr),
    optionHex: hexOrNull(source.optionHex),
  }
}

/** Vrai quand la source nomme une couleur affichable (famille ET nuance). */
export function hasOptions(source: OptionFields | null | undefined): boolean {
  if (!source) return false
  return Boolean(textOrNull(source.optionFamily) && textOrNull(source.optionLabel))
}

/**
 * Les cinq instantanés à poser sur une ligne de vente : `{}` quand l'article
 * n'a pas de couleur, sinon exactement les cinq clés. Une ligne sans couleur
 * garde ainsi **exactement** la charge historique (SPEC §3.2).
 */
export function optionSnapshotOf(source: OptionFields | null | undefined): OptionFields {
  return hasOptions(source) ? optionFields(source) : {}
}

/**
 * Les cinq champs à `null`, à étaler dans un `LinePatch` d'échange vers une
 * variante sans couleur : la ligne doit oublier l'ancienne nuance (clés
 * présentes à `null`, jamais des clés absentes — SPEC E11/§7.16).
 */
export function clearedOptionFields(): OptionFields {
  return allNulls()
}

/** Texte stocké d'une colonne distante : chaîne nettoyée, sinon `null`. */
function rowText(value: unknown): string | null {
  return textOrNull(value)
}

function optionsFrom(
  row: Record<string, unknown>,
  keys: Record<keyof OptionFields, string>,
): OptionFields {
  // Tri-état à la lecture : une base 007 (ou un propriétaire encore en v3)
  // renvoie des lignes SANS la clé. Poser `null` ici effacerait la nuance
  // locale au prochain import cloud (SPEC §4.2, R-BLK-1).
  if (!(keys.optionFamily in row) && !(keys.optionLabel in row)) return {}
  return {
    optionFamily: rowText(row[keys.optionFamily]),
    optionFamilyAr: rowText(row[keys.optionFamilyAr]),
    optionLabel: rowText(row[keys.optionLabel]),
    optionLabelAr: rowText(row[keys.optionLabelAr]),
    // La pastille est cosmétique : une valeur invalide est ignorée à la
    // lecture aussi, elle ne doit jamais atteindre un `style`.
    optionHex: hexOrNull(row[keys.optionHex]),
  }
}

/**
 * Les cinq champs de couleur d'une ligne distante PostgREST (`option_family`,
 * `option_label`…). Les clés ne sont posées que si la colonne existe dans la
 * réponse : importer `null` effacerait la nuance saisie localement.
 */
export function optionsOfRow(row: Record<string, unknown>): OptionFields {
  return optionsFrom(row, SNAKE_KEYS)
}

/**
 * Les cinq champs de couleur d'un objet camelCase (charge JSON de
 * `linked_catalogue()`, sauvegarde, brouillon vendeur), même tri-état.
 */
export function optionsOfObject(source: Record<string, unknown>): OptionFields {
  return optionsFrom(source, CAMEL_KEYS)
}

/** Nom de famille dans la langue active ; `''` s'il n'y en a pas (repli AR→FR). */
export function familyLabel(v: OptionFields, lang: Language): string {
  const fr = textOrNull(v.optionFamily) ?? ''
  const ar = textOrNull(v.optionFamilyAr) ?? ''
  return lang === 'ar' ? ar || fr : fr
}

/** Nom de la nuance seule, dans la langue active (repli AR→FR, jamais de trou). */
export function shadeName(v: OptionFields, lang: Language): string {
  const fr = textOrNull(v.optionLabel) ?? ''
  const ar = textOrNull(v.optionLabelAr) ?? ''
  return lang === 'ar' ? ar || fr : fr
}

/**
 * Libellé d'affichage d'une couleur, famille comprise une seule fois :
 * « Beige sable » (le nom contient déjà la famille) ou « Beige Sable ».
 * Replis : nuance → famille → `''` (SPEC §1.3).
 */
export function shadeLabel(v: OptionFields, lang: Language): string {
  const shade = shadeName(v, lang)
  const family = familyLabel(v, lang)
  if (!shade) return family
  if (!family) return shade
  // « Beige » + « Beige sable » → « Beige sable », jamais « Beige Beige sable ».
  if (normalizeKey(shade).startsWith(normalizeKey(family))) return shade
  return `${family} ${shade}`
}

/** Alias demandé par le plan V4-core : le libellé d'option affiché. */
export const optionLabelText = shadeLabel

/** « Famille nuance » seul, pour une pastille / une ligne de panier. */
export const chipOptionLabel = shadeLabel

/**
 * Libellé complet d'une ligne : « Taille · Famille nuance » (SPEC §1.3,
 * BRIEF §4.4). Fonctionne pour `Variant`, `SaleLine`, `NewSaleLineInput` et un
 * brouillon (typage structurel). `''` quand il n'y a rien à montrer.
 *
 * La taille est isolée par `sizeText` (marque LTR) : en RTL le séparateur `·`
 * est neutre mais `160×190` sans isolation se réordonne mal.
 */
export function lineVariantLabel(line: OptionedLine, lang: Language): string {
  const size = rawText(line.sizeLabel)
  const option = shadeLabel(line, lang)
  if (size && option) return `${sizeText(size)} · ${option}`
  if (size) return sizeText(size)
  return option
}

/**
 * Faut-il un rail de familles ? Un seul groupe de famille (y compris le groupe
 * « sans couleur », clé `''`) n'a rien à choisir (BRIEF §4.1).
 */
export function needsFamilyRail(variants: readonly Variant[]): boolean {
  const families = new Set(variants.map((variant) => normalizeKey(rawText(variant.optionFamily))))
  return families.size > 1
}

/** Faut-il un rail de nuances ? Une seule nuance dans la famille = rien à choisir. */
export function needsShadeRail(shadesOfFamily: readonly Variant[]): boolean {
  const shades = new Set(
    shadesOfFamily.map((variant) => normalizeKey(rawText(variant.optionLabel))),
  )
  return shades.size > 1
}

export interface SizeGroup {
  /** Libellé affiché : celui de la **première** variante rencontrée. */
  sizeLabel: string
  variants: Variant[]
}

export interface FamilyGroup {
  /** Clé normalisée de la famille ; `''` pour le groupe « sans couleur ». */
  familyKey: string
  variants: Variant[]
}

/** Seul tri autorisé : `(sortOrder, id)`. Les écrans ne trient pas eux-mêmes. */
function sortByDisplayOrder(variants: readonly Variant[]): Variant[] {
  return [...variants].sort(
    (a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
}

/**
 * Une ligne par taille, dans l'ordre `(sortOrder, id)`. Les nuances d'une même
 * taille sont regroupées par `sizeKey` **normalisé** (F2) : deux écritures
 * `160 x 190` / `160×190` tombent dans le même groupe, et le groupe affiche le
 * libellé de la première variante rencontrée.
 */
export function groupBySize(variants: readonly Variant[]): SizeGroup[] {
  const groups = new Map<string, SizeGroup>()
  const order: string[] = []
  for (const variant of sortByDisplayOrder(variants)) {
    const key = sizeKey(variant.sizeLabel)
    const group = groups.get(key)
    if (group) {
      group.variants.push(variant)
      continue
    }
    groups.set(key, { sizeLabel: variant.sizeLabel, variants: [variant] })
    order.push(key)
  }
  return order.flatMap((key) => {
    const group = groups.get(key)
    return group ? [group] : []
  })
}

/**
 * Groupes de familles **contigus**, dans l'ordre d'apparition aplati par
 * `sortOrder` : le rail peut regrouper par parcours consécutif, sans second
 * champ d'ordre (SPEC §1.4).
 */
export function groupByFamily(variants: readonly Variant[]): FamilyGroup[] {
  const groups = new Map<string, FamilyGroup>()
  const order: string[] = []
  for (const variant of sortByDisplayOrder(variants)) {
    const key = normalizeKey(rawText(variant.optionFamily))
    const group = groups.get(key)
    if (group) {
      group.variants.push(variant)
      continue
    }
    groups.set(key, { familyKey: key, variants: [variant] })
    order.push(key)
  }
  return order.flatMap((key) => {
    const group = groups.get(key)
    return group ? [group] : []
  })
}

/**
 * Aplatit `sortOrder` dans l'ordre d'affichage contractuel (SPEC §1.4) :
 * groupes de tailles (ordre d'apparition), puis familles de chaque groupe
 * (ordre d'apparition), puis nuances (ordre d'ajout). C'est le seul champ
 * d'ordre ; il n'y a pas de glisser-déposer. Renvoie des copies prêtes à
 * enregistrer.
 */
export function flattenSortOrder<T extends OptionedLine & { sortOrder: number }>(
  variants: readonly T[],
): T[] {
  const sizeOrder: string[] = []
  const sizes = new Map<string, Map<string, T[]>>()
  for (const variant of variants) {
    const size = sizeKey(variant.sizeLabel)
    let families = sizes.get(size)
    if (!families) {
      families = new Map<string, T[]>()
      sizes.set(size, families)
      sizeOrder.push(size)
    }
    const family = normalizeKey(rawText(variant.optionFamily))
    const shades = families.get(family)
    if (shades) shades.push(variant)
    else families.set(family, [variant])
  }

  const flattened: T[] = []
  let index = 0
  for (const size of sizeOrder) {
    const families = sizes.get(size)
    if (!families) continue
    for (const shades of families.values()) {
      for (const variant of shades) flattened.push({ ...variant, sortOrder: index++ })
    }
  }
  return flattened
}

/**
 * F2 — une clé `(taille, famille, nuance)` ne peut apparaître qu'une fois par
 * produit : deux variantes indiscernables seraient deux cellules de stock.
 * Renvoie le libellé de la première clé en double (sans la taille quand la
 * couleur existe), sinon `null`.
 */
export function duplicateVariantKey(
  variants: readonly (OptionedLine & { id?: string })[],
): string | null {
  const seen = new Set<string>()
  for (const variant of variants) {
    const key = variantKey(variant)
    if (seen.has(key)) return duplicateLabel(variant)
    seen.add(key)
  }
  return null
}

function duplicateLabel(variant: OptionedLine): string {
  // Le libellé affiché, famille comprise une seule fois ; la taille pour une
  // variante sans couleur (deux « 160×190 » nus sont aussi un doublon).
  return shadeLabel(variant, 'fr') || rawText(variant.sizeLabel) || '?'
}

/** F3 — une pastille n'est valide que sous la forme `#rrggbb`. */
export function isOptionHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_PATTERN.test(value.trim())
}

/** La pastille d'une source, seulement si elle est valide (jamais de repli inventé). */
export function optionHexOf(source: OptionFields | null | undefined): string | null {
  return source ? hexOrNull(source.optionHex) : null
}

/** F4 — un nom de famille / de nuance saisi est court mais non vide (≤ 24). */
export function isOptionTextValid(value: string | null | undefined): boolean {
  const text = rawText(value)
  return text.length > 0 && text.length <= OPTION_TEXT_MAX_LENGTH
}
