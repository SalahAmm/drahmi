import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'

import { formatDa, formatM } from '@/domain/money'
import {
  familyLabel,
  groupByFamily,
  groupBySize,
  hasOptions,
  needsFamilyRail,
  needsShadeRail,
  normalizeKey,
  optionHexOf,
  shadeLabel,
  shadeName,
  sizeKey,
} from '@/domain/options'
import type { Language, Variant } from '@/domain/types'
import { translate, type I18nKey } from '@/i18n'
import { cn } from '@/lib/utils'

import {
  hasPickerChoices,
  resolveVariantForFamily,
  resolvedVariantForSize,
  sizeGroupFor,
} from './option-picker'

/**
 * The single size → couleur → nuance picker of the application.
 *
 * One implementation, two consumers: the sale sheet (its active line) and the
 * Journal exchange. It knows nothing about stock, buyers, money or the cart: it
 * receives the model's variants and the selected `variantId`, and calls
 * `onChange` with **exactly one** variant. The resolution rules live in
 * `./option-picker`; colour visibility rules live in `@/domain/options`.
 *
 * Resolution contract (UX-SPEC §3.6, BRIEF §4.1):
 * - a shade tap picks that variant;
 * - a size tap keeps the current shade when the size has it, else the same
 *   colour's first shade, else the size's first variant;
 * - a colour tap picks that colour's first shade at the active size.
 */
export interface OptionPickerProps {
  /** Every variant of the model, in display order (no sorting here). */
  variants: readonly Variant[]
  /** The resolved variant of the line, or `null` when nothing is selected yet. */
  value: string | null
  onChange: (variant: Variant) => void
  lang: Language
  /** Test-hook prefix: `sale` in the sale sheet, `exchange` in the Journal. */
  idPrefix?: string
}

function familyKeyOf(variant: Variant): string {
  return normalizeKey(variant.optionFamily ?? '')
}

function shadeCountKey(count: number): I18nKey {
  return count === 1 ? 'common.shadeCountOne' : 'common.shadeCount'
}

