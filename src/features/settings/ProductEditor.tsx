import { ChevronDownIcon, PlusIcon, XIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { SectionLabel } from '@/components/controls'
import {
  Drawer,
  DrawerClose,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import { toastManager } from '@/components/ui/toast'
import { categoryLabel, resolveCategories, resolveProductCategory } from '@/domain/categories'
import { defaultEmblemForCategory, resolveEmblem } from '@/domain/emblems'
import { formatDa } from '@/domain/money'
import {
  clearedOptionFields,
  flattenSortOrder,
  groupBySize,
  hasOptions,
  normalizeKey,
  OPTION_TEXT_MAX_LENGTH,
  optionFields,
  optionHexOf,
  shadeLabel,
  sizeKey,
  variantKey,
  type SizeGroup,
} from '@/domain/options'
import type { Availability, CategoryId, Emblem, Product, Variant } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useStockIndex } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { EmblemPicker } from './EmblemPicker'
import { Choice, Field } from './settings-ui'

/**
 * Les 19 teintes textiles proposées au point de couleur. Une pastille est une
 * **donnée** saisie par l'opérateur, pas un token du design system : aucune
 * roue chromatique libre, aucune couleur de texte dérivée (F3, R-MIN-4).
 */
const SHADE_PALETTE = [
  '#F5F0E6',
  '#E3D9C6',
  '#D8C3A5',
  '#C19A6B',
  '#8B7D6B',
  '#D9A441',
  '#9C6B3C',
  '#5C3A21',
  '#F2E8D5',
  '#C9CCD1',
  '#9AA0A6',
  '#3A3F46',
  '#A3B18A',
  '#4F7D5A',
  '#A9C7E8',
  '#243B6B',
  '#E8C4C8',
  '#6E1E2B',
  '#C66B4E',
] as const

const AVAILABILITIES: readonly Availability[] = ['stock', 'commande']

/** Une couleur créée mais encore sans nuance (elle n'existe pas dans `drafts`). */
interface PendingColor {
  id: string
  nameFr: string
  nameAr: string
}

/**
 * Un axe d'affichage dérivé de `drafts`, jamais stocké : la couleur regroupe
 * des nuances, une nuance est un groupe de variantes (une par taille).
 */
interface EditorShade {
  id: string
  labelFr: string
  labelAr: string
  displayFr: string
  displayAr: string
  hex: string | null
  /** Deux variantes de la même nuance sur la même taille : clé F2 en double. */
  duplicate: boolean
  variants: Variant[]
}

interface EditorColor {
  id: string
  pendingId: string | null
  nameFr: string
  nameAr: string
  displayFr: string
  displayAr: string
  variants: Variant[]
  shades: EditorShade[]
}

interface ShadeEntry {
  labelFr: string
  labelAr: string
  hex: string | null
}

interface ReuseShade {
  labelFr: string
  labelAr: string
  hex: string | null
}

interface ReuseSource {
  nameFr: string
  nameAr: string
  shades: ReuseShade[]
}

interface ValidationIssue {
  focusKey: string | null
  message: string
  shadeId?: string
}

interface EditorIssues {
  sizeErrors: Map<number, string>
  /** Layout legacy : une entrée par ligne de brouillon (pas par groupe de taille). */
  legacySizeErrors: Map<number, string>
  noSizes: boolean
  colorErrors: Map<string, string>
  shadeErrors: Map<string, string>
  list: ValidationIssue[]
}

/** Ordre d'affichage contractuel : `(sortOrder, id)` via `groupBySize`. */
function displayOrder(drafts: readonly Variant[]): Variant[] {
  return groupBySize(drafts).flatMap((group) => group.variants)
}

/**
 * SPEC §2.1 règle 1 : une taille qui perd sa couleur ne disparaît pas — elle
 * garde **une** variante de base (identifiant, prix, coût, nature et stock
 * conservés) dont les cinq champs passent à `null`. Sans ce repli, retirer la
 * dernière nuance vidait le brouillon et rendait l'éditeur inerte (audit P2-1).
 */
function clearedBaseVariants(variants: readonly Variant[]): Variant[] {
  const now = new Date().toISOString()
  const seenSizes = new Set<string>()
  const kept: Variant[] = []
  for (const variant of variants) {
    const key = sizeKey(variant.sizeLabel)
    if (seenSizes.has(key)) continue
    seenSizes.add(key)
    kept.push({ ...variant, ...clearedOptionFields(), updatedAt: now })
  }
  return kept
}

/** Dérive les deux axes (couleurs → nuances) depuis le brouillon plat. */
function deriveColors(
  drafts: readonly Variant[],
  pendingColors: readonly PendingColor[],
  colorEdits: Record<string, string>,
  shadeEdits: Record<string, string>,
): EditorColor[] {
  const colors: EditorColor[] = []
  const byFamily = new Map<string, EditorColor>()
  const shadesByFamily = new Map<string, Map<string, EditorShade>>()
  const pendingByName = new Map<string, PendingColor>()
  for (const pending of pendingColors) pendingByName.set(normalizeKey(pending.nameFr), pending)
  const consumed = new Set<string>()

  for (const variant of displayOrder(drafts)) {
    if (!hasOptions(variant)) continue
    const familyKey = normalizeKey(variant.optionFamily ?? '')
    let color = byFamily.get(familyKey)
    if (!color) {
      const pending = pendingByName.get(familyKey)
      if (pending) consumed.add(pending.id)
      const id = pending ? `pending:${pending.id}` : variant.id
      color = {
        id,
        pendingId: pending ? pending.id : null,
        nameFr: variant.optionFamily ?? '',
        nameAr: variant.optionFamilyAr ?? '',
        displayFr: colorEdits[id] ?? variant.optionFamily ?? '',
        displayAr: variant.optionFamilyAr ?? '',
        variants: [],
        shades: [],
      }
      byFamily.set(familyKey, color)
      shadesByFamily.set(familyKey, new Map())
      colors.push(color)
    }
    color.variants.push(variant)
    if (!color.nameAr && variant.optionFamilyAr) color.nameAr = variant.optionFamilyAr
    if (!color.displayAr && variant.optionFamilyAr) color.displayAr = variant.optionFamilyAr

    const shadeKey = normalizeKey(variant.optionLabel ?? '')
    const shades = shadesByFamily.get(familyKey) ?? new Map<string, EditorShade>()
    let shade = shades.get(shadeKey)
    if (!shade) {
      shade = {
        id: variant.id,
        labelFr: variant.optionLabel ?? '',
        labelAr: variant.optionLabelAr ?? '',
        displayFr: shadeEdits[variant.id] ?? variant.optionLabel ?? '',
        displayAr: variant.optionLabelAr ?? '',
        hex: optionHexOf(variant),
        duplicate: false,
        variants: [],
      }
      shades.set(shadeKey, shade)
      color.shades.push(shade)
    } else if (
      shade.variants.some((item) => sizeKey(item.sizeLabel) === sizeKey(variant.sizeLabel))
    ) {
      shade.duplicate = true
    }
    shade.variants.push(variant)
    if (!shade.labelAr && variant.optionLabelAr) shade.labelAr = variant.optionLabelAr
    if (!shade.displayAr && variant.optionLabelAr) shade.displayAr = variant.optionLabelAr
    if (!shade.hex) shade.hex = optionHexOf(variant)
  }

  for (const pending of pendingColors) {
    if (consumed.has(pending.id)) continue
    colors.push({
      id: `pending:${pending.id}`,
      pendingId: pending.id,
      nameFr: pending.nameFr,
      nameAr: pending.nameAr,
      displayFr: pending.nameFr,
      displayAr: pending.nameAr,
      variants: [],
      shades: [],
    })
  }
  return colors
}

/**
 * Les couleurs des **autres** modèles, dédupliquées par nom normalisé : la
 * reprise copie des libellés, elle ne crée aucune référence globale (§5.6).
 */
function deriveReuseSources(
  variants: readonly Variant[],
  excludeProductId: string | null,
): ReuseSource[] {
  const sources: ReuseSource[] = []
  const byFamily = new Map<string, ReuseSource>()
  for (const variant of variants) {
    if (excludeProductId !== null && variant.productId === excludeProductId) continue
    if (!hasOptions(variant)) continue
    const familyKey = normalizeKey(variant.optionFamily ?? '')
    let source = byFamily.get(familyKey)
    if (!source) {
      source = {
        nameFr: variant.optionFamily ?? '',
        nameAr: variant.optionFamilyAr ?? '',
        shades: [],
      }
      byFamily.set(familyKey, source)
      sources.push(source)
    }
    if (!source.nameAr && variant.optionFamilyAr) source.nameAr = variant.optionFamilyAr
    const labelKey = normalizeKey(variant.optionLabel ?? '')
    if (source.shades.some((shade) => normalizeKey(shade.labelFr) === labelKey)) continue
    source.shades.push({
      labelFr: variant.optionLabel ?? '',
      labelAr: variant.optionLabelAr ?? '',
      hex: optionHexOf(variant),
    })
  }
  return sources.sort((a, b) => a.nameFr.localeCompare(b.nameFr, 'fr'))
}

/** Montant saisi au clavier numérique : entier de DA, jamais de flottant. */
function parseInteger(value: string): number {
  const digits = value.replace(/\D/g, '')
  return digits.length > 0 ? Number.parseInt(digits, 10) : 0
}

/** Pastille 16 px, cercle pointillé quand la nuance n'a pas de point (§1.1). */
function ShadeDot({ hex }: { hex: string | null }) {
  if (hex) {
    return (
      <span
        className="size-4 shrink-0 rounded-full ring-1 ring-inset ring-border"
        style={{ backgroundColor: hex }}
        aria-hidden="true"
      />
    )
  }
  return (
    <span
      className="size-4 shrink-0 rounded-full border border-dashed border-muted-foreground/40"
      aria-hidden="true"
    />
  )
}

/** Palette de données du point de couleur + effacement (§5.5). */
function ShadeColorPicker({
  value,
  onPick,
}: {
  value: string | null
  onPick: (hex: string | null) => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.5625rem] font-medium text-muted-foreground">
          {t('settings.colorDot')}
        </span>
        <button
          type="button"
          onClick={() => onPick(null)}
          aria-pressed={!value}
          className={cn(
            'h-11 rounded-lg px-2 text-[0.625rem] font-semibold',
            value ? 'bg-secondary text-muted-foreground' : 'bg-foreground text-background',
          )}
        >
          {t('settings.colorDotNone')}
        </button>
      </div>
      <div className="flex flex-wrap gap-0.5">
        {SHADE_PALETTE.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => onPick(hex)}
            aria-pressed={value === hex}
            aria-label={hex}
            className="grid size-11 place-items-center rounded-full"
          >
            <span
              className={cn(
                'size-7 rounded-full ring-inset ring-border',
                value === hex ? 'ring-2 ring-foreground' : 'ring-1',
              )}
              style={{ backgroundColor: hex }}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>
      <p className="text-[0.6875rem] leading-snug text-muted-foreground">
        {t('settings.colorDotHint')}
      </p>
    </div>
  )
}

