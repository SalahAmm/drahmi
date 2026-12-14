import type { Variant } from '@/domain/types'
import {
  groupByFamily,
  groupBySize,
  hasOptions,
  needsFamilyRail,
  needsShadeRail,
  normalizeKey,
  sizeKey,
  type SizeGroup,
} from '@/domain/options'

/**
 * Pure resolution model of the size → couleur → nuance picker.
 *
 * Kept out of `OptionPicker.tsx` so that file only exports a component (React
 * Fast Refresh) while the rules stay unit-testable. The layout lives in
 * `OptionPicker.tsx`; the contract of *which variant a tap resolves to* lives
 * here (UX-SPEC §3.6).
 */

function familyKeyOf(variant: Variant): string {
  return normalizeKey(variant.optionFamily ?? '')
}

/** Size group of a label, matched with the same normaliser as `groupBySize`. */
export function sizeGroupFor(sizes: readonly SizeGroup[], sizeLabel: string): SizeGroup | null {
  const key = sizeKey(sizeLabel)
  return sizes.find((group) => sizeKey(group.sizeLabel) === key) ?? null
}

/**
 * Resolution of a size tap on already-grouped sizes (the picker reuses it for
 * every chip's displayed price, so it must not regroup per chip).
 *
 * 1. the target size holds the same colour and shade → it;
 * 2. else the target size holds the same colour → its first shade;
 * 3. else the target size's first variant.
 */
export function resolvedVariantForSize(
  sizes: readonly SizeGroup[],
  current: Variant | null,
  sizeLabel: string,
): Variant | null {
  const target = sizeGroupFor(sizes, sizeLabel)
  const first = target?.variants[0]
  if (!target || !first) return null
  if (current && hasOptions(current)) {
    const family = familyKeyOf(current)
    const shade = normalizeKey(current.optionLabel ?? '')
    const sameShade = target.variants.find(
      (variant) =>
        familyKeyOf(variant) === family && normalizeKey(variant.optionLabel ?? '') === shade,
    )
    if (sameShade) return sameShade
    const sameFamily = target.variants.find((variant) => familyKeyOf(variant) === family)
    if (sameFamily) return sameFamily
  }
  // Never a silent dead end: a size always resolves to exactly one variant.
  return first
}

/** Target variant of a size tap (UX-SPEC §3.6 B). */
export function resolveVariantForSize(
  variants: readonly Variant[],
  current: Variant | null,
  sizeLabel: string,
): Variant | null {
  return resolvedVariantForSize(groupBySize(variants), current, sizeLabel)
}

/** First shade of a colour at a size (UX-SPEC §3.6 C); `null` when absent. */
export function resolveVariantForFamily(
  variants: readonly Variant[],
  sizeLabel: string,
  family: string,
): Variant | null {
  const target = sizeGroupFor(groupBySize(variants), sizeLabel)
  const key = normalizeKey(family)
  return target?.variants.find((variant) => familyKeyOf(variant) === key) ?? null
}

/**
 * True when the picker has something to choose: a size rail (> 1 distinct
 * size), colour rows (> 1 colour) or a shade grid (> 1 shade in the open
 * colour). A model with one size and one shade shows none of them, exactly like
 * the legacy sheet (UX-SPEC §3.3).
 */
export function hasPickerChoices(variants: readonly Variant[], value: string | null): boolean {
  const sizes = groupBySize(variants)
  const selected = value ? (variants.find((variant) => variant.id === value) ?? null) : null
  const group = (selected ? sizeGroupFor(sizes, selected.sizeLabel) : null) ?? sizes[0] ?? null
  if (!group) return false
  if (sizes.length > 1) return true
  if (needsFamilyRail(group.variants)) return true
  const only = groupByFamily(group.variants)[0]
  return Boolean(only && needsShadeRail(only.variants))
}