export function OptionPicker({
  variants,
  value,
  onChange,
  lang,
  idPrefix = 'sale',
}: OptionPickerProps) {
  const reduceMotion = useReducedMotion()
  /** Family the operator opened while no shade is selected yet (defensive). */
  const [openedFamily, setOpenedFamily] = useState<string | null>(null)

  const sizes = groupBySize(variants)
  const selected = value ? (variants.find((variant) => variant.id === value) ?? null) : null
  const sizeGroup = (selected ? sizeGroupFor(sizes, selected.sizeLabel) : null) ?? sizes[0] ?? null
  const families = sizeGroup ? groupByFamily(sizeGroup.variants) : []
  const selectedFamilyKey = selected && hasOptions(selected) ? familyKeyOf(selected) : null
  // One family open at a time, always the one the selection belongs to; the
  // local state only bridges the instant before `onChange` comes back.
  const openFamilyKey =
    selectedFamilyKey && families.some((group) => group.familyKey === selectedFamilyKey)
      ? selectedFamilyKey
      : openedFamily && families.some((group) => group.familyKey === openedFamily)
        ? openedFamily
        : (families[0]?.familyKey ?? null)
  const openFamily = families.find((group) => group.familyKey === openFamilyKey) ?? null
  const showRail = sizes.length > 1
  const showFamilyRows = sizeGroup ? needsFamilyRail(sizeGroup.variants) : false
  const showShades = Boolean(openFamily && needsShadeRail(openFamily.variants))

  // Same predicate as the sale sheet uses for its section label, so a visible
  // label always has a picker under it.
  if (!sizeGroup || !hasPickerChoices(variants, value)) return null

  /** A `data-{prefix}-{suffix}` QA hook, unique to the surface using the picker. */
  const hook = (suffix: string, text: string): Record<string, string> => ({
    [`data-${idPrefix}-${suffix}`]: text,
  })

  const familyName = (variantsOfFamily: readonly Variant[]): string => {
    const first = variantsOfFamily[0]
    return first && hasOptions(first) ? familyLabel(first, lang) : translate(lang, 'common.noColor')
  }

  const openShadeListId = `${idPrefix}-shades-${openFamily ? families.indexOf(openFamily) : 0}`
  const shadePricesDiffer = openFamily
    ? openFamily.variants.some(
        (variant) => variant.sellPriceDa !== (openFamily.variants[0]?.sellPriceDa ?? 0),
      )
    : false

  return (
    <div className="flex flex-col gap-2">
      {showRail && (
        <div
          role="group"
          aria-label={translate(lang, 'sheet.size')}
          className="rail-fade no-scrollbar flex gap-2 overflow-x-auto overscroll-x-contain pb-1"
        >
          {sizes.map((group) => {
            const resolved = resolvedVariantForSize(sizes, selected, group.sizeLabel)
            const active = sizeKey(group.sizeLabel) === sizeKey(sizeGroup.sizeLabel)
            const priceDa = resolved?.sellPriceDa ?? 0
            return (
              // The chip always shows the price the tap would give, so the
              // operator announces a price the sale will actually hold.
              <button
                key={sizeKey(group.sizeLabel)}
                type="button"
                onClick={() => {
                  // Tapping the active size is a no-op: nothing changes, and the
                  // loss confirmation is not silently disarmed.
                  if (resolved && resolved.id !== selected?.id) onChange(resolved)
                }}
                aria-pressed={active}
                {...hook('size', group.sizeLabel)}
                className={cn(
                  'flex min-h-12 shrink-0 flex-col items-start justify-center rounded-xl px-3 text-start transition-[background-color,box-shadow] duration-150',
                  active
                    ? 'bg-foreground text-background shadow-card'
                    : 'bg-secondary text-foreground',
                )}
              >
                <span className="text-caption font-semibold tabular-nums" dir="ltr">
                  {group.sizeLabel}
                </span>
                <span
                  className={cn(
                    'text-[0.625rem] tabular-nums',
                    active ? 'text-background/65' : 'text-muted-foreground',
                  )}
                >
                  {formatDa(priceDa)}
                </span>
                <span
                  className={cn(
                    'text-[0.5rem] tabular-nums',
                    active ? 'text-background/45' : 'text-faint-foreground',
                  )}
                >
                  {formatM(priceDa)}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {showFamilyRows && (
        <div className="flex flex-col gap-1.5">
          {families.map((group, index) => {
            const first = group.variants[0]
            if (!first) return null
            const isOpen = group.familyKey === openFamilyKey
            const expandable = needsShadeRail(group.variants)
            const shadeListId = `${idPrefix}-shades-${index}`
            const name = familyName(group.variants)
            const trailing = expandable ? null : shadeName(first, lang)
            return (
              <button
                key={group.familyKey || '__no-color__'}
                type="button"
                onClick={() => {
                  const target = resolveVariantForFamily(
                    variants,
                    sizeGroup.sizeLabel,
                    familyKeyOf(first),
                  )
                  if (!expandable) {
                    // Single-shade colour = a direct selection; tapping the
                    // already selected colour is a no-op (D-UX-3).
                    if (isOpen && selectedFamilyKey) return
                    if (target) onChange(target)
                    return
                  }
                  // Opening a closed colour also selects its first shade: a
                  // colour is never open without a selection (D-UX-3).
                  if (isOpen) return
                  setOpenedFamily(group.familyKey)
                  if (target) onChange(target)
                }}
                aria-expanded={expandable ? isOpen : undefined}
                aria-controls={expandable && isOpen ? shadeListId : undefined}
                aria-pressed={expandable ? undefined : isOpen}
                {...hook('color', first.optionFamily ?? '')}
                {...hook('color-open', isOpen ? 'true' : 'false')}
                className={cn(
                  'flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 text-start transition-colors duration-150',
                  isOpen
                    ? 'bg-card text-foreground shadow-card'
                    : 'bg-secondary/60 text-foreground',
                )}
              >
                <bdi className="min-w-0 text-caption font-semibold leading-tight break-words">
                  {name}
                </bdi>
                <span className="flex shrink-0 items-center gap-1">
                  {expandable ? (
                    <>
                      {!isOpen && (
                        <span className="text-[0.625rem] text-faint-foreground">
                          {translate(lang, shadeCountKey(group.variants.length), {
                            n: group.variants.length,
                          })}
                        </span>
                      )}
                      <ChevronDownIcon
                        aria-hidden="true"
                        className={cn(
                          'size-4 text-muted-foreground transition-transform duration-200',
                          isOpen && 'rotate-180',
                        )}
                      />
                    </>
                  ) : (
                    trailing && (
                      <span className="text-[0.625rem] text-faint-foreground">{trailing}</span>
                    )
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {!showFamilyRows && showShades && openFamily && (
        // A single colour keeps its name written: the shade's own name alone
        // would lose the context (« Sable » of which beige?).
        <p className="text-[0.625rem] uppercase tracking-[0.08em] text-faint-foreground rtl:tracking-normal">
          {familyLabel(openFamily.variants[0] ?? {}, lang)} ·{' '}
          {translate(lang, shadeCountKey(openFamily.variants.length), {
            n: openFamily.variants.length,
          })}
        </p>
      )}

      {showShades && openFamily && (
        <motion.div
          key={`${idPrefix}-${openFamily.familyKey || '__no-color__'}`}
          id={openShadeListId}
          initial={reduceMotion ? false : { height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden"
        >
          <div
            role="group"
            aria-label={translate(lang, 'common.shadesOf', {
              name: familyName(openFamily.variants),
            })}
            className="grid grid-cols-2 gap-2"
          >
            {openFamily.variants.map((shade) => {
              const active = shade.id === selected?.id
              const hex = optionHexOf(shade)
              return (
                <button
                  key={shade.id}
                  type="button"
                  onClick={() => {
                    if (!active) onChange(shade)
                  }}
                  aria-pressed={active}
                  aria-label={shadeLabel(shade, lang)}
                  {...hook('shade', shade.optionLabel ?? '')}
                  {...hook('shade-active', active ? 'true' : 'false')}
                  {...(active ? hook('variant', shade.id) : {})}
                  className={cn(
                    'flex min-h-[3.25rem] items-center gap-2 rounded-xl px-3 py-2.5 text-start transition-colors duration-150 active:scale-[0.98]',
                    active
                      ? 'bg-foreground text-background shadow-card'
                      : 'bg-secondary text-foreground',
                  )}
                >
                  {/* Data dot, never the only information: the name is the identity. */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-4 shrink-0 rounded-full',
                      hex
                        ? 'ring-1 ring-border ring-inset'
                        : 'border border-dashed border-muted-foreground/40',
                    )}
                    style={hex ? { backgroundColor: hex } : undefined}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <bdi className="text-caption font-semibold leading-tight break-words">
                      {shadeName(shade, lang)}
                    </bdi>
                    {shadePricesDiffer && (
                      <span
                        dir="ltr"
                        className={cn(
                          'text-[0.625rem] tabular-nums',
                          active ? 'text-background/70' : 'text-muted-foreground',
                        )}
                      >
                        {formatDa(shade.sellPriceDa)}
                      </span>
                    )}
                  </span>
                  {active && <CheckIcon aria-hidden="true" className="ms-auto size-4 shrink-0" />}
                </button>
              )
            })}
          </div>
        </motion.div>
      )}
    </div>
  )
}