interface ShadePanelProps {
  shade: EditorShade
  color: EditorColor
  sizes: SizeGroup[]
  modelMode: Availability
  inUse: boolean
  /** Variantes verrouillées : leur nature a déjà un historique de stock (S1). */
  inUseVariantIds: ReadonlySet<string>
  registerFocus: (key: string) => (element: HTMLElement | null) => void
  onNameChange: (shade: EditorShade, field: 'fr' | 'ar', value: string) => void
  onHexChange: (shade: EditorShade, hex: string | null) => void
  onVariantChange: (variantId: string, patch: Partial<Variant>) => void
  onRemove: (shade: EditorShade) => void
  onClose: () => void
}

/** Panneau de nuance inline : libellés, point et prix/coût/nature par taille. */
function ShadePanel({
  shade,
  color,
  sizes,
  modelMode,
  inUse,
  inUseVariantIds,
  registerFocus,
  onNameChange,
  onHexChange,
  onVariantChange,
  onRemove,
  onClose,
}: ShadePanelProps) {
  const { t, lang } = useI18n()
  const fullLabel =
    shadeLabel(
      {
        optionFamily: color.displayFr,
        optionFamilyAr: color.displayAr,
        optionLabel: shade.displayFr,
        optionLabelAr: shade.displayAr,
        optionHex: shade.hex,
      },
      lang,
    ) || shade.labelFr

  return (
    <div className="mt-2 rounded-xl bg-card p-2.5" data-editor-shade-open="true">
      <SectionLabel
        trailing={<span className="text-caption font-semibold text-foreground">{fullLabel}</span>}
      >
        {t('settings.shade')}
      </SectionLabel>
      <div className="mt-2 flex flex-col gap-2">
        <Field label={t('settings.shadeNameFr')}>
          <input
            ref={registerFocus(`shade:${shade.id}`)}
            value={shade.displayFr}
            aria-label={t('settings.shadeNameFr')}
            maxLength={OPTION_TEXT_MAX_LENGTH}
            onChange={(event) => onNameChange(shade, 'fr', event.target.value)}
            className="h-11 rounded-lg bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </Field>
        <Field label={t('settings.shadeNameAr')}>
          <input
            value={shade.displayAr}
            aria-label={t('settings.shadeNameAr')}
            maxLength={OPTION_TEXT_MAX_LENGTH}
            dir="rtl"
            lang="ar"
            onChange={(event) => onNameChange(shade, 'ar', event.target.value)}
            className="h-11 rounded-lg bg-secondary px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </Field>
        <p className="text-[0.6875rem] leading-snug text-muted-foreground">
          {t('settings.shadeArHint')}
        </p>
        <ShadeColorPicker value={shade.hex} onPick={(hex) => onHexChange(shade, hex)} />

        <SectionLabel>{t('settings.variants')}</SectionLabel>
        {sizes.map((size, index) => {
          const variant = shade.variants.find(
            (item) => sizeKey(item.sizeLabel) === sizeKey(size.sizeLabel),
          )
          if (!variant) return null
          const isException = variant.availability !== modelMode
          return (
            <div
              key={`${sizeKey(size.sizeLabel)}-${index}`}
              className="flex flex-col gap-1 rounded-lg bg-secondary/60 p-2"
              data-editor-shade-size={size.sizeLabel}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-caption font-semibold tabular-nums"
                  dir="ltr"
                  aria-label={t('settings.sizeLabel')}
                >
                  {size.sizeLabel}
                </span>
                {isException && (
                  <>
                    <span className="sr-only">{t('settings.saleModeExceptions')}</span>
                    <span className="size-1.5 rounded-full bg-capital" aria-hidden="true" />
                  </>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.5625rem] font-medium text-muted-foreground">
                    {t('settings.sellPrice')}
                  </span>
                  <input
                    value={variant.sellPriceDa || ''}
                    aria-label={`${t('settings.sellPrice')} ${shade.displayFr} ${size.sizeLabel}`}
                    inputMode="numeric"
                    onChange={(event) =>
                      onVariantChange(variant.id, { sellPriceDa: parseInteger(event.target.value) })
                    }
                    className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.5625rem] font-medium text-muted-foreground">
                    {t('settings.costPrice')}
                  </span>
                  <input
                    value={variant.costPriceDa ?? ''}
                    aria-label={`${t('settings.costPrice')} ${shade.displayFr} ${size.sizeLabel}`}
                    placeholder={t('settings.costToDefine')}
                    inputMode="numeric"
                    onChange={(event) =>
                      onVariantChange(variant.id, {
                        costPriceDa:
                          event.target.value.trim() === ''
                            ? null
                            : parseInteger(event.target.value),
                      })
                    }
                    className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
              </div>
              <div className="mt-1 flex gap-2">
                {AVAILABILITIES.map((availability) => {
                  // S1 : le registre de stock ne connaît pas la nature d'une
                  // ligne. Changer « En stock » ↔ « Sur Commande » sur une
                  // variante qui a bougé du stock réinterpréterait ses
                  // mouvements (un lit compté deviendrait une commande fantôme,
                  // ou l'inverse) : le contrôle est verrouillé.
                  const locked = inUseVariantIds.has(variant.id)
                  return (
                    <button
                      key={availability}
                      type="button"
                      onClick={() => onVariantChange(variant.id, { availability })}
                      disabled={locked}
                      aria-pressed={variant.availability === availability}
                      className={cn(
                        'h-11 flex-1 rounded-lg text-[0.625rem] font-semibold disabled:opacity-40',
                        variant.availability === availability
                          ? 'bg-foreground text-background'
                          : 'bg-card text-muted-foreground',
                      )}
                    >
                      {t(availability === 'stock' ? 'sell.stock' : 'sell.surCommande')}
                    </button>
                  )
                })}
              </div>
              {inUseVariantIds.has(variant.id) && (
                <p className="mt-1 text-[0.6875rem] font-medium leading-snug text-capital">
                  {t('settings.shadeInUse')}
                </p>
              )}
            </div>
          )
        })}

        <button
          type="button"
          onClick={() => onRemove(shade)}
          disabled={inUse}
          className="h-11 rounded-lg bg-secondary text-caption font-semibold text-foreground disabled:opacity-40"
        >
          {t('settings.removeShade')}
        </button>
        {inUse && (
          <p className="text-[0.6875rem] font-medium leading-snug text-capital">
            {t('settings.shadeInUse')}
          </p>
        )}
        <button
          type="button"
          onClick={onClose}
          className="h-11 rounded-lg bg-foreground text-caption font-semibold text-background"
        >
          {t('common.done')}
        </button>
      </div>
    </div>
  )
}

interface ColorCardProps {
  color: EditorColor
  sizes: SizeGroup[]
  modelMode: Availability
  colorError: string | null
  shadeErrors: Map<string, string>
  openShadeId: string | null
  confirmRemove: boolean
  inUseVariantIds: ReadonlySet<string>
  registerFocus: (key: string) => (element: HTMLElement | null) => void
  onToggleShade: (shadeId: string) => void
  onNameChange: (color: EditorColor, field: 'fr' | 'ar', value: string) => void
  onShadeNameChange: (shade: EditorShade, field: 'fr' | 'ar', value: string) => void
  onShadeHexChange: (shade: EditorShade, hex: string | null) => void
  onVariantChange: (variantId: string, patch: Partial<Variant>) => void
  /** `false` quand aucune taille n'existe : rien n'a été créé (P2-1). */
  onAddShades: (color: EditorColor, entries: ShadeEntry[]) => boolean
  onRemoveShade: (shade: EditorShade) => void
  onRequestRemove: (color: EditorColor) => void
  onCancelRemove: () => void
  onRemove: (color: EditorColor) => void
}

/**
 * Carte d'une couleur : en-tête éditable, chips de nuances, panneau de nuance
 * inline et ligne d'ajout rapide (§5.4–5.7). Aucune couleur n'est repliable :
 * l'écran est ouvert quelques fois par mois, une couleur cachée coûte plus
 * qu'un scroll.
 *
 * `memo` + callbacks stables : taper un prix dans une nuance ne re-rend pas les
 * autres cartes (audit P2-6, 6 tailles × 8 nuances).
 */
