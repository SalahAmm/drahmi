import { AnimatePresence, motion } from 'motion/react'
import { MinusIcon, PlusIcon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { FilterTabs, Numpad, SectionLabel, type FilterOption } from '@/components/controls'
import { ProductEmblem } from '@/components/brand'
import { resolveCategories, resolveProductCategory } from '@/domain/categories'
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
import {
  digitsToAmount,
  formatDa,
  formatDual,
  formatNumber,
  formatPct,
  marginTone,
} from '@/domain/money'
import { buildSaleViews, canVoidSale } from '@/domain/metrics'
import {
  clearedOptionFields,
  hasOptions,
  lineVariantLabel,
  optionSnapshotOf,
  type OptionFields,
} from '@/domain/options'
import { STOCK_IDS, type StockIndex } from '@/domain/stock'
import { shelfQtyOf } from '@/domain/stock-view'
import type {
  CategoryId,
  Emblem,
  NewSaleInput,
  NewSaleLineInput,
  StockId,
  Variant,
} from '@/domain/types'
import { useI18n } from '@/i18n'
import { isVendeur } from '@/lib/role'
import { readStockSource, rememberStockSource } from '@/lib/stock-source'
import { cn } from '@/lib/utils'
import { useStockIndex } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { hasPickerChoices } from './option-picker'
import { OptionPicker } from './OptionPicker'

/**
 * A line being sold. A catalogue line keeps its **own** size and colours (the
 * five option snapshots), so line 2 can be « Bleu Nuit » while line 1 stays
 * « Beige Lin » — and the active-line picker only ever edits that line.
 */
interface DraftLine extends OptionFields {
  key: string
  productId: string | null
  variantId: string | null
  nameFr: string
  nameAr: string
  emblem: Emblem
  categoryId: CategoryId
  sizeLabel: string
  catalogUnitDa: number
  costDa: number | null
  qty: number
  customName: string
  /** ADR 0014: nature choisie pour cette ligne (défaut = variante). */
  nature: 'stock' | 'commande'
  /** Note libre de la ligne (couleur voulue, remarque). */
  lineNote: string
}

const MOTIFS = [
  { id: 'destockage', key: 'motif.destockage' },
  { id: 'expo', key: 'motif.expo' },
  { id: 'fidele', key: 'motif.fidele' },
  { id: 'autre', key: 'motif.autre' },
] as const

/** Where the pieces of this sale come from: always one of the two reserves. */
type StockSource = StockId

function roundToThousand(value: number): number {
  return Math.max(0, Math.round(value / 1000) * 1000)
}

/**
 * Owner-only pieces per reserve for the lines being sold.
 *
 * A number is shown only when **every** stock line of the sale is counted in
 * that reserve: a partial sum would look like it covers an unknown size. The
 * vendeur never reaches this function.
 */
function countsForLines(
  index: StockIndex,
  lines: readonly DraftLine[],
  variantById: ReadonlyMap<string, Variant>,
): Record<StockId, number | null> {
  const counts: Record<StockId, number | null> = { stock1: null, stock2: null }
  // ADR 0014: only lines sold FROM the shelf count. A shelf holds a variant
  // once, however many lines sell it.
  const shelfLines = lines.filter((line) => line.nature === 'stock')
  if (shelfLines.length === 0) return counts
  const variantIds = new Set<string>()
  for (const line of shelfLines) {
    if (!line.variantId) return counts
    variantIds.add(line.variantId)
  }
  for (const stockId of STOCK_IDS) {
    let total = 0
    let complete = true
    for (const variantId of variantIds) {
      const variant = variantById.get(variantId)
      if (!variant) {
        complete = false
        break
      }
      const shelf = shelfQtyOf(index.movements, variantId, stockId, variant.availability)
      if (!shelf.counted) {
        complete = false
        break
      }
      total += shelf.qty
    }
    if (complete) counts[stockId] = total
  }
  return counts
}

export function SaleSheet({
  open,
  productId,
  custom,
  onClose,
  lang,
}: {
  open: boolean
  productId: string | null
  custom: boolean
  onClose: () => void
  lang: 'fr' | 'ar'
}) {
  const { t } = useI18n()
  const createSale = useAppStore((state) => state.createSale)
  const products = useAppStore((state) => state.products)
  const variants = useAppStore((state) => state.variants)
  const stockIndex = useStockIndex()
  /** The linked shop's employee never sees a purchase price or a Fayda. */
  const vendeur = isVendeur()

  const [lines, setLines] = useState<DraftLine[]>([])
  /** Key of the line the size rail edits; every added product has its own. */
  const [activeLineKey, setActiveLineKey] = useState<string | null>(null)
  /**
   * The only editable money state of the sale: the **negotiated difference**
   * (`total − catalogue`, negative for a discount). The total itself is derived
   * below, so a size or colour change moves the amount by the line's own price
   * difference and the negotiation survives, even across the floor at zero.
   */
  const [negotiatedDa, setNegotiatedDa] = useState(0)
  const [mode, setMode] = useState<'cash' | 'avance'>('cash')
  const [avanceDa, setAvanceDa] = useState(0)
  const [clientName, setClientName] = useState('')
  const [clientPhone, setClientPhone] = useState('')
  const [keypad, setKeypad] = useState<'total' | 'avance' | null>(null)
  const [buffer, setBuffer] = useState<string | null>(null)
  const [lossArmed, setLossArmed] = useState(false)
  const [motif, setMotif] = useState<string | null>(null)
  const [holding, setHolding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [costPad, setCostPad] = useState(false)
  const [costDigits, setCostDigits] = useState<string | null>(null)
  const [stockSource, setStockSource] = useState<StockSource>(() => readStockSource())
  const holdTimer = useRef<number | null>(null)
  const wasOpen = useRef(false)
  /** Anchor of the inline picker, used to scroll the panel back to it. */
  const pickerRef = useRef<HTMLDivElement | null>(null)
  // `saving` is not synchronous: the ref stops a same-frame double submit
  // (hold timer and keyboard/pointer activation racing each other).
  const submitting = useRef(false)

  const product = products.find((item) => item.id === productId) ?? null
  /**
   * The line the size rail edits. It starts on the first line and follows the
   * row the operator taps; each line keeps its own variant, price and cost, so
   * changing line 2 never touches line 1.
   */
  const activeLine = lines.find((line) => line.key === activeLineKey) ?? lines[0] ?? null
  const activeProductId = activeLine?.productId ?? null
  const activeLineVariants = useMemo(
    () =>
      activeProductId == null
        ? []
        : [...variants]
            .filter((variant) => variant.productId === activeProductId)
            .sort((a, b) => a.sortOrder - b.sortOrder),
    [variants, activeProductId],
  )
  const selectedVariant = activeLine?.variantId
    ? activeLineVariants.find((variant) => variant.id === activeLine.variantId)
    : undefined
  /** The model named in the size section, so a 2-line cart is never ambiguous. */
  const activeLineName = activeLine ? (lang === 'ar' ? activeLine.nameAr : activeLine.nameFr) : ''
  /**
   * Nothing to choose for a model with one size and no colour: the picker (and
   * its section label) do not exist at all, exactly as before V4 (R7 legacy).
   */
  const resolverVisible = useMemo(
    () => !custom && hasPickerChoices(activeLineVariants, activeLine?.variantId ?? null),
    [custom, activeLineVariants, activeLine?.variantId],
  )

  const variantById = useMemo(
    () => new Map(variants.map((variant) => [variant.id, variant])),
    [variants],
  )

  /**
   * A catalogue line whose variant left the catalogue (catalogue sync, linked
   * shop refresh, deletion while the sheet is open). It must never be submitted:
   * the ticket would leave the shared stock untouched. The CTA stays off and
   * `submit` refuses, so no ghost sale can be written (UX-SPEC §3.6).
   */
  const staleCatalogueLine = lines.find(
    (line) =>
      line.productId != null && (line.variantId == null || !variantById.has(line.variantId)),
  )
  /** Nothing sellable under the picker: an empty cart or a model with no size. */
  const noSellableLine = !custom && (activeLine == null || activeLineVariants.length === 0)

  /**
   * The cart split by nature. A catalogue line is a real variant of the
   * catalogue; a free sale has no variant and consumes no stock. `onlyOrderLines`
   * picks the made-to-order hint, `hasOrderLine` asks for the buyer card.
   */
  const catalogueLines = useMemo(
    () => lines.filter((line) => line.variantId != null && variantById.has(line.variantId)),
    [lines, variantById],
  )
  /** A cart made only of made-to-order beds is a set of pending orders. */
  const onlyOrderLines = useMemo(
    () => catalogueLines.length > 0 && catalogueLines.every((line) => line.nature === 'commande'),
    [catalogueLines],
  )
  /** At least one line sold as a pending order: buyer name/phone belong here. */
  const hasOrderLine = useMemo(
    () => catalogueLines.some((line) => line.nature === 'commande'),
    [catalogueLines],
  )

  const stockSourceOptions = useMemo<FilterOption<StockSource>[]>(() => {
    if (catalogueLines.length === 0) return []
    // A count only makes sense for lines sold from the shelf (ADR 0014):
    // shelf lines add shelf pieces, order lines add a work queue — never
    // mixed into one number. The linked shop's employee never sees a quantity.
    const counts = vendeur ? null : countsForLines(stockIndex, catalogueLines, variantById)
    const options: FilterOption<StockSource>[] = []
    for (const stockId of STOCK_IDS) {
      const option: FilterOption<StockSource> = {
        value: stockId,
        label: t(stockId === 'stock1' ? 'stock.tab1' : 'stock.tab2'),
      }
      const count = counts?.[stockId]
      if (count != null) option.count = count
      options.push(option)
    }
    return options
  }, [vendeur, stockIndex, catalogueLines, variantById, t])

  useEffect(() => {
    if (!open) {
      wasOpen.current = false
      return
    }
    if (wasOpen.current) return
    wasOpen.current = true

    const state = useAppStore.getState()
    if (custom) {
      const draft: DraftLine = {
        key: 'custom',
        productId: null,
        variantId: null,
        nameFr: '',
        nameAr: '',
        emblem: 'custom',
        categoryId: 'autre',
        sizeLabel: '',
        catalogUnitDa: 0,
        costDa: null,
        qty: 1,
        customName: '',
        nature: 'stock',
        lineNote: '',
      }
      setLines([draft])
      setActiveLineKey(draft.key)
      setNegotiatedDa(0)
      setKeypad('total')
      setBuffer(null)
      setStockSource(readStockSource())
    } else {
      const found = state.products.find((item) => item.id === productId)
      const owned = state.variants
        .filter((variant) => variant.productId === productId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
      const preferred = owned.find((variant) => variant.isDefault) ?? owned[0]
      if (found && preferred) {
        const draft = draftFromVariant(
          found.id,
          found.nameFr,
          found.nameAr,
          found.emblem,
          // A product whose category was removed still gets a valid snapshot.
          resolveProductCategory(found, resolveCategories(state.settings)),
          preferred,
        )
        setLines([draft])
        setActiveLineKey(draft.key)
        // The sheet opens on the catalogue price: no negotiation yet.
        setNegotiatedDa(0)
      } else {
        setLines([])
        setActiveLineKey(null)
        setNegotiatedDa(0)
      }
      // The picker starts on the reserve used last, whatever the size: it is
      // always visible and never forced.
      setStockSource(readStockSource())
      setKeypad(null)
      setBuffer(null)
    }
    setMode('cash')
    setAvanceDa(0)
    setClientName('')
    setClientPhone('')
    setLossArmed(false)
    setMotif(null)
    setPickerOpen(false)
    setCostPad(false)
    setCostDigits(null)
    setSaving(false)
    submitting.current = false
    setHolding(false)
  }, [open, productId, custom])

  /**
   * The picker lives at the top of the scrolling panel; opening it from the
   * fixed header must bring it into view even when the operator had scrolled
   * down (a coloured model adds ~600 px of panel).
   */
  useEffect(() => {
    if (!pickerOpen) return
    const viewport = pickerRef.current?.closest('[data-slot="scroll-area-viewport"]')
    if (viewport instanceof HTMLElement) viewport.scrollTop = 0
  }, [pickerOpen])

  const catalogTotal = lines.reduce((sum, line) => sum + line.catalogUnitDa * line.qty, 0)
  /**
   * The amount due is **derived** from the catalogue sum and the negotiation,
   * floored at zero: a size/colour change therefore moves it by that line's own
   * price difference, and the discount is preserved instead of being recomputed
   * from the catalogue (UX-SPEC §3.7, BRIEF §4.1). Never a second source of truth.
   */
  const totalDa = Math.max(0, catalogTotal + negotiatedDa)
  const costKnown = lines.every((line) => line.costDa != null)
  const totalCost = lines.reduce((sum, line) => sum + (line.costDa ?? 0) * line.qty, 0)
  const marginDa = costKnown ? totalDa - totalCost : null
  const marginPct = marginDa != null && totalDa > 0 ? (marginDa / totalDa) * 100 : 0
  const tone = marginDa == null ? 'pending' : marginTone(marginDa, totalDa)
  // A free sale has no catalogue price: its whole amount is not a surcharge.
  const discount = custom ? 0 : catalogTotal - totalDa
  const reste = Math.max(0, totalDa - avanceDa)
  const isLoss = marginDa != null && marginDa < 0
  /** Purchase price of the free-sale line, edited live by the cost pad. */
  const customCostDa = lines[0]?.costDa ?? null

  useEffect(() => {
    if (mode === 'avance') {
      setAvanceDa((current) =>
        Math.min(totalDa, current === 0 ? roundToThousand(totalDa * 0.5) : current),
      )
    }
  }, [mode, totalDa])

  const changeVariant = useCallback(
    (variant: Variant) => {
      if (!activeLine) return
      const lineKey = activeLine.key
      // The five snapshots are replaced in one gesture: a line moving to a
      // colourless size must forget its old shade (keys present at `null`).
      const options = { ...clearedOptionFields(), ...optionSnapshotOf(variant) }
      setLines((current) =>
        current.map((line) =>
          line.key === lineKey
            ? {
                ...line,
                variantId: variant.id,
                sizeLabel: variant.sizeLabel,
                ...options,
                catalogUnitDa: variant.sellPriceDa,
                costDa: variant.costPriceDa,
                // ADR 0014: changer de taille/nuance réinitialise la nature au
                // défaut de la nouvelle variante (la note, elle, reste).
                nature: variant.availability,
              }
            : line,
        ),
      )
      // The derived total follows this line's new catalogue price while the
      // negotiated difference is untouched, so the discount and every other line
      // stay exactly as negotiated.
      setBuffer(null)
      setLossArmed(false)
      setMotif(null)
    },
    [activeLine],
  )

  /**
   * A variant can disappear between opening the sheet and tapping it (catalogue
   * sync, linked shop). Re-resolve on the model's default variant and move the
   * total by the same price difference: a `variantId` absent from the catalogue
   * is never submitted (UX-SPEC §3.6).
   */
  useEffect(() => {
    if (!activeLine || activeLine.productId == null) return
    if (activeLineVariants.length === 0 || selectedVariant) return
    const fallback =
      activeLineVariants.find((variant) => variant.isDefault) ?? activeLineVariants[0]
    if (fallback) changeVariant(fallback)
  }, [activeLine, activeLineVariants, selectedVariant, changeVariant])

  const chooseStockSource = (next: StockSource) => {
    setStockSource(next)
    // The picker is a per-device habit: remembering it makes the next sale one
    // tap shorter, and a deliberate tap can always change it.
    rememberStockSource(next)
  }

  const addItem = (nextProductId: string) => {
    const state = useAppStore.getState()
    const found = state.products.find((item) => item.id === nextProductId)
    const owned = state.variants
      .filter((variant) => variant.productId === nextProductId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
    const preferred = owned.find((variant) => variant.isDefault) ?? owned[0]
    if (!found || !preferred) return
    const draft = draftFromVariant(
      found.id,
      found.nameFr,
      found.nameAr,
      found.emblem,
      resolveProductCategory(found, resolveCategories(state.settings)),
      preferred,
    )
    setLines([...lines, draft])
    // The product just added is the one being sized: no second tap needed.
    setActiveLineKey(draft.key)
    // The derived total takes the new line's catalogue price in; the keypad
    // enters a fresh amount instead of appending to the previous one.
    setBuffer(null)
    setPickerOpen(false)
    setLossArmed(false)
    setMotif(null)
  }

  const removeLine = (key: string) => {
    const next = lines.filter((line) => line.key !== key)
    if (next.length === 0) return
    setLines(next)
    // Removing the line being edited hands the size rail to the first remaining
    // one, so the section always names a line that exists.
    if (key === activeLine?.key) setActiveLineKey(next[0]?.key ?? null)
    // The derived total drops this line's catalogue value and keeps the
    // negotiated difference: removing an item can never raise what is due
    // (`max(0, total − removed catalogue value)`), and the keypad restarts.
    setBuffer(null)
    setLossArmed(false)
    setMotif(null)
  }

  const stepper = (delta: number) => {
    // The stepper acts on the visible total, never on the hidden negotiation;
    // the functional update keeps rapid taps compounding when they share a batch.
    setNegotiatedDa((current) => {
      const total = Math.max(0, catalogTotal + current)
      return Math.max(0, total + delta) - catalogTotal
    })
    setBuffer(null)
    setLossArmed(false)
    setMotif(null)
  }

  const onDigit = (digit: string) => {
    if (keypad === 'avance') {
      const nextBuffer = buffer === null ? digit : buffer + digit
      setBuffer(nextBuffer)
      const value = Math.min(totalDa, digitsToAmount(nextBuffer))
      setAvanceDa(value)
      return
    }
    const nextBuffer = buffer === null ? digit : buffer + digit
    if (nextBuffer.length > 8) return
    setBuffer(nextBuffer)
    setNegotiatedDa(digitsToAmount(nextBuffer) - catalogTotal)
    setLossArmed(false)
    setMotif(null)
  }

  const onBackspace = () => {
    if (keypad === 'avance') {
      const next = (buffer ?? String(avanceDa)).slice(0, -1)
      setBuffer(next)
      setAvanceDa(Math.min(totalDa, digitsToAmount(next)))
      return
    }
    const next = (buffer ?? String(totalDa)).slice(0, -1)
    setBuffer(next)
    setNegotiatedDa(digitsToAmount(next) - catalogTotal)
    setLossArmed(false)
    setMotif(null)
  }

  const setDraftCost = (value: number | null) => {
    setLines((current) =>
      current.map((line, index) => (index === 0 ? { ...line, costDa: value } : line)),
    )
  }

  const toggleCostPad = () => {
    const next = !costPad
    setCostPad(next)
    if (next) {
      // Only one number pad at a time: the sale price pad yields to the cost pad.
      setKeypad(null)
      setCostDigits(null)
    }
  }

  const onCostDigit = (digit: string) => {
    const next = costDigits === null ? digit : costDigits + digit
    if (next.length > 8) return
    setCostDigits(next)
    setDraftCost(digitsToAmount(next))
  }

  const onCostBackspace = () => {
    const currentCost = lines[0]?.costDa
    const source = costDigits ?? (currentCost != null ? String(currentCost) : '')
    const next = source.slice(0, -1)
    setCostDigits(next)
    // An emptied cost is unknown again, never a zero-cost sale.
    setDraftCost(next === '' ? null : digitsToAmount(next))
  }

  const chooseCost = (value: number | null) => {
    setDraftCost(value)
    setCostPad(false)
    setCostDigits(null)
  }

  const submit = async () => {
    if (submitting.current || saving) return
    // A catalogue line whose variant is no longer in the catalogue would be
    // written with a dead `variantId` and no stock impact: refuse it, whatever
    // the CTA state (UX-SPEC §3.6, état 14). The catalogue is resolved **live**,
    // because a hold timer can fire long after the render that started it.
    const liveVariantById = new Map(
      useAppStore.getState().variants.map((variant) => [variant.id, variant]),
    )
    const deadCatalogueLine = lines.some(
      (line) =>
        line.productId != null && (line.variantId == null || !liveVariantById.has(line.variantId)),
    )
    if (deadCatalogueLine) {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      return
    }
    if (totalDa <= 0) {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      return
    }
    if (isLoss && (!lossArmed || !motif)) return
    submitting.current = true
    setSaving(true)

    const paymentDa = mode === 'avance' ? Math.min(totalDa, Math.max(0, avanceDa)) : totalDa
    const weights = lines.map((line) => line.catalogUnitDa * line.qty)
    const weightTotal = weights.reduce((sum, value) => sum + value, 0)
    let allocated = 0

    const saleLines: NewSaleLineInput[] = lines.map((line, index) => {
      const gross = line.catalogUnitDa * line.qty
      let net: number
      if (weightTotal > 0) {
        net =
          index === lines.length - 1
            ? totalDa - allocated
            : Math.round((totalDa * (weights[index] ?? 0)) / weightTotal)
      } else {
        net = totalDa
      }
      allocated += net
      const isCustom = line.productId == null
      const variant = line.variantId ? variantById.get(line.variantId) : undefined
      // Every catalogue line carries the reserve it belongs to: the repository
      // decides from the variant whether it leaves pieces (`vente`) or enters
      // the pending orders (`commande`). A free sale consumes nothing.
      const stockIdForLine: StockId | null = line.variantId && variant ? stockSource : null
      return {
        productId: line.productId,
        variantId: line.variantId,
        nameFr: isCustom ? line.customName || 'Vente libre' : line.nameFr,
        nameAr: isCustom ? line.customName || 'بيع حر' : line.nameAr,
        emblem: line.emblem,
        sizeLabel: line.sizeLabel,
        unitPriceDa: isCustom ? totalDa : line.catalogUnitDa,
        discountDa: isCustom ? 0 : gross - net,
        costDa: line.costDa,
        qty: line.qty,
        categoryId: line.categoryId,
        stockId: stockIdForLine,
        // ADR 0014: nature choisie au comptoir + note libre de la ligne.
        ...(line.variantId ? { saleNature: line.nature } : {}),
        ...(line.variantId && line.lineNote.trim() ? { lineNote: line.lineNote.trim() } : {}),
        // The ticket keeps the shade it was sold in: the five snapshots are
        // copied, never rebuilt by hand (`{}` for a colourless line, so its
        // historical cloud payload does not change).
        ...optionSnapshotOf(line),
      }
    })

    const input: NewSaleInput = {
      lines: saleLines,
      // An avance or a bed needs a name to be called back; both stay optional so
      // a sale is never blocked by an empty field.
      clientName:
        (mode === 'avance' || hasOrderLine) && clientName.trim() ? clientName.trim() : null,
      clientPhone:
        (mode === 'avance' || hasOrderLine) && clientPhone.trim() ? clientPhone.trim() : null,
      note: isLoss ? (motif ?? null) : null,
      // A bed sale is a pending order from the moment it is sold, whatever the
      // payment: cash or avance, the stock has an order to deliver and the
      // Journal must show it as a commande.
      orderState: hasOrderLine || (mode === 'avance' && paymentDa < totalDa) ? 'ordered' : null,
      deliveryDate: null,
      paymentDa,
      paymentKind: mode === 'avance' && paymentDa < totalDa ? 'avance' : 'total',
    }

    try {
      const saleId = await createSale(input)
      const state = useAppStore.getState()
      const created = buildSaleViews(state.sales, state.lines, state.payments).find(
        (view) => view.sale.id === saleId,
      )
      if (created && canVoidSale(created)) {
        // "Annuler la vente" is a data-entry correction, never a refund: the
        // sale is voided traceably, with no cash movement, and can be restored.
        toastManager.add({
          title: t('toast.saleSaved'),
          type: 'success',
          timeout: 5000,
          actionProps: {
            children: t('toast.undo'),
            onClick: () => {
              void useAppStore
                .getState()
                .voidMistakenSale(saleId)
                .then(() => {
                  toastManager.add({ title: t('insights.deleted'), type: 'info' })
                })
                .catch(() => {
                  // The sale may have become undeletable meanwhile (a loss):
                  // report it instead of writing a fake refund movement.
                  toastManager.add({ title: t('toast.error'), type: 'error' })
                })
            },
          },
        })
      } else {
        // A loss keeps the Journal refund flow: no deletion action is offered.
        toastManager.add({ title: t('toast.saleSaved'), type: 'success', timeout: 5000 })
      }
      onClose()
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      submitting.current = false
      setSaving(false)
    }
  }

  const startHold = () => {
    if (!isLoss || !lossArmed || !motif) return
    setHolding(true)
    holdTimer.current = window.setTimeout(() => {
      setHolding(false)
      void submit()
    }, 700)
  }

  const cancelHold = () => {
    if (holdTimer.current != null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
    setHolding(false)
  }

  useEffect(() => {
    return () => {
      if (holdTimer.current != null) window.clearTimeout(holdTimer.current)
    }
  }, [])

  const onMainPress = () => {
    if (isLoss) {
      if (!lossArmed) setLossArmed(true)
      return
    }
    void submit()
  }

  const priceDual = formatDual(totalDa, 'da', { da: t('money.da'), m: t('money.m') })
  const productName = product ? (lang === 'ar' ? product.nameAr : product.nameFr) : ''
  /** The header names the **active** model: with two lines it is never ambiguous. */
  const title = custom ? t('sell.custom') : activeLine ? activeLineName : productName
  const activeLineIndex = activeLine ? lines.findIndex((line) => line.key === activeLine.key) : -1
  const activeVariantText = activeLine ? lineVariantLabel(activeLine, lang) : ''
  // `Ligne n sur m` only when the cart holds more than one line; the variant
  // text is the anti-wrong-colour guard and is never truncated (UX-SPEC §3.2).
  const lineOfPrefix =
    lines.length > 1 && activeLineIndex >= 0
      ? `${t('sheet.lineOf', { n: activeLineIndex + 1, total: lines.length })} · `
      : ''
  const subtitle = custom
    ? t('sell.customHint')
    : noSellableLine
      ? t('sheet.noSize')
      : activeVariantText
        ? `${lineOfPrefix}${t('sheet.size')} ${activeVariantText}`
        : t('sheet.newSale')

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="gap-1 px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <DrawerTitle className="truncate text-h3">{title}</DrawerTitle>
              {/* The resolved variant is written here, in the fixed header: the
                  operator can confirm the shade without scrolling back up. */}
              <p className="text-caption leading-snug break-words text-muted-foreground">
                {subtitle}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {!custom && (
                <button
                  type="button"
                  data-sale-add
                  aria-label={t('sheet.addItem')}
                  aria-pressed={pickerOpen}
                  onClick={() => setPickerOpen((current) => !current)}
                  className={cn(
                    'grid size-11 place-items-center rounded-full transition-colors',
                    pickerOpen
                      ? 'bg-foreground text-background'
                      : 'bg-secondary text-muted-foreground',
                  )}
                >
                  <PlusIcon className="size-4.5" aria-hidden="true" />
                </button>
              )}
              <DrawerClose
                className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"
                aria-label={t('common.close')}
              >
                <XIcon className="size-4.5" aria-hidden="true" />
              </DrawerClose>
            </div>
          </div>
        </DrawerHeader>

        <DrawerPanel className="flex flex-col gap-5 px-5 pb-28 pt-0">
          {/* The picker opens at the very top of the panel: with a coloured
              model the panel is ~600 px longer, and an add button at the bottom
              would be out of reach (UX-SPEC §3.1). */}
          {!custom && pickerOpen && (
            <div
              ref={pickerRef}
              className="flex flex-col gap-2 rounded-2xl bg-card p-3 shadow-card"
            >
              <SectionLabel>{t('sheet.addItem')}</SectionLabel>
              <p className="text-[0.625rem] leading-snug text-muted-foreground">
                {t('sheet.pickModelHint')}
              </p>
              {products.map((item) => {
                const owned = variants.filter((variant) => variant.productId === item.id)
                const preferred = owned.find((variant) => variant.isDefault) ?? owned[0]
                if (!preferred) return null
                // « dès » means the model's entry price, like the catalogue card:
                // the cheapest size, never the default size's price.
                const fromPrice = owned.reduce(
                  (min, variant) => Math.min(min, variant.sellPriceDa),
                  preferred.sellPriceDa,
                )
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-picker-row={item.id}
                    onClick={() => addItem(item.id)}
                    className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-2 text-start transition-colors hover:bg-secondary"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <ProductEmblem emblem={item.emblem} className="size-7 shrink-0" />
                      <span className="truncate text-caption font-semibold">
                        {lang === 'ar' ? item.nameAr : item.nameFr}
                      </span>
                    </span>
                    <span className="shrink-0 text-[0.625rem] tabular-nums text-muted-foreground">
                      {t('sell.from')} {formatDa(fromPrice)}
                    </span>
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="h-11 rounded-lg text-caption font-semibold text-muted-foreground"
              >
                {t('common.cancel')}
              </button>
            </div>
          )}

          {custom && (
            <div className="flex flex-col gap-2">
              <SectionLabel>{t('sheet.customName')}</SectionLabel>
              <input
                value={lines[0]?.customName ?? ''}
                onChange={(event) => {
                  const value = event.target.value
                  setLines((current) =>
                    current.map((line, index) =>
                      index === 0 ? { ...line, customName: value } : line,
                    ),
                  )
                }}
                placeholder={t('sheet.customNamePlaceholder')}
                className="h-12 w-full rounded-xl bg-secondary px-3.5 text-body font-medium outline-none placeholder:text-faint-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}

          {/* The resolver derives from the **active line's** product: size rail
              (one chip per distinct size), collapsible colour rows and the
              2-column nuancier. Colourless models keep today's rail exactly. */}
          {!custom && activeLine?.productId != null && resolverVisible && (
            <div className="flex flex-col gap-2">
              {/* Names the model being sized: with two lines the plain « Taille »
                  would leave the operator guessing which one it changes. */}
              <SectionLabel>
                {hasOptions(activeLine) ? t('sheet.sizeAndColor') : t('sheet.size')} ·{' '}
                {activeLineName}
              </SectionLabel>
              <OptionPicker
                variants={activeLineVariants}
                value={activeLine.variantId}
                onChange={changeVariant}
                lang={lang}
                idPrefix="sale"
              />
            </div>
          )}

          {/* No sellable line — an empty cart or a model whose variants all left
              the catalogue — cannot be sold: say it instead of a generic toast
              when the CTA is tapped (UX-SPEC §3.9 state 14). */}
          {noSellableLine && (
            <p data-sale-empty className="text-caption leading-snug text-muted-foreground">
              {t('sheet.noSize')}
            </p>
          )}

          {/* Always visible for a catalogue sale: the operator sees where the
              goods come from and can change it in one tap, never forced. */}
          {catalogueLines.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <SectionLabel
                trailing={
                  <span className="max-w-[64%] text-end text-[0.625rem] leading-snug text-faint-foreground">
                    {t(onlyOrderLines ? 'stock.sourceOrderHint' : 'stock.sourceHint')}
                  </span>
                }
              >
                {t('stock.source')}
              </SectionLabel>
              <FilterTabs
                layoutId="sale-stock-source"
                options={stockSourceOptions}
                value={stockSource}
                onChange={chooseStockSource}
              />
            </div>
          )}

          {/* ADR 0014: nature chosen per sale, per line — from the shelf or
              made to order. The variant only preselected it. The note rides
              with the line (colour wanted…) onto the stock card and ticket. */}
          {catalogueLines.length > 0 && activeLine?.variantId && (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-col gap-1.5">
                <SectionLabel>{t('sheet.natureLabel')}</SectionLabel>
                <FilterTabs
                  layoutId="sale-nature"
                  options={[
                    { value: 'stock', label: t('sheet.natureStock') },
                    { value: 'commande', label: t('sheet.natureOrder') },
                  ]}
                  value={activeLine.nature}
                  onChange={(next) =>
                    setLines((current) =>
                      current.map((line) =>
                        line.key === activeLine.key
                          ? { ...line, nature: next as 'stock' | 'commande' }
                          : line,
                      ),
                    )
                  }
                />
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[0.625rem] font-semibold text-muted-foreground">
                  {t('sheet.lineNote')}
                </span>
                <input
                  value={activeLine.lineNote}
                  placeholder={t('sheet.lineNotePlaceholder')}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((line) =>
                        line.key === activeLine.key
                          ? { ...line, lineNote: event.target.value }
                          : line,
                      ),
                    )
                  }
                  className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
            </div>
          )}

          {lines.length > 1 && (
            <div className="flex flex-col gap-2">
              <SectionLabel>{t('sheet.items')}</SectionLabel>
              <div className="flex flex-col gap-2">
                {lines.map((line) => {
                  const isActive = line.key === activeLine?.key
                  return (
                    <div
                      key={line.key}
                      data-line-key={line.key}
                      data-line-active={isActive ? 'true' : 'false'}
                      aria-current={isActive ? 'true' : undefined}
                      className={cn(
                        'flex items-center gap-1 rounded-xl border-s-[3px] pe-1.5 transition-colors',
                        isActive
                          ? 'border-foreground bg-secondary'
                          : 'border-transparent bg-secondary/50',
                      )}
                    >
                      {/* Tapping the row hands the picker to this line: with
                          two products the size belongs to the line, not the sheet. */}
                      <button
                        type="button"
                        onClick={() => setActiveLineKey(line.key)}
                        aria-pressed={isActive}
                        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl py-2 pe-1 ps-3 text-start"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card">
                          <ProductEmblem emblem={line.emblem} className="size-6" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="block truncate text-caption font-semibold">
                              {lang === 'ar' ? line.nameAr : line.nameFr}
                            </span>
                            {isActive && (
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full bg-foreground"
                              />
                            )}
                          </span>
                          {/* One label helper for cart, Journal, tickets and
                              traces: « 160×190 · Beige Lin » (SPEC §1.3). */}
                          <span className="block truncate text-[0.625rem] text-muted-foreground">
                            {lineVariantLabel(line, lang)} · {formatDa(line.catalogUnitDa)}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeLine(line.key)}
                        aria-label={t('sheet.remove')}
                        className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground"
                      >
                        <XIcon className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <SectionLabel>{custom ? t('sheet.price') : t('sheet.total')}</SectionLabel>
            <button
              type="button"
              onClick={() => {
                const next = keypad === 'total' ? null : 'total'
                setKeypad(next)
                if (next === 'total') {
                  setCostPad(false)
                  setCostDigits(null)
                }
                setBuffer(null)
              }}
              className="flex flex-col items-start rounded-2xl bg-secondary/60 px-4 py-3 text-start transition-colors active:bg-secondary"
            >
              <span className="flex items-baseline gap-2">
                <AnimatedPrice value={totalDa} />
              </span>
              <span className="mt-1 flex min-h-5 w-full items-center gap-2 text-caption font-medium tabular-nums text-muted-foreground">
                <span className="truncate text-[0.625rem] text-faint-foreground">
                  {priceDual.secondary}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  {discount > 0 && (
                    <span className="rounded-full bg-fayda-soft px-2 py-0.5 text-[0.625rem] font-semibold text-fayda">
                      {t('sheet.discountBadge', { amount: formatDa(discount) })}
                    </span>
                  )}
                  {discount < 0 && (
                    <span className="rounded-full bg-capital-soft px-2 py-0.5 text-[0.625rem] font-semibold text-capital">
                      +{formatDa(Math.abs(discount))}
                    </span>
                  )}
                </span>
              </span>
            </button>

            <div className="grid grid-cols-4 gap-2">
              {[-2000, -1000, 1000, 2000].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => stepper(delta)}
                  aria-label={`${delta > 0 ? '+' : '−'}${formatNumber(Math.abs(delta))} DA`}
                  dir="ltr"
                  className="flex h-11 items-center justify-center gap-0.5 rounded-xl bg-card text-caption font-semibold tabular-nums shadow-[inset_0_0_0_1px_var(--border)] active:bg-secondary"
                >
                  {delta > 0 ? (
                    <PlusIcon className="size-3.5" aria-hidden="true" />
                  ) : (
                    <MinusIcon className="size-3.5" aria-hidden="true" />
                  )}
                  {formatNumber(Math.abs(delta))}
                </button>
              ))}
            </div>

            <AnimatePresence initial={false}>
              {keypad === 'total' && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <Numpad onDigit={onDigit} onBackspace={onBackspace} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {!vendeur && (
            <div className="flex flex-col gap-2">
              <SectionLabel>{t('sheet.margin')}</SectionLabel>
              <div className="rounded-2xl bg-card p-4 shadow-card">
                <div className="flex h-2.5 overflow-hidden rounded-full bg-muted">
                  {tone === 'pending' ? (
                    <div className="h-full w-full bg-capital/30" />
                  ) : (
                    <>
                      <div
                        className={cn(
                          'h-full',
                          tone === 'loss' ? 'bg-perte' : 'bg-capital-bright/85',
                        )}
                        style={{
                          width: `${Math.max(0, Math.min(100, totalDa > 0 ? (totalCost / totalDa) * 100 : 0))}%`,
                        }}
                      />
                      <div
                        className={cn('h-full', tone === 'loss' ? 'bg-perte/60' : 'bg-fayda')}
                        style={{
                          width: `${Math.max(0, Math.min(100, totalDa > 0 ? (Math.max(0, marginDa ?? 0) / totalDa) * 100 : 0))}%`,
                        }}
                      />
                    </>
                  )}
                </div>
                <div className="mt-3 flex items-end justify-between gap-3">
                  <span className="text-start text-[0.625rem] font-medium text-faint-foreground">
                    {t('sell.capital')} {formatDa(totalCost)}
                  </span>
                  <div className="flex flex-col text-end">
                    <span className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      {t('sheet.margin')}
                    </span>
                    <span
                      dir="ltr"
                      className={cn(
                        'mt-0.5 text-h3 tabular-nums',
                        tone === 'loss'
                          ? 'text-perte'
                          : tone === 'thin'
                            ? 'text-capital'
                            : tone === 'pending'
                              ? 'text-capital'
                              : 'text-fayda',
                      )}
                    >
                      {marginDa == null ? (
                        t('sheet.costPending')
                      ) : (
                        <>
                          {marginDa >= 0 ? '+' : '−'}
                          {formatDa(Math.abs(marginDa))}
                          <span className="ms-1.5 text-caption font-medium text-muted-foreground">
                            ({formatPct(marginPct)})
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                </div>
                {tone === 'loss' && (
                  <p className="mt-2 text-caption font-semibold text-perte">
                    {t('sheet.loss', { amount: formatDa(Math.abs(marginDa ?? 0)) })}
                  </p>
                )}
                {tone === 'pending' && (
                  <p className="mt-2 text-caption text-muted-foreground">
                    {t('sheet.pendingCostNotice')}
                  </p>
                )}
              </div>
            </div>
          )}

          {custom && !vendeur && (
            <div className="flex flex-col gap-2">
              <SectionLabel
                trailing={
                  <span
                    className={cn(
                      'shrink-0 text-caption font-semibold tabular-nums',
                      customCostDa == null ? 'text-capital' : 'text-foreground',
                    )}
                  >
                    {customCostDa == null ? t('settings.costToDefine') : formatDa(customCostDa)}
                  </span>
                }
              >
                {t('sheet.cost')}
              </SectionLabel>
              <div role="group" aria-label={t('sheet.cost')} className="flex flex-wrap gap-2">
                {[10_000, 20_000, 30_000, 40_000, 50_000].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => chooseCost(value)}
                    aria-pressed={!costPad && customCostDa === value}
                    className={cn(
                      'min-h-11 rounded-full px-3 text-caption font-semibold tabular-nums transition-colors',
                      !costPad && customCostDa === value
                        ? 'bg-foreground text-background'
                        : 'bg-secondary text-foreground',
                    )}
                  >
                    {formatNumber(value)}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={toggleCostPad}
                  aria-pressed={costPad}
                  className={cn(
                    'min-h-11 rounded-full px-3 text-caption font-semibold transition-colors',
                    costPad ? 'bg-foreground text-background' : 'bg-secondary text-foreground',
                  )}
                >
                  {t('sheet.otherAmount')}
                </button>
                <button
                  type="button"
                  onClick={() => chooseCost(null)}
                  aria-pressed={!costPad && customCostDa == null}
                  className={cn(
                    'min-h-11 rounded-full px-3 text-caption font-semibold transition-colors',
                    !costPad && customCostDa == null
                      ? 'bg-capital-soft text-capital'
                      : 'bg-secondary text-foreground',
                  )}
                >
                  {t('sheet.costLater')}
                </button>
              </div>

              <AnimatePresence initial={false}>
                {costPad && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <Numpad onDigit={onCostDigit} onBackspace={onCostBackspace} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-secondary/70 p-1">
              {(['cash', 'avance'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setMode(option)}
                  aria-pressed={mode === option}
                  className={cn(
                    'flex h-11 items-center justify-center rounded-lg text-caption font-semibold transition-colors',
                    mode === option
                      ? 'bg-card text-foreground shadow-card'
                      : 'text-muted-foreground',
                  )}
                >
                  {t(option === 'cash' ? 'sheet.cashTotal' : 'sheet.avance')}
                </button>
              ))}
            </div>

            <AnimatePresence initial={false}>
              {mode === 'avance' && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="flex flex-col gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const next = keypad === 'avance' ? null : 'avance'
                        setKeypad(next)
                        setCostPad(false)
                        setCostDigits(null)
                        setBuffer(null)
                      }}
                      className="flex items-center justify-between rounded-xl bg-secondary/60 px-4 py-3 text-start"
                    >
                      <span className="text-caption font-medium text-muted-foreground">
                        {t('sheet.avanceReceived')}
                      </span>
                      <span className="text-h3 tabular-nums text-capital">
                        {formatDa(avanceDa)}
                      </span>
                    </button>

                    <div className="flex items-center justify-between rounded-xl bg-capital-soft px-4 py-3">
                      <span className="text-caption font-semibold text-capital">
                        {t('sheet.reste')}
                      </span>
                      <span className="text-h3 tabular-nums text-capital">{formatDa(reste)}</span>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      <button
                        type="button"
                        onClick={() => setAvanceDa(roundToThousand(totalDa / 2))}
                        className="flex h-11 items-center justify-center rounded-full bg-secondary text-caption font-semibold"
                      >
                        50 %
                      </button>
                      {[10_000, 20_000, 30_000].map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setAvanceDa(Math.min(totalDa, value))}
                          className="flex h-11 items-center justify-center rounded-full bg-secondary text-caption font-semibold tabular-nums"
                        >
                          {formatNumber(value)}
                        </button>
                      ))}
                    </div>

                    <AnimatePresence initial={false}>
                      {keypad === 'avance' && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                          className="overflow-hidden"
                        >
                          <Numpad onDigit={onDigit} onBackspace={onBackspace} />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* A named buyer is what makes a pending bed deliverable and an
                avance callable back. Both fields stay optional: an empty name
                never blocks a sale. */}
            {(mode === 'avance' || hasOrderLine) && (
              <BuyerFields
                clientName={clientName}
                clientPhone={clientPhone}
                onClientName={setClientName}
                onClientPhone={setClientPhone}
                isBed={hasOrderLine}
              />
            )}
          </div>
        </DrawerPanel>

        <DrawerFooter
          variant="bare"
          className="flex flex-col border-t border-hairline bg-card px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3"
        >
          {isLoss && lossArmed && (
            <div className="mb-2 w-full rounded-2xl bg-perte-soft p-3">
              <p className="text-caption font-semibold text-perte">{t('sheet.motif')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {MOTIFS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMotif(item.id)}
                    aria-pressed={motif === item.id}
                    className={cn(
                      'min-h-11 rounded-full px-3 text-caption font-semibold transition-colors',
                      motif === item.id ? 'bg-perte text-white' : 'bg-card text-foreground',
                    )}
                  >
                    {t(item.key)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button
            type="button"
            disabled={
              saving ||
              lines.length === 0 ||
              staleCatalogueLine != null ||
              (isLoss && lossArmed && !motif)
            }
            onClick={onMainPress}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              if (!isLoss || !lossArmed || !motif) return
              // Keyboard and screen readers cannot hold: they get the same
              // explicit path as the confirmation button below.
              event.preventDefault()
              void submit()
            }}
            onPointerDown={() => {
              if (isLoss && lossArmed && motif) startHold()
            }}
            onPointerUp={cancelHold}
            onPointerLeave={cancelHold}
            onPointerCancel={cancelHold}
            className={cn(
              'relative flex h-16 w-full flex-col items-center justify-center overflow-hidden rounded-2xl bg-primary text-primary-foreground shadow-card transition-transform active:scale-[0.99] disabled:opacity-50',
              isLoss && 'bg-perte text-white',
            )}
          >
            <span className="relative z-1 flex h-full w-full flex-col items-center justify-center">
              {isLoss && lossArmed ? (
                <span className="text-body-lg font-semibold">{t('sheet.holdToConfirm')}</span>
              ) : mode === 'cash' ? (
                <>
                  <span className="text-[0.625rem] font-bold uppercase tracking-[0.16em] opacity-70">
                    {t('sheet.confirmSaleShort')}
                  </span>
                  <span className="text-[1.375rem] font-bold tabular-nums">
                    {formatDa(totalDa)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[0.625rem] font-bold uppercase tracking-[0.16em] opacity-70">
                    {t('sheet.confirmOrderShort')}
                  </span>
                  <span className="text-[1.25rem] font-bold tabular-nums">
                    {formatDa(avanceDa)}
                  </span>
                </>
              )}
            </span>
            <motion.span
              aria-hidden="true"
              className="absolute inset-0 origin-left bg-white/15 rtl:origin-right"
              initial={false}
              animate={{ scaleX: holding ? 1 : 0 }}
              transition={{ duration: holding ? 0.7 : 0.12, ease: 'linear' }}
            />
          </button>
          {isLoss && lossArmed && motif && (
            <button
              type="button"
              data-loss-confirm
              // A dead catalogue line blocks this path too; `submit` refuses it
              // live, so a hold started before the deletion cannot slip through.
              disabled={saving || staleCatalogueLine != null}
              onClick={() => {
                // Pointer activation of the main CTA keeps requiring the hold;
                // this explicit button is the keyboard/screen-reader way in.
                cancelHold()
                void submit()
              }}
              aria-label={`${t('common.confirm')} — ${t('sheet.loss', { amount: formatDa(Math.abs(marginDa ?? 0)) })}`}
              className="mt-2 flex h-16 w-full flex-col items-center justify-center rounded-2xl bg-perte text-white shadow-card transition-transform active:scale-[0.99] disabled:opacity-50"
            >
              <span className="text-body-lg font-semibold">{t('common.confirm')}</span>
              <span className="text-[0.625rem] font-bold uppercase tracking-[0.16em] opacity-70">
                {t('insights.rowLoss')} · {formatDa(Math.abs(marginDa ?? 0))}
              </span>
            </button>
          )}
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

/**
 * The buyer card shared by an avance and a bed sale. The two fields are the
 * only free text a sale asks for: they are optional and never gate the CTA —
 * the operator can sell a bed and ask the name later.
 */
function BuyerFields({
  clientName,
  clientPhone,
  onClientName,
  onClientPhone,
  isBed = false,
}: {
  clientName: string
  clientPhone: string
  onClientName: (value: string) => void
  onClientPhone: (value: string) => void
  /**
   * ADR 0013: for a bed the name is prompted with the default « Sans nom » —
   * shown as the placeholder, stored as null, never blocking the sale. The
   * "optional" suffix is dropped for a bed: it is expected, not extra.
   */
  isBed?: boolean
}) {
  const { t } = useI18n()
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-[0.625rem] font-semibold text-muted-foreground">
          {t('sheet.clientName')}
          {isBed ? '' : ` · ${t('common.optional')}`}
        </span>
        <input
          value={clientName}
          placeholder={t('stock.orderNoName')}
          onChange={(event) => onClientName(event.target.value)}
          className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[0.625rem] font-semibold text-muted-foreground">
          {t('sheet.clientPhone')} · {t('common.optional')}
        </span>
        <input
          value={clientPhone}
          onChange={(event) => onClientPhone(event.target.value)}
          inputMode="tel"
          className="h-11 rounded-xl bg-secondary px-3 text-body tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
    </div>
  )
}

function draftFromVariant(
  productId: string,
  nameFr: string,
  nameAr: string,
  emblem: Emblem,
  categoryId: CategoryId,
  variant: Variant,
): DraftLine {
  return {
    key: `${variant.id}-${crypto.randomUUID().slice(0, 8)}`,
    productId,
    variantId: variant.id,
    nameFr,
    nameAr,
    emblem,
    categoryId,
    sizeLabel: variant.sizeLabel,
    // The line starts with the variant's shade snapshots; a colourless variant
    // stores the five keys at `null` and still submits the historical payload.
    ...clearedOptionFields(),
    ...optionSnapshotOf(variant),
    catalogUnitDa: variant.sellPriceDa,
    costDa: variant.costPriceDa,
    qty: 1,
    customName: '',
    nature: variant.availability,
    lineNote: '',
  }
}

function AnimatedPrice({ value }: { value: number }) {
  const { t } = useI18n()
  return (
    <span className="flex items-baseline gap-2" dir="ltr">
      <motion.span
        key={value}
        initial={{ opacity: 0.4, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16 }}
        className="text-[2.5rem] font-bold leading-none tracking-[-0.04em] tabular-nums"
      >
        {formatNumber(value)}
      </motion.span>
      <span className="text-caption font-semibold text-muted-foreground">{t('money.da')}</span>
    </span>
  )
}