function ColorCardImpl({
  color,
  sizes,
  modelMode,
  colorError,
  shadeErrors,
  openShadeId,
  confirmRemove,
  inUseVariantIds,
  registerFocus,
  onToggleShade,
  onNameChange,
  onShadeNameChange,
  onShadeHexChange,
  onVariantChange,
  onAddShades,
  onRemoveShade,
  onRequestRemove,
  onCancelRemove,
  onRemove,
}: ColorCardProps) {
  const { t, lang } = useI18n()
  const [shadeFr, setShadeFr] = useState('')
  const [shadeAr, setShadeAr] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [hex, setHex] = useState<string | null>(null)
  const [addError, setAddError] = useState<string | null>(null)
  const addInputRef = useRef<HTMLInputElement | null>(null)

  const baseBySize = useMemo(() => {
    const map = new Map<string, Variant>()
    for (const group of sizes) {
      const base = group.variants[0]
      if (base) map.set(sizeKey(group.sizeLabel), base)
    }
    return map
  }, [sizes])

  const colorInUse = color.variants.some((variant) => inUseVariantIds.has(variant.id))
  const openShade = color.shades.find((shade) => shade.id === openShadeId) ?? null
  const shadeMessages = [
    ...new Set(
      color.shades
        .map((shade) => shadeErrors.get(shade.id))
        .filter((message): message is string => Boolean(message)),
    ),
  ]

  const fullLabel = (shade: EditorShade): string =>
    shadeLabel(
      {
        optionFamily: color.displayFr,
        optionFamilyAr: color.displayAr,
        optionLabel: shade.displayFr,
        optionLabelAr: shade.displayAr,
        optionHex: shade.hex,
      },
      lang,
    ) || shade.labelFr

  const shadeOverrideOf = (shade: EditorShade): boolean =>
    shade.variants.some((variant) => {
      const base = baseBySize.get(sizeKey(variant.sizeLabel))
      if (!base || base.id === variant.id) return false
      return (
        base.sellPriceDa !== variant.sellPriceDa ||
        base.costPriceDa !== variant.costPriceDa ||
        base.availability !== variant.availability
      )
    })

  const submitShade = () => {
    const raw = shadeFr.trim()
    if (!raw) {
      setAddError(t('settings.shadeRequired'))
      return
    }
    const segments = raw
      .split(',')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0)
    if (segments.length === 0) {
      setAddError(t('settings.shadeRequired'))
      return
    }
    if (segments.some((segment) => segment.length > OPTION_TEXT_MAX_LENGTH)) {
      setAddError(t('settings.optionNameTooLong', { n: OPTION_TEXT_MAX_LENGTH }))
      return
    }
    if (!color.displayFr.trim()) {
      setAddError(t('settings.colorRequired'))
      return
    }
    const existingKeys = new Set(color.shades.map((shade) => normalizeKey(shade.displayFr)))
    const batchKeys = new Set<string>()
    const entries: ShadeEntry[] = []
    for (const [index, segment] of segments.entries()) {
      const segmentKey = normalizeKey(segment)
      if (existingKeys.has(segmentKey) || batchKeys.has(segmentKey)) continue
      batchKeys.add(segmentKey)
      // Saisie multiple : l'arabe et le point ne concernent que la première
      // nuance (une liste « Sable, Clair » ne peut pas porter deux libellés AR).
      entries.push({
        labelFr: segment,
        labelAr: index === 0 ? shadeAr.trim() : '',
        hex: index === 0 ? hex : null,
      })
    }
    const skipped = entries.length < segments.length
    if (entries.length === 0) {
      setAddError(t('settings.duplicateShade'))
      return
    }
    const created = onAddShades(color, entries)
    if (!created) {
      // Aucune taille à décliner : ne pas vider le champ en laissant croire que
      // la saisie a été prise (audit P2-1).
      setAddError(t('settings.noSizes'))
      return
    }
    setShadeFr('')
    setShadeAr('')
    setAddError(skipped ? t('settings.duplicateShade') : null)
    addInputRef.current?.focus()
  }

  return (
    <div
      className="flex flex-col gap-2 rounded-xl bg-secondary/60 p-2.5"
      data-editor-color={color.displayFr}
    >
      <div className="flex items-center gap-2">
        <input
          ref={registerFocus(`color:${color.id}`)}
          value={color.displayFr}
          aria-label={t('settings.colorName')}
          maxLength={OPTION_TEXT_MAX_LENGTH}
          onChange={(event) => onNameChange(color, 'fr', event.target.value)}
          className="h-11 min-w-0 flex-1 rounded-lg bg-card px-3 text-body font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {color.shades.length > 0 && (
          <span className="shrink-0 text-[0.625rem] text-muted-foreground">
            {color.shades.length === 1
              ? t('common.shadeCountOne')
              : t('common.shadeCount', { n: color.shades.length })}
          </span>
        )}
        <button
          type="button"
          onClick={() => onRequestRemove(color)}
          disabled={colorInUse}
          aria-label={t('settings.removeColor')}
          className="grid size-11 place-items-center rounded-lg bg-card text-muted-foreground disabled:opacity-40"
        >
          <XIcon className="size-4" aria-hidden="true" />
        </button>
      </div>
      <input
        value={color.displayAr}
        aria-label={t('settings.colorNameAr')}
        maxLength={OPTION_TEXT_MAX_LENGTH}
        dir="rtl"
        lang="ar"
        onChange={(event) => onNameChange(color, 'ar', event.target.value)}
        className="h-11 w-full rounded-lg bg-card px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {colorError && (
        <p role="alert" className="text-[0.6875rem] font-medium text-perte">
          {colorError}
        </p>
      )}
      {colorInUse && (
        <p className="text-[0.6875rem] font-medium leading-snug text-capital">
          {t('settings.colorInUse')}
        </p>
      )}
      {confirmRemove && (
        <div className="flex flex-col gap-1.5 rounded-lg bg-card p-2">
          <p className="text-caption font-semibold text-foreground">
            {t('settings.removeColorConfirm', { name: color.displayFr })}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancelRemove}
              className="h-11 flex-1 rounded-lg bg-secondary text-caption font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => onRemove(color)}
              className="h-11 flex-1 rounded-lg bg-foreground text-caption font-semibold text-background"
            >
              {t('common.delete')}
            </button>
          </div>
        </div>
      )}

      {color.shades.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {color.shades.map((shade) => {
            const isOpen = openShade?.id === shade.id
            const overridden = shadeOverrideOf(shade)
            const shadeError = shadeErrors.get(shade.id)
            return (
              <button
                key={shade.id}
                type="button"
                data-editor-shade={shade.displayFr}
                data-editor-shade-open={isOpen ? 'true' : undefined}
                aria-expanded={isOpen}
                aria-label={fullLabel(shade)}
                onClick={() => onToggleShade(shade.id)}
                className={cn(
                  'flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1 text-start',
                  isOpen ? 'bg-foreground text-background' : 'bg-card text-foreground',
                  shadeError && 'ring-1 ring-inset ring-perte',
                )}
              >
                <ShadeDot hex={shade.hex} />
                <span className="flex min-w-0 flex-col items-start leading-tight">
                  <span className="text-caption font-semibold break-words">{shade.displayFr}</span>
                  {shade.displayAr && (
                    <span className="text-[0.5625rem] font-arabic opacity-70" dir="rtl" lang="ar">
                      {shade.displayAr}
                    </span>
                  )}
                </span>
                {overridden && (
                  <span className="text-[0.5625rem] font-semibold tabular-nums opacity-70">
                    {formatDa(shade.variants[0]?.sellPriceDa ?? 0)}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
      {shadeMessages.map((message) => (
        <p key={message} role="alert" className="text-[0.6875rem] font-medium text-perte">
          {message}
        </p>
      ))}

      {openShade && (
        <ShadePanel
          shade={openShade}
          color={color}
          sizes={sizes}
          modelMode={modelMode}
          inUse={openShade.variants.some((variant) => inUseVariantIds.has(variant.id))}
          inUseVariantIds={inUseVariantIds}
          registerFocus={registerFocus}
          onNameChange={onShadeNameChange}
          onHexChange={onShadeHexChange}
          onVariantChange={onVariantChange}
          onRemove={onRemoveShade}
          onClose={() => onToggleShade(openShade.id)}
        />
      )}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <input
            ref={addInputRef}
            value={shadeFr}
            aria-label={t('settings.shadeNameFr')}
            placeholder={t('settings.shadeNameFr')}
            maxLength={OPTION_TEXT_MAX_LENGTH * 4}
            onChange={(event) => {
              setShadeFr(event.target.value)
              setAddError(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitShade()
              }
            }}
            className="h-11 min-w-0 flex-1 rounded-lg bg-card px-3 text-body font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            aria-label={t('common.optional')}
            aria-expanded={expanded}
            data-editor-shade-more
            className="grid size-11 place-items-center rounded-lg bg-card text-muted-foreground"
          >
            <ChevronDownIcon
              className={cn('size-4 transition-transform', expanded && 'rotate-180')}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={submitShade}
            aria-label={t('settings.addShade')}
            className="grid size-11 place-items-center rounded-lg bg-foreground text-background"
          >
            <PlusIcon className="size-4" aria-hidden="true" />
          </button>
        </div>
        {expanded && (
          <div className="flex flex-col gap-1.5 rounded-lg bg-card p-2">
            <input
              value={shadeAr}
              aria-label={t('settings.shadeNameAr')}
              placeholder={t('settings.shadeNameAr')}
              maxLength={OPTION_TEXT_MAX_LENGTH}
              dir="rtl"
              lang="ar"
              onChange={(event) => {
                setShadeAr(event.target.value)
                setAddError(null)
              }}
              className="h-11 rounded-lg bg-secondary px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <p className="text-[0.6875rem] leading-snug text-muted-foreground">
              {t('settings.shadeArHint')}
            </p>
            <ShadeColorPicker value={hex} onPick={setHex} />
          </div>
        )}
        <p className="text-[0.6875rem] leading-snug text-muted-foreground">
          {t('settings.shadeBulkHint')}
        </p>
        {addError && (
          <p role="alert" className="text-[0.6875rem] font-medium text-perte">
            {addError}
          </p>
        )}
      </div>
    </div>
  )
}

/** Mêmes références de variantes, dans le même ordre : l'égalité qui compte. */
function sameVariants(a: readonly Variant[], b: readonly Variant[]): boolean {
  return a.length === b.length && a.every((variant, index) => variant === b[index])
}

/** Les deux axes sont reconstruits à chaque brouillon : on compare par valeur. */
function sameColor(a: EditorColor, b: EditorColor): boolean {
  if (a === b) return true
  if (
    a.id !== b.id ||
    a.pendingId !== b.pendingId ||
    a.nameFr !== b.nameFr ||
    a.nameAr !== b.nameAr ||
    a.displayFr !== b.displayFr ||
    a.displayAr !== b.displayAr ||
    !sameVariants(a.variants, b.variants) ||
    a.shades.length !== b.shades.length
  ) {
    return false
  }
  return a.shades.every((shade, index) => {
    const other = b.shades[index]
    return (
      other !== undefined &&
      shade.id === other.id &&
      shade.labelFr === other.labelFr &&
      shade.labelAr === other.labelAr &&
      shade.displayFr === other.displayFr &&
      shade.displayAr === other.displayAr &&
      shade.hex === other.hex &&
      shade.duplicate === other.duplicate &&
      sameVariants(shade.variants, other.variants)
    )
  })
}

/**
 * Les tailles ne changent pas le rendu d'une carte au repos : la chip ne
 * calcule son badge de surcharge que sur la **base** de chaque taille. On ne
 * compare donc que les bases — le panneau de nuance ouvert, lui, exige toutes
 * les variantes de chaque taille.
 */
function sameSizes(prev: readonly SizeGroup[], next: readonly SizeGroup[]): boolean {
  if (prev.length !== next.length) return false
  return next.every((group, index) => {
    const other = prev[index]
    return (
      other !== undefined &&
      group.sizeLabel === other.sizeLabel &&
      group.variants[0] === other.variants[0]
    )
  })
}

function sameSizesDeep(prev: readonly SizeGroup[], next: readonly SizeGroup[]): boolean {
  if (prev.length !== next.length) return false
  return next.every((group, index) => {
    const other = prev[index]
    return (
      other !== undefined &&
      group.sizeLabel === other.sizeLabel &&
      sameVariants(group.variants, other.variants)
    )
  })
}

function colorCardPropsEqual(prev: ColorCardProps, next: ColorCardProps): boolean {
  if (
    prev.modelMode !== next.modelMode ||
    prev.colorError !== next.colorError ||
    prev.openShadeId !== next.openShadeId ||
    prev.confirmRemove !== next.confirmRemove ||
    prev.inUseVariantIds !== next.inUseVariantIds ||
    prev.registerFocus !== next.registerFocus ||
    prev.onToggleShade !== next.onToggleShade ||
    prev.onNameChange !== next.onNameChange ||
    prev.onShadeNameChange !== next.onShadeNameChange ||
    prev.onShadeHexChange !== next.onShadeHexChange ||
    prev.onVariantChange !== next.onVariantChange ||
    prev.onAddShades !== next.onAddShades ||
    prev.onRemoveShade !== next.onRemoveShade ||
    prev.onRequestRemove !== next.onRequestRemove ||
    prev.onCancelRemove !== next.onCancelRemove ||
    prev.onRemove !== next.onRemove ||
    !sameColor(prev.color, next.color)
  ) {
    return false
  }
  // Les erreurs d'une nuance ne concernent que ses propres chips.
  for (const shade of next.color.shades) {
    if (prev.shadeErrors.get(shade.id) !== next.shadeErrors.get(shade.id)) return false
  }
  const openHere =
    next.openShadeId !== null && next.color.shades.some((shade) => shade.id === next.openShadeId)
  return openHere ? sameSizesDeep(prev.sizes, next.sizes) : sameSizes(prev.sizes, next.sizes)
}

const ColorCard = memo(ColorCardImpl, colorCardPropsEqual)

export function ProductEditor({
  open,
  product,
  onClose,
}: {
  open: boolean
  product: Product | null
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const variants = useAppStore((state) => state.variants)
  const saveProduct = useAppStore((state) => state.saveProduct)
  const deleteProduct = useAppStore((state) => state.deleteProduct)
  const stockIndex = useStockIndex()

  const categories = useMemo(() => resolveCategories(settings), [settings])

  const [nameFr, setNameFr] = useState('')
  const [nameAr, setNameAr] = useState('')
  const [categoryId, setCategoryId] = useState<CategoryId>(() =>
    resolveProductCategory(product, categories),
  )
  const [emblem, setEmblem] = useState<Emblem>(() =>
    defaultEmblemForCategory(resolveProductCategory(product, categories)),
  )
  const [emblemTouched, setEmblemTouched] = useState(false)
  const [drafts, setDrafts] = useState<Variant[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Couleurs et nuances : le brouillon reste plat (`drafts: Variant[]`), les
  // deux axes sont dérivés à l'affichage (SPEC §1.4, UX-SPEC §5).
  const [pendingColors, setPendingColors] = useState<PendingColor[]>([])
  const [colorEdits, setColorEdits] = useState<Record<string, string>>({})
  const [shadeEdits, setShadeEdits] = useState<Record<string, string>>({})
  const [modelMode, setModelMode] = useState<Availability>('stock')
  const [starredSizeKey, setStarredSizeKey] = useState<string | null>(null)
  const [openShadeId, setOpenShadeId] = useState<string | null>(null)
  const [confirmRemoveColor, setConfirmRemoveColor] = useState<string | null>(null)
  const [reuseOpen, setReuseOpen] = useState(false)
  const [addingColor, setAddingColor] = useState(false)
  const [newColor, setNewColor] = useState({ fr: '', ar: '' })
  const [newColorError, setNewColorError] = useState<string | null>(null)
  const [sizeForm, setSizeForm] = useState({ label: '', price: '', cost: '' })
  const [sizeFormError, setSizeFormError] = useState<string | null>(null)
  const [sizeRenameError, setSizeRenameError] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // The draft is initialised once per opening, not on every store refresh:
  // subscribing to `variants` used to re-run the whole effect and silently wipe
  // the category, the icon and the size rows the operator had just typed.
  const initialisedFor = useRef<string | null>(null)
  // Identifiant figé d'un nouveau modèle (R-MIN-9) : un id régénéré à chaque
  // rendu écraserait le modèle précédent à l'enregistrement.
  const [newProductId, setNewProductId] = useState(() => crypto.randomUUID())
  const focusTargets = useRef(new Map<string, HTMLElement>())
  // P2-3 : les identifiants présents à l'ouverture. Une variante absente de ce
  // jeu et absente du brouillon est arrivée après (lecture cloud, import) ;
  // l'enregistrement la réécrit au lieu de la supprimer.
  const baselineVariantIds = useRef(new Set<string>())
  // Refs « dernière valeur » : les callbacks des cartes restent stables (memo,
  // audit P2-6) tout en lisant le brouillon courant au moment du geste.
  const draftsRef = useRef<Variant[]>([])
  const colorsRef = useRef<EditorColor[]>([])

  useEffect(() => {
    if (!open) {
      initialisedFor.current = null
      baselineVariantIds.current = new Set()
      return
    }
    const key = product?.id ?? 'new'
    if (initialisedFor.current === key) return
    initialisedFor.current = key

    setPendingColors([])
    setColorEdits({})
    setShadeEdits({})
    setOpenShadeId(null)
    setConfirmRemoveColor(null)
    setReuseOpen(false)
    setAddingColor(false)
    setNewColor({ fr: '', ar: '' })
    setNewColorError(null)
    setSizeForm({ label: '', price: '', cost: '' })
    setSizeFormError(null)
    setSizeRenameError(null)
    setFocusKey(null)
    setSaving(false)

    if (product) {
      const nextCategory = resolveProductCategory(product, categories)
      const productVariants = variants
        .filter((variant) => variant.productId === product.id)
        .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      setNameFr(product.nameFr)
      setNameAr(product.nameAr)
      setCategoryId(nextCategory)
      setEmblem(resolveEmblem(product.emblem))
      setEmblemTouched(true)
      setDrafts(productVariants)
      baselineVariantIds.current = new Set(productVariants.map((variant) => variant.id))
      const defaultVariant = productVariants.find((variant) => variant.isDefault)
      const firstVariant = productVariants[0]
      setStarredSizeKey(
        defaultVariant
          ? sizeKey(defaultVariant.sizeLabel)
          : firstVariant
            ? sizeKey(firstVariant.sizeLabel)
            : null,
      )
      setModelMode(firstVariant?.availability ?? 'stock')
    } else {
      const nextCategory = resolveProductCategory(null, categories)
      const defaultVariant: Variant = {
        id: crypto.randomUUID(),
        productId: '',
        sizeLabel: '160×190',
        sellPriceDa: 0,
        costPriceDa: null,
        availability: 'stock',
        isDefault: true,
        sortOrder: 0,
        updatedAt: new Date().toISOString(),
      }
      setNameFr('')
      setNameAr('')
      setCategoryId(nextCategory)
      setEmblem(defaultEmblemForCategory(nextCategory))
      setEmblemTouched(false)
      setDrafts([defaultVariant])
      baselineVariantIds.current = new Set([defaultVariant.id])
      setStarredSizeKey(sizeKey(defaultVariant.sizeLabel))
      setModelMode('stock')
      // Chaque ouverture d'un nouveau modèle part sur un id neuf, sinon le
      // modèle précédent serait écrasé (R-MIN-9).
      setNewProductId(crypto.randomUUID())
    }
    setConfirmDelete(false)
  }, [open, product, variants, categories])

  const sizes = useMemo(() => groupBySize(drafts), [drafts])
  const colors = useMemo(
    () => deriveColors(drafts, pendingColors, colorEdits, shadeEdits),
    [drafts, pendingColors, colorEdits, shadeEdits],
  )
  // Refs synchronisées **après** chaque rendu (jamais pendant : les refs ne se
  // lisent pas au rendu) : les callbacks stables lisent la dernière valeur
  // validée au moment du geste.
  useEffect(() => {
    draftsRef.current = drafts
    colorsRef.current = colors
  })
  const hasColors = drafts.some((variant) => hasOptions(variant))
  const inUseVariantIds = useMemo(() => new Set(stockIndex.historyByVariant.keys()), [stockIndex])
  const storedVariantsById = useMemo(
    () => new Map(variants.map((variant) => [variant.id, variant])),
    [variants],
  )
  // P2-4 : supprimer un modèle dont une variante a un historique rendrait ses
  // mouvements de stock invisibles (aucune FK, SPEC R-BLK-2). La suppression est
  // bloquée comme celle d'une nuance.
  const modelInUse =
    product !== null &&
    variants.some((variant) => variant.productId === product.id && inUseVariantIds.has(variant.id))
  const reuseSources = useMemo(
    () => deriveReuseSources(variants, product?.id ?? null),
    [variants, product],
  )

  const colorCountLabel =
    colors.length === 1 ? t('common.colorCountOne') : t('common.colorCount', { n: colors.length })
  const sizeCountLabel = t('sell.sizes', { n: sizes.length })
  const modeExceptions = hasColors && drafts.some((variant) => variant.availability !== modelMode)
  const showFirstColorNotice = colors.length > 0 && drafts.some((variant) => !hasOptions(variant))

  // Validation exacte (UX-SPEC §5.10) : libellés requis, clé F2 en double,
  // longueur 24, suppression bloquée par l'historique. Calculée à l'affichage
  // et rejouée à l'enregistrement pour bloquer + focus le premier champ fautif.
  const issues = useMemo<EditorIssues>(() => {
    const sizeErrors = new Map<number, string>()
    const legacySizeErrors = new Map<number, string>()
    const colorErrors = new Map<string, string>()
    const shadeErrors = new Map<string, string>()
    const list: ValidationIssue[] = []

    if (hasColors) {
      if (sizes.length === 0) list.push({ focusKey: null, message: t('settings.noSizes') })
      sizes.forEach((size, index) => {
        if (size.sizeLabel.trim()) return
        const message = t('settings.sizeRequired')
        sizeErrors.set(index, message)
        list.push({ focusKey: `size:${index}`, message })
      })
    } else {
      // P1-2 : le layout legacy édite une ligne par variante. Deux libellés de
      // même `sizeKey` normalisé ne doivent pas partir au dépôt (le garde-fou
      // final `variantKey` bloquait sans rien afficher). On marque la ligne.
      const seenSizes = new Map<string, number>()
      drafts.forEach((variant, index) => {
        const key = sizeKey(variant.sizeLabel)
        if (!key) return
        if (seenSizes.has(key)) {
          const message = t('settings.sizeDuplicate')
          legacySizeErrors.set(index, message)
          list.push({ focusKey: `legacy-size:${index}`, message })
          return
        }
        seenSizes.set(key, index)
      })
    }

    // P1-1 : `deriveColors` regroupe par nom **normalisé**. Deux cartes qui
    // porteraient le même nom seraient vues comme une seule couleur (et, en
    // arabe, deux familles contradictoires) : l'enregistrement est bloqué sur
    // **les deux** cartes avec `settings.duplicateColor`.
    const duplicateGroups = (names: (color: EditorColor) => string): EditorColor[][] => {
      const groups = new Map<string, EditorColor[]>()
      for (const color of colors) {
        const label = names(color).trim()
        if (!label) continue
        const key = normalizeKey(label)
        const group = groups.get(key)
        if (group) group.push(color)
        else groups.set(key, [color])
      }
      return [...groups.values()].filter((group) => group.length > 1)
    }
    for (const group of duplicateGroups((color) => color.displayFr)) {
      const message = t('settings.duplicateColor')
      group.forEach((color, index) => {
        if (!colorErrors.has(color.id)) colorErrors.set(color.id, message)
        if (index > 0) list.push({ focusKey: `color:${color.id}`, message })
      })
    }
    // Même règle pour le libellé arabe de la famille : deux noms arabes
    // identiques rendraient deux couleurs indiscernables en interface AR.
    for (const group of duplicateGroups((color) => color.displayAr)) {
      const message = t('settings.duplicateColor')
      group.forEach((color, index) => {
        if (!colorErrors.has(color.id)) colorErrors.set(color.id, message)
        if (index > 0) list.push({ focusKey: `color:${color.id}`, message })
      })
    }

    for (const color of colors) {
      const label = color.displayFr.trim()
      if (!label && color.shades.length > 0) {
        const message = t('settings.colorRequired')
        colorErrors.set(color.id, message)
        list.push({ focusKey: `color:${color.id}`, message })
        continue
      }
      if (label.length > OPTION_TEXT_MAX_LENGTH) {
        const message = t('settings.optionNameTooLong', { n: OPTION_TEXT_MAX_LENGTH })
        colorErrors.set(color.id, message)
        list.push({ focusKey: `color:${color.id}`, message })
        continue
      }
      for (const shade of color.shades) {
        const shadeLabelFr = shade.displayFr.trim()
        if (!shadeLabelFr) {
          const message = t('settings.shadeRequired')
          shadeErrors.set(shade.id, message)
          list.push({ focusKey: `shade:${shade.id}`, message, shadeId: shade.id })
          continue
        }
        if (shadeLabelFr.length > OPTION_TEXT_MAX_LENGTH) {
          const message = t('settings.optionNameTooLong', { n: OPTION_TEXT_MAX_LENGTH })
          shadeErrors.set(shade.id, message)
          list.push({ focusKey: `shade:${shade.id}`, message, shadeId: shade.id })
          continue
        }
        if (shade.duplicate) {
          const message = t('settings.duplicateShade')
          shadeErrors.set(shade.id, message)
          list.push({ focusKey: `shade:${shade.id}`, message, shadeId: shade.id })
        }
      }
    }

    // Garde-fou final : deux variantes de même clé F2 ne doivent jamais partir
    // au dépôt (il lèverait) — l'affichage couvre déjà les cas atteignables.
    const seen = new Set<string>()
    for (const variant of drafts) {
      const key = variantKey(variant)
      if (seen.has(key)) {
        list.push({ focusKey: null, message: t('settings.duplicateShade') })
        break
      }
      seen.add(key)
    }

    return {
      sizeErrors,
      legacySizeErrors,
      noSizes: hasColors && sizes.length === 0,
      colorErrors,
      shadeErrors,
      list,
    }
  }, [colors, drafts, hasColors, sizes, t])

  useEffect(() => {
    if (!focusKey) return
    const element = focusTargets.current.get(focusKey)
    if (element) {
      element.scrollIntoView?.({ block: 'center' })
      element.focus()
    }
    setFocusKey(null)
  }, [focusKey])

  // Les callbacks passés aux cartes sont **stables** : `ColorCard` est mémoïsé et
  // ne se re-rend que si ses données changent (audit P2-6, 6 tailles × 8
  // nuances). Ils lisent le brouillon courant par les refs ci-dessus, jamais par
  // une fermeture périmée.
  const registerFocus = useCallback(
    (key: string) => (element: HTMLElement | null) => {
      if (element) focusTargets.current.set(key, element)
      else focusTargets.current.delete(key)
    },
    [],
  )

  const updateVariants = useCallback((ids: readonly string[], patch: Partial<Variant>) => {
    const idSet = new Set(ids)
    setDrafts((current) =>
      current.map((variant) => (idSet.has(variant.id) ? { ...variant, ...patch } : variant)),
    )
  }, [])

  const patchVariant = useCallback((variantId: string, patch: Partial<Variant>) => {
    setDrafts((current) =>
      current.map((variant) => (variant.id === variantId ? { ...variant, ...patch } : variant)),
    )
  }, [])

  const toggleShade = useCallback((shadeId: string) => {
    setOpenShadeId((current) => (current === shadeId ? null : shadeId))
  }, [])

  const requestRemoveColor = useCallback((color: EditorColor) => {
    setConfirmRemoveColor(color.id)
  }, [])

  const cancelRemoveColor = useCallback(() => setConfirmRemoveColor(null), [])

  /**
   * S1 : la nature d'une variante qui a un historique de stock ne change jamais
   * — le registre de stock ne connaît pas la nature d'une ligne, changer
   * « En stock » ↔ « Sur Commande » réinterpréterait ses mouvements (un lit
   * compté deviendrait une commande fantôme, ou l'inverse). La bascule modèle
   * ne touche que les variantes sans historique ; `settings.saleModeExceptions`
   * signale celles qui n'ont pas suivi.
   */
  const applyModelMode = useCallback(
    (mode: Availability) => {
      setModelMode(mode)
      setDrafts((current) =>
        current.map((variant) =>
          inUseVariantIds.has(variant.id) ? variant : { ...variant, availability: mode },
        ),
      )
    },
    [inUseVariantIds],
  )

  const changeColorName = useCallback(
    (color: EditorColor, field: 'fr' | 'ar', value: string) => {
      if (field === 'fr') {
        setColorEdits((current) => ({ ...current, [color.id]: value }))
        // P1-1 : écrire un nom déjà pris par une autre carte fusionnerait les
        // deux couleurs dans `deriveColors` (regroupement par nom normalisé) et
        // laisserait deux familles arabes contradictoires. On n'écrit rien ; la
        // validation affiche `settings.duplicateColor` et bloque l'envoi.
        const nextKey = normalizeKey(value)
        const clash =
          value.trim() !== '' &&
          colorsRef.current.some(
            (other) =>
              other.id !== color.id &&
              other.displayFr.trim() !== '' &&
              normalizeKey(other.displayFr) === nextKey,
          )
        if (clash) return
        // Un nom vide ne doit jamais être écrit dans le brouillon : la carte
        // disparaîtrait avant que l'opérateur ait fini de corriger (validation
        // `settings.colorRequired` à l'enregistrement).
        if (color.pendingId && (value.trim() || color.variants.length === 0)) {
          setPendingColors((current) =>
            current.map((item) =>
              item.id === color.pendingId ? { ...item, nameFr: value } : item,
            ),
          )
        }
        if (color.variants.length > 0 && value.trim()) {
          updateVariants(
            color.variants.map((variant) => variant.id),
            { optionFamily: value },
          )
        }
        return
      }
      if (color.pendingId) {
        setPendingColors((current) =>
          current.map((item) => (item.id === color.pendingId ? { ...item, nameAr: value } : item)),
        )
      }
      if (color.variants.length > 0) {
        updateVariants(
          color.variants.map((variant) => variant.id),
          { optionFamilyAr: value.trim() || null },
        )
      }
    },
    [updateVariants],
  )

  const changeShadeName = useCallback(
    (shade: EditorShade, field: 'fr' | 'ar', value: string) => {
      const ids = shade.variants.map((variant) => variant.id)
      if (field === 'fr') {
        setShadeEdits((current) => ({ ...current, [shade.id]: value }))
        if (value.trim()) updateVariants(ids, { optionLabel: value })
        return
      }
      updateVariants(ids, { optionLabelAr: value.trim() || null })
    },
    [updateVariants],
  )

  const changeShadeHex = useCallback(
    (shade: EditorShade, hex: string | null) => {
      updateVariants(
        shade.variants.map((variant) => variant.id),
        { optionHex: hex },
      )
    },
    [updateVariants],
  )

  /**
   * Ajoute des nuances à une couleur **modèle-entier** (SPEC §2) : une variante
   * par taille. La première nuance d'une couleur sans couleur **adopte** la
   * variante existante de la taille — identifiant, prix, coût, nature et stock
   * conservés ; les suivantes recopient les valeurs de base de la taille.
   *
   * Renvoie `false` quand le modèle n'a aucune taille : l'appelant le dit
   * (`settings.noSizes`) au lieu de vider le champ sans rien créer (P2-1).
   */
  const addShades = useCallback((color: EditorColor, entries: ShadeEntry[]): boolean => {
    if (entries.length === 0) return false
    const familyFr = color.nameFr.trim()
    const familyAr = color.nameAr.trim()
    if (!familyFr) return false
    const current = draftsRef.current
    const currentSizes = groupBySize(current)
    if (currentSizes.length === 0) return false
    const wasColorless = !current.some((variant) => hasOptions(variant))
    const now = new Date().toISOString()

    setDrafts((state) => {
      const patches = new Map<string, Variant>()
      const created: Variant[] = []
      let nextOrder = state.reduce((max, variant) => Math.max(max, variant.sortOrder), 0) + 1
      for (const entry of entries) {
        for (const size of groupBySize(state)) {
          const base = size.variants[0]
          if (!base) continue
          const adopted = size.variants.find(
            (variant) => !patches.has(variant.id) && !hasOptions(variant),
          )
          if (adopted) {
            patches.set(adopted.id, {
              ...adopted,
              optionFamily: familyFr,
              optionFamilyAr: familyAr || null,
              optionLabel: entry.labelFr,
              optionLabelAr: entry.labelAr || null,
              optionHex: entry.hex,
              updatedAt: now,
            })
            continue
          }
          created.push({
            id: crypto.randomUUID(),
            productId: '',
            sizeLabel: size.sizeLabel,
            sellPriceDa: base.sellPriceDa,
            costPriceDa: base.costPriceDa,
            availability: base.availability,
            isDefault: false,
            sortOrder: nextOrder++,
            updatedAt: now,
            optionFamily: familyFr,
            optionFamilyAr: familyAr || null,
            optionLabel: entry.labelFr,
            optionLabelAr: entry.labelAr || null,
            optionHex: entry.hex,
          })
        }
      }
      return [...state.map((variant) => patches.get(variant.id) ?? variant), ...created]
    })

    // Première couleur d'un modèle déjà compté : le mode du modèle devient la
    // nature des variantes adoptées (sinon « exceptions » s'afficherait à tort).
    if (wasColorless) {
      const base = currentSizes[0]?.variants[0]
      if (base) setModelMode(base.availability)
    }
    return true
  }, [])

  const removeShade = useCallback((shade: EditorShade) => {
    const removedIds = new Set(shade.variants.map((variant) => variant.id))
    const familyKey = normalizeKey(shade.variants[0]?.optionFamily ?? '')
    setDrafts((current) => {
      const others = current.filter((variant) => !removedIds.has(variant.id))
      if (others.length > 0) return others
      // P2-1 / SPEC §2.1 règle 1 : la dernière nuance retirée laisse une
      // variante de base par taille, sans couleur (ids et stock conservés).
      return clearedBaseVariants(shade.variants)
    })
    setShadeEdits((current) => {
      const next = { ...current }
      delete next[shade.id]
      return next
    })
    // La carte d'une couleur créée via le formulaire ne doit pas survivre au
    // retrait de sa dernière nuance.
    setPendingColors((current) => current.filter((item) => normalizeKey(item.nameFr) !== familyKey))
    setOpenShadeId((current) => (current === shade.id ? null : current))
  }, [])

  const removeColor = useCallback((color: EditorColor) => {
    const removedIds = new Set(color.variants.map((variant) => variant.id))
    const familyKey = normalizeKey(color.nameFr)
    setDrafts((current) => {
      const others = current.filter((variant) => !removedIds.has(variant.id))
      if (others.length > 0) return others
      // Même repli que la dernière nuance : la taille garde sa variante de base.
      return clearedBaseVariants(color.variants)
    })
    setPendingColors((current) =>
      current.filter(
        (item) => item.id !== color.pendingId && normalizeKey(item.nameFr) !== familyKey,
      ),
    )
    setColorEdits((current) => {
      const next = { ...current }
      delete next[color.id]
      return next
    })
    setConfirmRemoveColor(null)
    setOpenShadeId(null)
  }, [])

  if (!open) return null

  const productId = product?.id ?? newProductId

  const selectCategory = (nextCategoryId: CategoryId) => {
    setCategoryId(nextCategoryId)
    // Until the operator picks an icon himself, the icon follows the category:
    // an "Autre" product must not keep the mattress mark.
    if (!emblemTouched) setEmblem(defaultEmblemForCategory(nextCategoryId))
  }

  const selectEmblem = (nextEmblem: Emblem) => {
    setEmblem(nextEmblem)
    setEmblemTouched(true)
  }

  const markDefault = (variantId: string, defaultSizeKey: string) => {
    setStarredSizeKey(defaultSizeKey)
    setDrafts((current) =>
      current.map((variant) => ({ ...variant, isDefault: variant.id === variantId })),
    )
  }

  const openColorForm = () => {
    setAddingColor(true)
    setNewColor({ fr: '', ar: '' })
    setNewColorError(null)
  }

  const submitColor = () => {
    const fr = newColor.fr.trim()
    if (!fr) {
      setNewColorError(t('settings.colorRequired'))
      return
    }
    if (fr.length > OPTION_TEXT_MAX_LENGTH || newColor.ar.trim().length > OPTION_TEXT_MAX_LENGTH) {
      setNewColorError(t('settings.optionNameTooLong', { n: OPTION_TEXT_MAX_LENGTH }))
      return
    }
    if (colors.some((color) => normalizeKey(color.displayFr) === normalizeKey(fr))) {
      setNewColorError(t('settings.duplicateColor'))
      return
    }
    // P1-1 : le libellé arabe de la famille est comparé aussi (normalisé). Deux
    // couleurs au même nom arabe seraient indiscernables en interface AR.
    const ar = newColor.ar.trim()
    if (
      ar !== '' &&
      colors.some(
        (color) =>
          color.displayAr.trim() !== '' && normalizeKey(color.displayAr) === normalizeKey(ar),
      )
    ) {
      setNewColorError(t('settings.duplicateColor'))
      return
    }
    setPendingColors((current) => [
      ...current,
      { id: crypto.randomUUID(), nameFr: fr, nameAr: newColor.ar.trim() },
    ])
    setAddingColor(false)
    setNewColor({ fr: '', ar: '' })
    setNewColorError(null)
  }

  const addSize = () => {
    const label = sizeForm.label.trim()
    if (!label) {
      setSizeFormError(t('settings.sizeRequired'))
      return
    }
    if (sizes.some((group) => sizeKey(group.sizeLabel) === sizeKey(label))) {
      setSizeFormError(t('settings.sizeDuplicate'))
      return
    }
    const price = parseInteger(sizeForm.price)
    const cost = sizeForm.cost.trim() === '' ? null : parseInteger(sizeForm.cost)
    const shades = colors.flatMap((color) =>
      color.shades.map((shade) => ({
        optionFamily: color.nameFr,
        optionFamilyAr: color.nameAr || null,
        optionLabel: shade.labelFr,
        optionLabelAr: shade.labelAr || null,
        optionHex: shade.hex,
      })),
    )
    const now = new Date().toISOString()
    setDrafts((current) => {
      let nextOrder = current.reduce((max, variant) => Math.max(max, variant.sortOrder), 0) + 1
      const created: Variant[] = (shades.length > 0 ? shades : [{}]).map((option) => ({
        id: crypto.randomUUID(),
        productId: '',
        sizeLabel: label,
        sellPriceDa: price,
        costPriceDa: cost,
        availability: modelMode,
        isDefault: false,
        sortOrder: nextOrder++,
        updatedAt: now,
        ...option,
      }))
      return [...current, ...created]
    })
    setSizeForm({ label: '', price: '', cost: '' })
    setSizeFormError(null)
  }

  const renameSize = (group: SizeGroup, value: string) => {
    const currentKey = sizeKey(group.sizeLabel)
    const nextKey = sizeKey(value)
    if (
      nextKey !== currentKey &&
      sizes.some((item) => item !== group && sizeKey(item.sizeLabel) === nextKey)
    ) {
      setSizeRenameError(t('settings.sizeDuplicate'))
      return
    }
    setSizeRenameError(null)
    // P2-2 : l'étoile est stockée par clé de taille ; renommer la taille ★ doit
    // la suivre, sinon `save()` retomberait silencieusement sur la première.
    if (starredSizeKey === currentKey) setStarredSizeKey(nextKey)
    const ids = new Set(group.variants.map((variant) => variant.id))
    setDrafts((current) =>
      current.map((variant) => (ids.has(variant.id) ? { ...variant, sizeLabel: value } : variant)),
    )
  }

  /** Layout legacy : une ligne = une variante ; l'étoile par défaut suit le libellé. */
  const renameLegacySize = (index: number, value: string) => {
    const variant = draftsRef.current[index]
    if (variant?.isDefault) setStarredSizeKey(sizeKey(value))
    setDrafts((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, sizeLabel: value } : item,
      ),
    )
  }

  const removeSize = (group: SizeGroup) => {
    const ids = new Set(group.variants.map((variant) => variant.id))
    setDrafts((current) => current.filter((variant) => !ids.has(variant.id)))
    if (starredSizeKey === sizeKey(group.sizeLabel)) {
      const next = sizes.find((item) => item !== group)
      setStarredSizeKey(next ? sizeKey(next.sizeLabel) : null)
    }
  }

  const starSize = (group: SizeGroup) => {
    const first = group.variants[0]
    if (first) markDefault(first.id, sizeKey(group.sizeLabel))
  }

  const reuseColor = (source: ReuseSource) => {
    const existing = colors.find(
      (color) => normalizeKey(color.nameFr) === normalizeKey(source.nameFr),
    )
    const existingShadeKeys = new Set(
      (existing?.shades ?? []).map((shade) => normalizeKey(shade.displayFr)),
    )
    const entries: ShadeEntry[] = source.shades
      .filter((shade) => !existingShadeKeys.has(normalizeKey(shade.labelFr)))
      .map((shade) => ({ labelFr: shade.labelFr, labelAr: shade.labelAr, hex: shade.hex }))
    const ignored = source.shades.length - entries.length
    setReuseOpen(false)
    if (entries.length === 0) {
      toastManager.add({ title: t('settings.reuseDuplicates'), type: 'info' })
      return
    }
    let target = existing
    if (!target) {
      const pending: PendingColor = {
        id: crypto.randomUUID(),
        nameFr: source.nameFr,
        nameAr: source.nameAr,
      }
      setPendingColors((current) => [...current, pending])
      target = {
        id: `pending:${pending.id}`,
        pendingId: pending.id,
        nameFr: source.nameFr,
        nameAr: source.nameAr,
        displayFr: source.nameFr,
        displayAr: source.nameAr,
        variants: [],
        shades: [],
      }
    }
    const created = addShades(target, entries)
    if (!created) {
      // Aucune taille à décliner : ne pas annoncer « copié » pour rien (P2-1).
      toastManager.add({ title: t('settings.noSizes'), type: 'error' })
      return
    }
    toastManager.add({
      title:
        entries.length === 1
          ? t('settings.reuseCopiedOne')
          : t('settings.reuseCopied', { n: entries.length }),
      description: ignored > 0 ? t('settings.reuseDuplicates') : undefined,
      type: 'success',
    })
  }

  const save = async () => {
    if (!nameFr.trim() || drafts.length === 0) {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      return
    }
    const firstIssue = issues.list[0]
    if (firstIssue) {
      if (firstIssue.shadeId) setOpenShadeId(firstIssue.shadeId)
      if (firstIssue.focusKey) setFocusKey(firstIssue.focusKey)
      // P1-2 : un blocage sans cible de focus (doublon F2 du garde-fou final)
      // s'affichait nulle part — l'écran était inerte. Le message est visible.
      else toastManager.add({ title: firstIssue.message, type: 'error' })
      return
    }
    const now = new Date().toISOString()
    const nextProduct: Product = {
      id: productId,
      nameFr: nameFr.trim(),
      nameAr: nameAr.trim() || nameFr.trim(),
      family: categoryId,
      emblem,
      pinned: product?.pinned ?? false,
      sortOrder: product?.sortOrder ?? 99,
      createdAt: product?.createdAt ?? now,
      updatedAt: now,
    }
    // Ordre contractuel aplati avant l'écriture (SPEC §1.4) : groupes de
    // tailles, puis couleurs, puis nuances. `isDefault` exactement une fois :
    // la première nuance de la taille ★ (correction R-MAJ-3).
    const flattened = flattenSortOrder(drafts)
    const defaultSize = starredSizeKey ?? (flattened[0] ? sizeKey(flattened[0].sizeLabel) : null)
    const defaultVariant =
      flattened.find((variant) => sizeKey(variant.sizeLabel) === defaultSize) ?? flattened[0]
    const defaultVariantId = defaultVariant?.id ?? null
    const draftIds = new Set(flattened.map((variant) => variant.id))
    const nextVariants: Variant[] = flattened.map((variant) => {
      // Les cinq champs passent par le normaliseur du domaine : trim, `null`
      // quand c'est vide, pastille validée, F1 tout-ou-rien (jamais réécrits).
      const options = optionFields(variant)
      // S1 : la nature d'une variante qui a un historique de stock n'est jamais
      // réécrite, même si un rafraîchissement cloud a divergé pendant l'édition.
      const stored = storedVariantsById.get(variant.id)
      const availability =
        stored && inUseVariantIds.has(variant.id) ? stored.availability : variant.availability
      return {
        ...variant,
        ...options,
        availability,
        productId,
        isDefault: variant.id === defaultVariantId,
        updatedAt: now,
      }
    })
    // P2-3 : une lecture cloud/import arrivée pendant que la fiche est ouverte a
    // pu créer des variantes absentes du brouillon (elles n'existaient pas à
    // l'ouverture). On les réécrit telles quelles pour que `saveProduct` ne les
    // supprime pas et ne pousse aucun `delete` : le brouillon ne fait
    // qu'éditer ce qu'il connaissait.
    if (product) {
      const baseline = baselineVariantIds.current
      const seenKeys = new Set(nextVariants.map((variant) => variantKey(variant)))
      let nextOrder = nextVariants.length
      for (const variant of variants) {
        if (variant.productId !== product.id) continue
        if (baseline.has(variant.id) || draftIds.has(variant.id)) continue
        const key = variantKey(variant)
        if (seenKeys.has(key)) continue
        seenKeys.add(key)
        nextVariants.push({
          ...variant,
          ...optionFields(variant),
          productId: product.id,
          isDefault: false,
          sortOrder: nextOrder++,
          updatedAt: now,
        })
      }
    }

    setSaving(true)
    try {
      await saveProduct(nextProduct, nextVariants)
      toastManager.add({ title: t('toast.saved'), type: 'success' })
      onClose()
    } catch (error) {
      // P3-1 : le garde-fou du dépôt (dup F2) ne doit pas servir de diagnostic
      // unique à toutes les pannes (IndexedDB, quota, vendeur en lecture seule).
      const message = error instanceof Error ? error.message : ''
      toastManager.add(
        message.startsWith('Nuance en double')
          ? {
              title: t('toast.error'),
              description: t('settings.duplicateShade'),
              type: 'error',
            }
          : {
              title: t('toast.error'),
              description: message || undefined,
              type: 'error',
            },
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <DrawerTitle className="text-h3">
              {product ? t('settings.editProduct') : t('settings.addProduct')}
            </DrawerTitle>
            <DrawerClose
              className="grid size-11 place-items-center rounded-full bg-secondary"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>
        <DrawerPanel className="flex flex-col gap-4 px-5 pb-2 pt-0">
          <Field label={t('settings.productNameFr')}>
            <input
              value={nameFr}
              aria-label={t('settings.productNameFr')}
              onChange={(event) => setNameFr(event.target.value)}
              className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.productNameAr')}>
            <input
              value={nameAr}
              aria-label={t('settings.productNameAr')}
              onChange={(event) => setNameAr(event.target.value)}
              dir="rtl"
              lang="ar"
              className="h-11 rounded-xl bg-secondary px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </Field>
          <Field label={t('settings.family')}>
            <div className="grid grid-cols-2 gap-2">
              {categories.map((category) => (
                <Choice
                  key={category.id}
                  active={categoryId === category.id}
                  onClick={() => selectCategory(category.id)}
                >
                  <span className="truncate">{categoryLabel(category, lang)}</span>
                </Choice>
              ))}
            </div>
          </Field>
          <Field label={t('settings.emblem')}>
            <EmblemPicker value={emblem} onChange={selectEmblem} />
          </Field>

          {hasColors && (
            <div className="flex flex-col gap-2" data-editor-model-mode>
              <SectionLabel>{t('settings.saleMode')}</SectionLabel>
              <div className="grid grid-cols-2 gap-2">
                {AVAILABILITIES.map((availability) => (
                  <Choice
                    key={availability}
                    active={modelMode === availability}
                    onClick={() => applyModelMode(availability)}
                  >
                    {t(availability === 'stock' ? 'sell.stock' : 'sell.surCommande')}
                  </Choice>
                ))}
              </div>
              <p className="text-[0.6875rem] leading-snug text-muted-foreground">
                {t('settings.saleModeHint')}
              </p>
              {modeExceptions && (
                <p className="text-[0.6875rem] font-medium leading-snug text-capital">
                  {t('settings.saleModeExceptions')}
                </p>
              )}
            </div>
          )}

          {hasColors ? (
            <div className="flex flex-col gap-2">
              <SectionLabel
                trailing={
                  <span className="text-[0.625rem] font-semibold text-muted-foreground">
                    {sizeCountLabel}
                  </span>
                }
              >
                {t('settings.sizes')}
              </SectionLabel>
              {sizes.map((group, index) => {
                const starred = starredSizeKey === sizeKey(group.sizeLabel)
                const inUse = group.variants.some((variant) => inUseVariantIds.has(variant.id))
                const sizeError = issues.sizeErrors.get(index)
                return (
                  <div
                    // Clé stable par groupe (première variante), pas par libellé :
                    // renommer la taille ne doit pas démonter la ligne ni perdre le
                    // focus à chaque frappe.
                    key={group.variants[0]?.id ?? `size-${index}`}
                    className="flex flex-col gap-1 rounded-xl bg-secondary/60 p-2"
                    data-editor-size={group.sizeLabel}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        ref={registerFocus(`size:${index}`)}
                        value={group.sizeLabel}
                        aria-label={`${t('settings.sizeLabel')} ${index + 1}`}
                        dir="ltr"
                        onChange={(event) => renameSize(group, event.target.value)}
                        placeholder="160×190"
                        className="h-11 min-w-0 flex-1 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <button
                        type="button"
                        onClick={() => starSize(group)}
                        aria-pressed={starred}
                        aria-label={t('settings.defaultSize')}
                        className={cn(
                          'grid size-11 place-items-center rounded-lg text-[0.625rem] font-bold',
                          starred
                            ? 'bg-fayda text-primary-foreground'
                            : 'bg-card text-muted-foreground',
                        )}
                      >
                        {starred ? '★' : '☆'}
                      </button>
                      {sizes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSize(group)}
                          disabled={inUse}
                          className="grid size-11 place-items-center rounded-lg bg-card text-perte disabled:opacity-40"
                          aria-label={`${t('sheet.remove')} ${group.sizeLabel}`}
                        >
                          <XIcon className="size-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {sizeError && (
                      <p role="alert" className="text-[0.6875rem] font-medium text-perte">
                        {sizeError}
                      </p>
                    )}
                    {inUse && (
                      <p className="text-[0.6875rem] font-medium leading-snug text-capital">
                        {t('settings.shadeInUse')}
                      </p>
                    )}
                  </div>
                )
              })}
              {issues.noSizes && (
                <p role="alert" className="text-[0.6875rem] font-medium text-perte">
                  {t('settings.noSizes')}
                </p>
              )}
              {sizeRenameError && (
                <p role="alert" className="text-[0.6875rem] font-medium text-perte">
                  {sizeRenameError}
                </p>
              )}
              <div className="rounded-xl bg-secondary/60 p-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[0.5625rem] font-medium text-muted-foreground">
                      {t('settings.sizeLabel')}
                    </span>
                    <input
                      value={sizeForm.label}
                      dir="ltr"
                      placeholder="160×190"
                      onChange={(event) => {
                        setSizeForm((current) => ({ ...current, label: event.target.value }))
                        setSizeFormError(null)
                      }}
                      className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[0.5625rem] font-medium text-muted-foreground">
                      {t('settings.sellPrice')}
                    </span>
                    <input
                      value={sizeForm.price}
                      inputMode="numeric"
                      onChange={(event) => {
                        setSizeForm((current) => ({ ...current, price: event.target.value }))
                        setSizeFormError(null)
                      }}
                      className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[0.5625rem] font-medium text-muted-foreground">
                      {t('settings.costPrice')}
                    </span>
                    <input
                      value={sizeForm.cost}
                      placeholder={t('settings.costToDefine')}
                      inputMode="numeric"
                      onChange={(event) => {
                        setSizeForm((current) => ({ ...current, cost: event.target.value }))
                        setSizeFormError(null)
                      }}
                      className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                </div>
                {sizeFormError && (
                  <p role="alert" className="mt-1 text-[0.6875rem] font-medium text-perte">
                    {sizeFormError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={addSize}
                  className="mt-2 h-11 w-full rounded-lg bg-card text-caption font-semibold"
                >
                  + {t('settings.addVariant')}
                </button>
                <p className="mt-1 text-[0.6875rem] leading-snug text-muted-foreground">
                  {t('settings.sizePriceHint')}
                </p>
              </div>
            </div>
          ) : (
            <Field label={t('settings.variants')}>
              <div className="flex flex-col gap-2">
                {drafts.map((variant, index) => {
                  const inUse = inUseVariantIds.has(variant.id)
                  const legacySizeError = issues.legacySizeErrors.get(index)
                  return (
                    <div key={variant.id} className="rounded-xl bg-secondary/60 p-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          ref={registerFocus(`legacy-size:${index}`)}
                          value={variant.sizeLabel}
                          aria-label={`${t('settings.variants')} ${index + 1}`}
                          dir="ltr"
                          onChange={(event) => renameLegacySize(index, event.target.value)}
                          className="h-9 min-w-0 flex-1 rounded-lg bg-card px-2 text-caption font-semibold outline-none"
                          placeholder="160×190"
                        />
                        <button
                          type="button"
                          onClick={() => markDefault(variant.id, sizeKey(variant.sizeLabel))}
                          aria-pressed={variant.isDefault}
                          aria-label={t('settings.defaultSize')}
                          className={cn(
                            'grid size-11 place-items-center rounded-lg text-[0.625rem] font-bold',
                            variant.isDefault
                              ? 'bg-fayda text-primary-foreground'
                              : 'bg-card text-muted-foreground',
                          )}
                        >
                          {variant.isDefault ? '★' : '☆'}
                        </button>
                        {drafts.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setDrafts((current) =>
                                current.filter((_, itemIndex) => itemIndex !== index),
                              )
                            }
                            disabled={inUse}
                            className="grid size-11 place-items-center rounded-lg bg-card text-perte disabled:opacity-40"
                            aria-label={t('sheet.remove')}
                          >
                            <XIcon className="size-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      {legacySizeError && (
                        <p role="alert" className="mt-1 text-[0.6875rem] font-medium text-perte">
                          {legacySizeError}
                        </p>
                      )}
                      {inUse && (
                        <p className="mt-1 text-[0.6875rem] font-medium leading-snug text-capital">
                          {t('settings.shadeInUse')}
                        </p>
                      )}
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[0.5625rem] font-medium text-muted-foreground">
                            {t('settings.sellPrice')}
                          </span>
                          <input
                            value={variant.sellPriceDa || ''}
                            aria-label={`${t('settings.sellPrice')} ${variant.sizeLabel}`}
                            onChange={(event) =>
                              setDrafts((current) =>
                                current.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? { ...item, sellPriceDa: parseInteger(event.target.value) }
                                    : item,
                                ),
                              )
                            }
                            inputMode="numeric"
                            className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[0.5625rem] font-medium text-muted-foreground">
                            {t('settings.costPrice')}
                          </span>
                          <input
                            value={variant.costPriceDa ?? ''}
                            aria-label={`${t('settings.costPrice')} ${variant.sizeLabel}`}
                            placeholder={t('settings.costToDefine')}
                            onChange={(event) =>
                              setDrafts((current) =>
                                current.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? {
                                        ...item,
                                        costPriceDa:
                                          event.target.value === ''
                                            ? null
                                            : parseInteger(event.target.value),
                                      }
                                    : item,
                                ),
                              )
                            }
                            inputMode="numeric"
                            className="h-11 rounded-lg bg-card px-2 text-caption font-semibold tabular-nums outline-none"
                          />
                        </label>
                      </div>
                      <div className="mt-2 flex gap-2">
                        {AVAILABILITIES.map((availability) => (
                          <button
                            key={availability}
                            type="button"
                            onClick={() =>
                              setDrafts((current) =>
                                current.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, availability } : item,
                                ),
                              )
                            }
                            disabled={inUse}
                            aria-pressed={variant.availability === availability}
                            className={cn(
                              'h-8 flex-1 rounded-lg text-[0.625rem] font-semibold disabled:opacity-40',
                              variant.availability === availability
                                ? 'bg-foreground text-background'
                                : 'bg-card text-muted-foreground',
                            )}
                          >
                            {t(availability === 'stock' ? 'sell.stock' : 'sell.surCommande')}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
                <button
                  type="button"
                  onClick={() =>
                    setDrafts((current) => [
                      ...current,
                      {
                        id: crypto.randomUUID(),
                        productId: '',
                        sizeLabel: '',
                        sellPriceDa: 0,
                        costPriceDa: null,
                        availability: 'stock',
                        isDefault: false,
                        sortOrder: current.length,
                        updatedAt: new Date().toISOString(),
                      },
                    ])
                  }
                  className="h-11 rounded-xl bg-secondary text-caption font-semibold"
                >
                  + {t('settings.addVariant')}
                </button>
              </div>
            </Field>
          )}

          <div className="flex flex-col gap-2">
            <SectionLabel
              trailing={
                colors.length > 0 ? (
                  <span className="text-[0.625rem] font-semibold text-muted-foreground">
                    {colorCountLabel}
                  </span>
                ) : undefined
              }
            >
              {t('settings.colors')}
            </SectionLabel>
            {hasColors ? (
              <p className="text-[0.6875rem] leading-snug text-muted-foreground">
                {t('settings.colorsHint')}
              </p>
            ) : (
              <p className="text-caption text-muted-foreground">{t('settings.noColors')}</p>
            )}
            {showFirstColorNotice && (
              <p className="rounded-xl bg-capital-soft px-3 py-2 text-[0.6875rem] font-medium leading-snug text-capital">
                {t('settings.firstColorKeepsStock')}
              </p>
            )}
            {colors.map((color) => (
              <ColorCard
                key={color.id}
                color={color}
                sizes={sizes}
                modelMode={modelMode}
                colorError={issues.colorErrors.get(color.id) ?? null}
                shadeErrors={issues.shadeErrors}
                openShadeId={openShadeId}
                confirmRemove={confirmRemoveColor === color.id}
                inUseVariantIds={inUseVariantIds}
                registerFocus={registerFocus}
                onToggleShade={toggleShade}
                onNameChange={changeColorName}
                onShadeNameChange={changeShadeName}
                onShadeHexChange={changeShadeHex}
                onVariantChange={patchVariant}
                onAddShades={addShades}
                onRemoveShade={removeShade}
                onRequestRemove={requestRemoveColor}
                onCancelRemove={cancelRemoveColor}
                onRemove={removeColor}
              />
            ))}

            {reuseOpen ? (
              <div className="flex flex-col gap-2 rounded-xl bg-card p-2.5">
                <SectionLabel>{t('settings.reuseColor')}</SectionLabel>
                {reuseSources.length === 0 ? (
                  <p className="text-caption text-muted-foreground">{t('settings.reuseEmpty')}</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {reuseSources.map((source) => (
                      <button
                        key={normalizeKey(source.nameFr)}
                        type="button"
                        data-editor-reuse-row={source.nameFr}
                        onClick={() => reuseColor(source)}
                        className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-secondary/60 px-3 text-start"
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="flex min-w-0 items-baseline gap-1.5">
                            <span className="truncate text-caption font-semibold">
                              {source.nameFr}
                            </span>
                            {source.nameAr && (
                              <span
                                className="truncate text-[0.6875rem] font-arabic text-muted-foreground"
                                dir="rtl"
                                lang="ar"
                              >
                                {source.nameAr}
                              </span>
                            )}
                          </span>
                          <span className="truncate text-[0.625rem] text-muted-foreground">
                            {source.shades.map((shade) => shade.labelFr).join(' · ')}
                          </span>
                        </span>
                        <span className="shrink-0 text-[0.625rem] text-muted-foreground">
                          {source.shades.length === 1
                            ? t('common.shadeCountOne')
                            : t('common.shadeCount', { n: source.shades.length })}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setReuseOpen(false)}
                  className="h-11 rounded-lg bg-secondary text-caption font-semibold"
                >
                  {t('common.cancel')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setReuseOpen(true)}
                className="h-11 rounded-xl bg-card text-caption font-semibold"
              >
                {t('settings.reuseColor')}
              </button>
            )}

            {addingColor ? (
              <div
                data-editor-color-form
                className="flex flex-col gap-2 rounded-xl bg-secondary/60 p-2.5"
              >
                <Field label={t('settings.colorName')}>
                  <input
                    autoFocus
                    value={newColor.fr}
                    aria-label={t('settings.colorName')}
                    maxLength={OPTION_TEXT_MAX_LENGTH}
                    onChange={(event) => {
                      setNewColor((current) => ({ ...current, fr: event.target.value }))
                      setNewColorError(null)
                    }}
                    className="h-11 rounded-lg bg-card px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </Field>
                <Field label={t('settings.colorNameAr')}>
                  <input
                    value={newColor.ar}
                    aria-label={t('settings.colorNameAr')}
                    maxLength={OPTION_TEXT_MAX_LENGTH}
                    dir="rtl"
                    lang="ar"
                    onChange={(event) => {
                      setNewColor((current) => ({ ...current, ar: event.target.value }))
                      setNewColorError(null)
                    }}
                    className="h-11 rounded-lg bg-card px-3 text-body font-arabic outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </Field>
                {newColorError && (
                  <p role="alert" className="text-[0.6875rem] font-medium text-perte">
                    {newColorError}
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingColor(false)}
                    className="h-11 flex-1 rounded-lg bg-card text-caption font-semibold"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={submitColor}
                    className="h-11 flex-1 rounded-lg bg-foreground text-caption font-semibold text-background"
                  >
                    {t('common.add')}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={openColorForm}
                className="h-11 rounded-xl bg-secondary text-caption font-semibold"
              >
                + {t('settings.addColor')}
              </button>
            )}
          </div>

          {product && (
            <div className="flex flex-col gap-2">
              {modelInUse ? (
                // P2-4 : une variante a un historique de stock. Le registre n'a
                // pas de clé étrangère : supprimer le modèle rendrait ses
                // mouvements invisibles (ni fiche, ni stock). Même garde que la
                // suppression d'une nuance, avec la copie existante.
                <>
                  <button
                    type="button"
                    disabled
                    aria-describedby="product-editor-delete-locked"
                    className="h-11 rounded-xl bg-perte-soft text-caption font-semibold text-perte disabled:opacity-40"
                  >
                    {t('settings.deleteProduct')}
                  </button>
                  <p
                    id="product-editor-delete-locked"
                    className="text-[0.6875rem] font-medium leading-snug text-capital"
                  >
                    {t('settings.shadeInUse')}
                  </p>
                </>
              ) : confirmDelete ? (
                <div className="flex flex-col gap-2 rounded-xl bg-perte-soft p-3">
                  <p className="text-caption font-semibold text-perte">
                    {t('settings.deleteConfirm', {
                      name: lang === 'ar' ? product.nameAr : product.nameFr,
                    })}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="h-11 flex-1 rounded-lg bg-card text-caption font-semibold"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void deleteProduct(product.id).then(() => {
                          toastManager.add({ title: t('toast.deleted'), type: 'info' })
                          onClose()
                        })
                      }}
                      className="h-11 flex-1 rounded-lg bg-perte text-caption font-semibold text-white"
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="h-11 rounded-xl bg-perte-soft text-caption font-semibold text-perte"
                >
                  {t('settings.deleteProduct')}
                </button>
              )}
            </div>
          )}
        </DrawerPanel>
        <DrawerFooter className="px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            data-editor-save
            onClick={() => void save()}
            disabled={saving}
            className="h-12 w-full rounded-xl bg-primary text-caption font-semibold text-primary-foreground disabled:opacity-60"
          >
            {t('settings.saveProduct')}
          </button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}
