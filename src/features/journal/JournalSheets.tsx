import { AnimatePresence, motion } from 'motion/react'
import { Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { FilterTabs, Numpad, SectionLabel, type FilterOption } from '@/components/controls'
import { ProductEmblem } from '@/components/brand'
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
import { formatTime } from '@/domain/dates'
import { buildSaleViews, voidSaleBlock } from '@/domain/metrics'
import { digitsToAmount, formatDa, formatPct } from '@/domain/money'
import {
  clearedOptionFields,
  hasOptions,
  lineVariantLabel,
  optionSnapshotOf,
} from '@/domain/options'
import type { MovementCategory, Sale, SaleView, StockId } from '@/domain/types'
import { useVoidSale } from '@/features/sales/useVoidSale'
import { OptionPicker } from '@/features/sell/OptionPicker'
import { useI18n } from '@/i18n'
import { readStockSource, rememberStockSource } from '@/lib/stock-source'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

const CATEGORIES: {
  id: MovementCategory
  key:
    | 'journal.masrouf'
    | 'journal.livraison'
    | 'journal.fournisseur'
    | 'journal.retrait'
    | 'journal.atelier'
    | 'journal.autre'
}[] = [
  { id: 'masrouf', key: 'journal.masrouf' },
  { id: 'livraison', key: 'journal.livraison' },
  { id: 'fournisseur', key: 'journal.fournisseur' },
  { id: 'retrait', key: 'journal.retrait' },
  { id: 'atelier', key: 'journal.atelier' },
  { id: 'autre', key: 'journal.autre' },
]

const REFUND_REASONS: {
  id: string
  key:
    | 'journal.reasonDimension'
    | 'journal.reasonDefaut'
    | 'journal.reasonAvis'
    | 'journal.reasonErreur'
    | 'journal.reasonAutre'
}[] = [
  { id: 'dimension', key: 'journal.reasonDimension' },
  { id: 'defaut', key: 'journal.reasonDefaut' },
  { id: 'avis', key: 'journal.reasonAvis' },
  { id: 'erreur', key: 'journal.reasonErreur' },
  { id: 'autre', key: 'journal.reasonAutre' },
]

export function SortieSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const addMovement = useAppStore((state) => state.addMovement)
  const [category, setCategory] = useState<MovementCategory>('masrouf')
  const [digits, setDigits] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap
  // from writing two cash movements.
  const pending = useRef(false)
  const amount = digitsToAmount(digits)

  useEffect(() => {
    if (open) {
      setCategory('masrouf')
      setDigits('')
      setNote('')
    }
  }, [open])

  const submit = async () => {
    if (pending.current || amount <= 0) return
    pending.current = true
    setBusy(true)
    try {
      await addMovement({ category, amountDa: amount, note: note.trim() || null })
      toastManager.add({ title: t('toast.movementSaved'), type: 'success' })
      onClose()
    } catch {
      // The sheet stays open and closable: the operator can retry the write.
      toastManager.add({ title: t('toast.error'), type: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar>
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <DrawerTitle className="text-h3">− {t('journal.sortie')}</DrawerTitle>
            <DrawerClose
              className="grid size-11 place-items-center rounded-full bg-secondary text-muted-foreground"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>
        <DrawerPanel className="flex flex-col gap-4 px-5 pb-2 pt-0">
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setCategory(item.id)}
                aria-pressed={category === item.id}
                className={cn(
                  'min-h-11 rounded-full px-3.5 text-caption font-semibold transition-colors',
                  category === item.id
                    ? 'bg-foreground text-background'
                    : 'bg-secondary text-foreground',
                )}
              >
                {t(item.key)}
              </button>
            ))}
          </div>

          <div className="flex items-baseline justify-between rounded-xl bg-secondary/60 px-4 py-3">
            <span className="text-caption font-medium text-muted-foreground">
              {t('common.amount')}
            </span>
            <span className="text-[1.75rem] font-bold tabular-nums text-perte">
              {formatDa(amount)}
            </span>
          </div>

          <Numpad
            onDigit={(digit) => setDigits((current) => (current === '0' ? digit : current + digit))}
            onBackspace={() => setDigits((current) => current.slice(0, -1))}
          />

          <label className="flex flex-col gap-1">
            <span className="text-[0.625rem] font-semibold text-muted-foreground">
              {t('common.note')} · {t('common.optional')}
            </span>
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        </DrawerPanel>
        <DrawerFooter className="px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            disabled={busy || amount <= 0}
            onClick={() => void submit()}
            className="h-14 w-full rounded-2xl bg-perte text-body-lg font-semibold text-white transition-colors disabled:bg-secondary disabled:text-muted-foreground"
          >
            {t('journal.sortie')} · {formatDa(amount)}
          </button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

export function ClosingSheet({
  open,
  expectedDa,
  businessDate,
  onClose,
}: {
  open: boolean
  expectedDa: number
  businessDate: string
  onClose: () => void
}) {
  const { t } = useI18n()
  const closeDay = useAppStore((state) => state.closeDay)
  const [digits, setDigits] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap
  // from closing the same day twice.
  const pending = useRef(false)
  const counted = digitsToAmount(digits)
  const ecart = counted - expectedDa

  useEffect(() => {
    if (open) {
      setDigits(String(Math.max(0, expectedDa)))
      setNote('')
    }
  }, [open, expectedDa])

  const submit = async () => {
    if (pending.current) return
    if (ecart !== 0 && !note.trim()) return
    pending.current = true
    setBusy(true)
    try {
      await closeDay({
        businessDate,
        countedDa: counted,
        expectedDa,
        note: note.trim() || null,
      })
      toastManager.add({ title: t('journal.dayClosed'), type: 'success' })
      onClose()
    } catch {
      // The sheet stays open and closable: the operator can retry the close.
      toastManager.add({ title: t('toast.error'), type: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar>
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <DrawerTitle className="text-h3">{t('journal.closeDay')}</DrawerTitle>
            <DrawerClose
              className="grid size-11 place-items-center rounded-full bg-secondary text-muted-foreground"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>
        <DrawerPanel className="flex flex-col gap-4 px-5 pb-2 pt-0">
          <div className="flex items-center justify-between rounded-xl bg-secondary/60 px-4 py-3">
            <span className="text-caption font-medium text-muted-foreground">
              {t('journal.expected')}
            </span>
            <span className="text-h3 tabular-nums">{formatDa(expectedDa)}</span>
          </div>

          <div className="flex items-baseline justify-between rounded-xl bg-secondary/60 px-4 py-3">
            <span className="text-caption font-medium text-muted-foreground">
              {t('journal.counted')}
            </span>
            <span className="text-[1.75rem] font-bold tabular-nums">{formatDa(counted)}</span>
          </div>

          <div
            className={cn(
              'flex items-center justify-between rounded-xl px-4 py-3',
              ecart === 0
                ? 'bg-fayda-soft text-fayda'
                : ecart > 0
                  ? 'bg-capital-soft text-capital'
                  : 'bg-perte-soft text-perte',
            )}
          >
            <span className="text-caption font-semibold">{t('journal.ecart')}</span>
            <span className="text-h3 tabular-nums">
              {ecart > 0 ? '+' : ''}
              {formatDa(ecart)}
            </span>
          </div>

          <Numpad
            onDigit={(digit) => setDigits((current) => (current === '0' ? digit : current + digit))}
            onBackspace={() => setDigits((current) => current.slice(0, -1))}
          />

          {ecart !== 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-[0.625rem] font-semibold text-perte">
                {t('journal.noteRequired')}
              </span>
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className="h-11 rounded-xl bg-secondary px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
          )}
        </DrawerPanel>
        <DrawerFooter className="px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            disabled={busy || (ecart !== 0 && !note.trim())}
            onClick={() => void submit()}
            className="h-14 w-full rounded-2xl bg-primary text-body-lg font-semibold text-primary-foreground transition-colors disabled:bg-secondary disabled:text-muted-foreground"
          >
            {t('journal.closeDay')}
          </button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

export function SaleDetailSheet({
  open,
  saleId,
  onClose,
  mode = 'owner',
}: {
  open: boolean
  saleId: string | null
  onClose: () => void
  /**
   * `vendeur` is the linked shop's salesman: same sale detail, but no purchase
   * price, no Fayda and no refund (money out stays with the owner). Everything
   * a sale needs on the counter stays: collect a reste, exchange a size, mark
   * delivered, delete a sale entered by mistake, restore it.
   */
  mode?: 'owner' | 'vendeur'
}) {
  // The vendeur never sees a purchase price or a Fayda.
  const hideCost = mode !== 'owner'
  const { t, lang } = useI18n()
  const sales = useAppStore((state) => state.sales)
  const lines = useAppStore((state) => state.lines)
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const variants = useAppStore((state) => state.variants)
  const stockMovements = useAppStore((state) => state.stockMovements)
  const addPayment = useAppStore((state) => state.addPayment)
  const addMovement = useAppStore((state) => state.addMovement)
  const setLineCost = useAppStore((state) => state.setLineCost)
  const updateLine = useAppStore((state) => state.updateLine)
  const updateSale = useAppStore((state) => state.updateSale)
  const markSaleDelivered = useAppStore((state) => state.markSaleDelivered)
  const cancelSale = useAppStore((state) => state.cancelSale)
  const restoreVoidedSale = useAppStore((state) => state.restoreVoidedSale)
  const { voidSale, busy: voidBusy } = useVoidSale()

  const view = useMemo<SaleView | undefined>(() => {
    if (!saleId) return undefined
    const sale = sales.find((item) => item.id === saleId)
    if (!sale) return undefined
    return buildSaleViews(
      [sale],
      lines.filter((line) => line.saleId === saleId),
      payments.filter((payment) => payment.saleId === saleId),
    )[0]
  }, [saleId, sales, lines, payments])

  /**
   * Money this sale already gave back. An exchange to a cheaper variant books a
   * `remboursement` movement but cannot rewrite the immutable payments, so the
   * refund flow must not return the originally paid amount a second time: it
   * would hand the customer the exchange difference twice (real cash loss).
   */
  const alreadyRefundedDa = useMemo(() => {
    if (!saleId) return 0
    return movements
      .filter((movement) => movement.saleId === saleId && movement.category === 'remboursement')
      .reduce((sum, movement) => sum + movement.amountDa, 0)
  }, [movements, saleId])

  const [panel, setPanel] = useState<'collect' | 'exchange' | 'refund' | 'cost' | 'delete' | null>(
    null,
  )
  const [collectDigits, setCollectDigits] = useState('')
  const [costDigits, setCostDigits] = useState('')
  const [costLineId, setCostLineId] = useState<string | null>(null)
  const [exchangeVariantId, setExchangeVariantId] = useState<string | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const [refundNote, setRefundNote] = useState('')
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap
  // from running the exchange's four writes twice.
  const exchangePending = useRef(false)
  const [exchangeStockSource, setExchangeStockSource] = useState<StockId>(() => readStockSource())
  const exchangeStockOptions = useMemo<FilterOption<StockId>[]>(
    () => [
      { value: 'stock1', label: t('stock.tab1') },
      { value: 'stock2', label: t('stock.tab2') },
    ],
    [t],
  )
  /**
   * A bed sale holds a live `commande` impact until it is delivered: even a
   * cash-paid bed still has to leave the pending orders, so the delivery action
   * must not depend on `orderState` alone (a cash bed carries none).
   */
  const hasPendingBedOrder = useMemo(() => {
    if (!view) return false
    return view.lines.some((line) =>
      stockMovements.some(
        (movement) => movement.id === line.id && movement.kind === 'commande' && movement.active,
      ),
    )
  }, [view, stockMovements])

  useEffect(() => {
    if (open) {
      setPanel(null)
      setReason(null)
      setRefundNote('')
      setExchangeVariantId(null)
      setCostLineId(null)
      setBusy(false)
      // The exchange starts from the device's memorised reserve, same as a sale.
      setExchangeStockSource(readStockSource())
    }
  }, [open, saleId])

  if (!view) {
    return (
      <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
        <DrawerPopup showBar>
          <DrawerHeader>
            <DrawerTitle>{t('journal.detail')}</DrawerTitle>
          </DrawerHeader>
        </DrawerPopup>
      </Drawer>
    )
  }

  const firstLine = view.lines[0]
  const title = firstLine
    ? lang === 'ar'
      ? firstLine.nameAr
      : firstLine.nameFr
    : t('journal.sale')
  const productVariants = firstLine?.productId
    ? variants
        .filter((variant) => variant.productId === firstLine.productId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
    : []
  const exchangeVariant = productVariants.find((variant) => variant.id === exchangeVariantId)
  /**
   * The variant the ticket line points at today (null for a line sold before
   * variants carried colours, or whose variant left the catalogue). It seeds the
   * picker and it is the only thing that makes the confirm a no-op.
   */
  const oldVariant = firstLine?.variantId
    ? (productVariants.find((variant) => variant.id === firstLine.variantId) ?? null)
    : null
  // Reselecting what the ticket already holds is not an exchange: no trace, no
  // stock movement. The button stays blocked until the variant really changes.
  const exchangeUnchanged = exchangeVariant !== undefined && exchangeVariant.id === oldVariant?.id
  /**
   * A stock size became a made-to-order bed (or the other way round): the
   * operator must see that before confirming, because an exchange may create a
   * pending order nobody expects.
   */
  const exchangeNatureWarning =
    oldVariant && exchangeVariant && oldVariant.availability !== exchangeVariant.availability
      ? exchangeVariant.availability === 'commande'
        ? ('journal.exchangeToOrder' as const)
        : ('journal.exchangeToStock' as const)
      : null
  const oldNet = firstLine ? firstLine.unitPriceDa * firstLine.qty - firstLine.discountDa : 0
  const firstLineMovement = firstLine
    ? stockMovements.find((movement) => movement.id === firstLine.id)
    : undefined
  // A discreet caption only, no quantity: the owner and the vendeur both read
  // where the goods stand. A bed was never taken from a shelf: it entered the
  // reserve as a pending order.
  const saleFrom = firstLineMovement
    ? t(firstLineMovement.kind === 'commande' ? 'stock.saleOrderFrom' : 'stock.saleFrom', {
        stock: t(firstLineMovement.stockId === 'stock1' ? 'stock.tab1' : 'stock.tab2'),
      })
    : null
  /**
   * A line that never had a stock impact (sold before the ledger, or a free
   * line) must pick its reserve when it is exchanged: the new impact can be a
   * mattress (`vente`) or a bed (`commande`), so the choice is needed for both
   * natures. A line that already moves stock keeps its original reserve.
   */
  const exchangeTakesStock =
    firstLine !== undefined && exchangeVariant !== undefined && firstLineMovement === undefined
  // A live sale may still be undeletable: a loss or a line sold under its cost
  // keeps the refund flow, so profit is never quietly hidden.
  const deleteBlocked = voidSaleBlock(view)
  /** What the refund may still hand back: the cash paid, minus what already went out. */
  const refundableDa = Math.max(0, view.paidDa - alreadyRefundedDa)
  /** The exchange's signed delta is a line net: the quantity counts, not the unit price. */
  const exchangeDeltaDa =
    exchangeVariant && firstLine ? exchangeVariant.sellPriceDa * firstLine.qty - oldNet : 0

  const chooseExchangeStockSource = (next: StockId) => {
    setExchangeStockSource(next)
    rememberStockSource(next)
  }

  const collect = async () => {
    const amount = digitsToAmount(collectDigits)
    if (amount <= 0 || !view) return
    setBusy(true)
    await addPayment(view.sale.id, Math.min(amount, view.resteDa), 'reste')
    toastManager.add({ title: t('toast.paymentSaved'), type: 'success' })
    setBusy(false)
    setPanel(null)
    setCollectDigits('')
  }

  const saveCost = async () => {
    if (!costLineId) return
    const value = costDigits.trim() ? digitsToAmount(costDigits) : null
    await setLineCost(costLineId, value)
    toastManager.add({ title: t('journal.costSaved'), type: 'success' })
    setCostLineId(null)
    setCostDigits('')
    setPanel(null)
  }

  const applyExchange = async () => {
    if (exchangePending.current || !view || !firstLine || !exchangeVariant || exchangeUnchanged) {
      return
    }
    exchangePending.current = true
    setBusy(true)
    try {
      const newUnit = exchangeVariant.sellPriceDa
      // The line exchanges as a whole: every amount below is a line net, never a
      // unit price. A legacy/imported row may hold more than one unit.
      const newLineNet = newUnit * firstLine.qty
      const newTotal = view.totalDa - oldNet + newLineNet
      // A colourless target sends five explicit nulls (`clearedOptionFields`) so
      // the ticket cannot keep the old shade; a coloured one sends the five
      // snapshots of the exact variant. The line, the ticket and the printed
      // label must all agree.
      const optionPatch = hasOptions(exchangeVariant)
        ? optionSnapshotOf(exchangeVariant)
        : clearedOptionFields()
      const patch = {
        // The line must point at the new variant, not only at its label: the stock
        // impact follows the variant, so a label-only exchange would leave it on
        // the old size.
        variantId: exchangeVariant.id,
        sizeLabel: exchangeVariant.sizeLabel,
        unitPriceDa: newUnit,
        discountDa: 0,
        costDa: exchangeVariant.costPriceDa,
        ...optionPatch,
      }
      if (exchangeTakesStock) {
        await updateLine(firstLine.id, patch, { stockId: exchangeStockSource })
      } else {
        await updateLine(firstLine.id, patch)
      }
      // Never invent cash: the positive difference the customer may hand over is
      // left for the existing « Encaisser le reste » flow, never recorded here
      // as a payment the operator has not seen. The paid amount stays untouched.
      // A cheaper exchange returns what the customer really overpaid, minus what
      // a previous exchange already returned: payments are immutable, so the
      // original paid amount is not the amount still owed back.
      const refundDa = Math.max(0, view.paidDa - newTotal - alreadyRefundedDa)
      if (refundDa > 0) {
        await addMovement({
          category: 'remboursement',
          amountDa: refundDa,
          note: t('journal.exchange'),
          saleId: view.sale.id,
          marginDeltaDa: null,
        })
      }
      // The trace is written in the language of the moment, with the two full
      // variant labels: « Échange 160×190 · Beige Sable → 180×200 · Bleu Nuit ».
      const trace = t('journal.exchangeTrace', {
        from: lineVariantLabel(firstLine, lang),
        to: lineVariantLabel(exchangeVariant, lang),
      })
      // The ticket reads as a « Commande » only while a live pending order
      // remains. Exchanging that bed for an En stock size makes it a plain sale:
      // keeping `orderState` would leave a chip and « Marquer livrée » acting on
      // an order that no longer exists. A line that had no stock impact yet
      // becomes whatever the target variant is (`updateLine` just wrote it).
      const keepsOrder =
        exchangeVariant.availability === 'commande' ||
        view.lines.some(
          (line, index) =>
            index > 0 &&
            stockMovements.some(
              (movement) =>
                movement.id === line.id && movement.kind === 'commande' && movement.active,
            ),
        )
      const orderPatch: Partial<Pick<Sale, 'orderState' | 'deliveryDate'>> = keepsOrder
        ? view.sale.orderState == null
          ? { orderState: 'ordered' }
          : {}
        : view.sale.orderState != null || view.sale.deliveryDate != null
          ? { orderState: null, deliveryDate: null }
          : {}
      await updateSale(view.sale.id, {
        note: [view.sale.note, trace].filter(Boolean).join(' · '),
        ...orderPatch,
      })
      toastManager.add({ title: t('journal.exchangeDone'), type: 'success' })
      setPanel(null)
      setExchangeVariantId(null)
    } catch {
      // A repository write failed mid-sequence. Never announce a success and
      // never close the panel on a half-applied exchange: the sheet stays open
      // on the refreshed ticket so the operator sees the real state.
      toastManager.add({ title: t('toast.error'), type: 'error' })
    } finally {
      exchangePending.current = false
      setBusy(false)
    }
  }

  const refund = async () => {
    if (!view || !reason) return
    setBusy(true)
    const reasonLabel = t(
      REFUND_REASONS.find((item) => item.id === reason)?.key ?? 'journal.reasonAutre',
    )
    // Only the cash not already handed back by an exchange leaves the drawer.
    await cancelSale(view.sale.id, refundableDa, refundNote.trim() || reasonLabel)
    toastManager.add({ title: t('journal.canceled'), type: 'info' })
    setBusy(false)
    onClose()
  }

  /** Puts a sale deleted by mistake back into the totals and the drawer. */
  const restore = async () => {
    if (!view) return
    setBusy(true)
    try {
      await restoreVoidedSale(view.sale.id)
      toastManager.add({ title: t('journal.restored'), type: 'success' })
      onClose()
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      setBusy(false)
    }
  }

  /** Deletes a live sale entered by mistake; the sheet stays open on purpose. */
  const confirmDelete = async () => {
    if (await voidSale(view.sale.id)) setPanel(null)
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
                <ProductEmblem emblem={firstLine?.emblem ?? 'custom'} className="size-8" />
              </span>
              <div className="min-w-0">
                <DrawerTitle className="truncate text-h3">{title}</DrawerTitle>
                <p className="text-caption text-muted-foreground">
                  {formatTime(view.sale.createdAt, lang)}
                  {view.sale.clientName ? ` · ${view.sale.clientName}` : ''}
                  {saleFrom ? ` · ${saleFrom}` : ''}
                </p>
              </div>
            </div>
            <DrawerClose
              className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>

        <DrawerPanel className="flex flex-col gap-4 px-5 pb-2 pt-0">
          <div className="flex flex-wrap gap-2">
            {view.sale.orderState && (
              <StatusChip
                label={t(
                  view.sale.orderState === 'delivered' ? 'journal.delivered' : 'journal.order',
                )}
                tone="neutral"
              />
            )}
            {view.canceled && (
              <StatusChip
                label={t(
                  view.cancelKind === 'mistake' ? 'journal.deletedMistake' : 'journal.canceled',
                )}
                tone="danger"
              />
            )}
            {!hideCost && view.costPending && !view.canceled && (
              <StatusChip label={t('sheet.costPending')} tone="warning" />
            )}
            {!view.canceled && view.resteDa === 0 && (
              <StatusChip label={t('journal.paid')} tone="success" />
            )}
            {!view.canceled && view.resteDa > 0 && (
              <StatusChip
                label={`${t('journal.reste')} ${formatDa(view.resteDa)}`}
                tone="warning"
              />
            )}
          </div>

          {view.canceled && view.cancelKind === 'mistake' && (
            <p className="rounded-xl bg-secondary/60 px-3 py-2 text-[0.6875rem] leading-snug text-muted-foreground">
              {t('journal.deletedMistakeNote')}
            </p>
          )}

          {/* The sale note is the durable trace of an exchange: it is rendered
              once, muted, and never carries money. Skipped when empty. */}
          {view.sale.note ? (
            <p
              data-sale-note
              className="break-words rounded-xl bg-secondary/60 px-3 py-2 text-[0.6875rem] leading-snug text-muted-foreground"
            >
              {view.sale.note}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            <SectionLabel>{t('journal.lines')}</SectionLabel>
            {view.lines.map((line) => {
              const variantLabel = lineVariantLabel(line, lang)
              return (
                <div
                  key={line.id}
                  className="flex items-start gap-3 rounded-xl bg-secondary/60 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-caption font-semibold">
                      {lang === 'ar' ? line.nameAr : line.nameFr}
                    </p>
                    {/* The full variant label gets its own line and is never
                        truncated: the shade must stay readable. A ticket written
                        before colours renders its size alone (no invented shade).
                        A free/custom line has nothing to name: no empty line. */}
                    {variantLabel ? (
                      <p
                        data-line-variant
                        className="break-words text-[0.625rem] leading-snug text-muted-foreground"
                      >
                        {variantLabel}
                      </p>
                    ) : null}
                    <p className="text-[0.625rem] tabular-nums text-muted-foreground">
                      {line.qty} × {formatDa(line.unitPriceDa)}
                      {line.discountDa > 0 ? ` · −${formatDa(line.discountDa)}` : ''}
                    </p>
                    {!hideCost &&
                      (line.costDa == null ? (
                        view.canceled ? null : (
                          <button
                            type="button"
                            onClick={() => {
                              setCostLineId(line.id)
                              setCostDigits('')
                              setPanel('cost')
                            }}
                            className="mt-1 text-[0.625rem] font-semibold text-capital underline underline-offset-2"
                          >
                            {t('journal.resolveCost')}
                          </button>
                        )
                      ) : (
                        <p className="mt-0.5 text-[0.625rem] text-faint-foreground">
                          {t('journal.costHint')} {formatDa(line.costDa)}
                        </p>
                      ))}
                  </div>
                  <span className="text-caption font-semibold tabular-nums">
                    {formatDa(line.unitPriceDa * line.qty - line.discountDa)}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="flex flex-col gap-1 rounded-2xl bg-card p-4 shadow-card">
            <Row label={t('common.total')} value={formatDa(view.totalDa)} strong />
            <Row label={t('common.paid')} value={formatDa(view.paidDa)} />
            <Row
              label={t('journal.reste')}
              value={formatDa(view.resteDa)}
              tone={view.resteDa > 0 ? 'warning' : 'default'}
            />
            {!hideCost && (
              <>
                <div className="my-1 h-px bg-hairline" />
                <Row
                  label={t('sheet.margin')}
                  value={
                    view.costPending
                      ? t('sheet.costPending')
                      : `${view.marginDa >= 0 ? '+' : '−'}${formatDa(Math.abs(view.marginDa))} (${formatPct(view.marginPct)})`
                  }
                  tone={view.costPending ? 'warning' : view.marginDa < 0 ? 'danger' : 'success'}
                  strong
                />
              </>
            )}
          </div>

          {view.payments.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <SectionLabel>{t('journal.payments')}</SectionLabel>
              {view.payments.map((payment) => (
                <div
                  key={payment.id}
                  className="flex items-center justify-between rounded-xl bg-secondary/60 px-3 py-2 text-caption"
                >
                  <span className="text-muted-foreground">
                    {formatTime(payment.paidAt, lang)} ·{' '}
                    {t(
                      payment.kind === 'avance'
                        ? 'journal.avance'
                        : payment.kind === 'reste'
                          ? 'journal.reste'
                          : 'journal.paid',
                    )}
                  </span>
                  <span className="font-semibold tabular-nums">{formatDa(payment.amountDa)}</span>
                </div>
              ))}
            </div>
          )}

          {!view.canceled && (
            <div className="flex flex-col gap-2">
              {view.resteDa > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPanel(panel === 'collect' ? null : 'collect')
                    setCollectDigits(String(view.resteDa))
                  }}
                  className="h-12 w-full rounded-xl bg-primary text-caption font-semibold text-primary-foreground"
                >
                  {t('journal.collectReste')} · {formatDa(view.resteDa)}
                </button>
              )}

              <AnimatePresence initial={false}>
                {panel === 'collect' && (
                  <AnimatePresencePanel>
                    <div className="flex items-baseline justify-between rounded-xl bg-secondary/60 px-4 py-2.5">
                      <span className="text-caption text-muted-foreground">
                        {t('journal.collectAmount')}
                      </span>
                      <span className="text-h3 tabular-nums">
                        {formatDa(digitsToAmount(collectDigits))}
                      </span>
                    </div>
                    <Numpad
                      onDigit={(digit) =>
                        setCollectDigits((current) => (current === '0' ? digit : current + digit))
                      }
                      onBackspace={() => setCollectDigits((current) => current.slice(0, -1))}
                    />
                    <button
                      type="button"
                      disabled={busy || digitsToAmount(collectDigits) <= 0}
                      onClick={() => void collect()}
                      className="h-12 w-full rounded-xl bg-primary text-caption font-semibold text-primary-foreground disabled:opacity-40"
                    >
                      {t('common.confirm')}
                    </button>
                  </AnimatePresencePanel>
                )}
              </AnimatePresence>

              {view.sale.orderState !== 'delivered' &&
                (view.sale.orderState != null || hasPendingBedOrder) && (
                  <button
                    type="button"
                    onClick={() =>
                      void markSaleDelivered(view.sale.id).catch(() => {
                        toastManager.add({ title: t('toast.error'), type: 'error' })
                      })
                    }
                    className="h-12 w-full rounded-xl bg-secondary text-caption font-semibold text-foreground"
                  >
                    {t('journal.markDelivered')}
                  </button>
                )}

              {/* A delivered ticket is closed: an exchange after delivery would
                  create an order nobody can mark delivered again. */}
              {productVariants.length > 1 && view.sale.orderState !== 'delivered' && (
                <button
                  type="button"
                  onClick={() => {
                    if (panel === 'exchange') {
                      setPanel(null)
                      return
                    }
                    // Open on the variant the ticket holds today: the operator
                    // starts from reality, never from the model's default shade.
                    setExchangeVariantId(oldVariant?.id ?? null)
                    setPanel('exchange')
                  }}
                  className="h-12 w-full rounded-xl bg-secondary text-caption font-semibold text-foreground"
                >
                  {t('journal.exchange')}
                </button>
              )}

              <AnimatePresence initial={false}>
                {panel === 'exchange' && view.sale.orderState !== 'delivered' && (
                  <AnimatePresencePanel>
                    <p className="text-caption font-semibold">{t('sheet.newSize')}</p>
                    {view.lines.length > 1 && (
                      <p className="text-[0.625rem] font-semibold text-capital">
                        {t('journal.firstLineOnly')}
                      </p>
                    )}
                    <p className="text-[0.625rem] leading-snug text-muted-foreground">
                      {t('journal.exchangeHint')}
                    </p>
                    {/* Exactly one implementation of the size → colour → shade
                        picker: the one the sale sheet uses. Preselected on the
                        current variant, so the operator sees what changes. */}
                    <div className="rounded-2xl bg-card p-3 shadow-card">
                      <OptionPicker
                        variants={productVariants}
                        value={exchangeVariantId}
                        onChange={(variant) => setExchangeVariantId(variant.id)}
                        lang={lang}
                        idPrefix="exchange"
                      />
                    </div>
                    {exchangeTakesStock && (
                      <div className="flex flex-col gap-1.5">
                        <p className="text-caption font-semibold">{t('stock.source')}</p>
                        <FilterTabs
                          layoutId="journal-exchange-stock-source"
                          options={exchangeStockOptions}
                          value={exchangeStockSource}
                          onChange={chooseExchangeStockSource}
                        />
                      </div>
                    )}
                    {exchangeVariant && !exchangeUnchanged && (
                      <div
                        data-exchange-delta
                        className="flex items-center justify-between rounded-xl bg-card px-3 py-2 text-caption"
                      >
                        <span className="text-muted-foreground">{t('journal.ecart')}</span>
                        <span className="font-semibold tabular-nums">
                          {exchangeDeltaDa >= 0 ? '+' : '−'}
                          {formatDa(Math.abs(exchangeDeltaDa))}
                        </span>
                      </div>
                    )}
                    {exchangeNatureWarning && (
                      <p className="rounded-xl bg-capital-soft px-3 py-2 text-[0.625rem] font-semibold leading-snug text-capital">
                        {t(exchangeNatureWarning)}
                      </p>
                    )}
                    {exchangeUnchanged && (
                      <p data-exchange-same className="text-[0.625rem] text-muted-foreground">
                        {t('journal.exchangeSame')}
                      </p>
                    )}
                    <button
                      type="button"
                      data-exchange-confirm
                      disabled={busy || !exchangeVariant || exchangeUnchanged}
                      onClick={() => void applyExchange()}
                      className="h-11 w-full rounded-xl bg-foreground text-caption font-semibold text-background disabled:opacity-40"
                    >
                      {t('common.confirm')}
                    </button>
                  </AnimatePresencePanel>
                )}
              </AnimatePresence>

              {!hideCost && (
                <>
                  <button
                    type="button"
                    onClick={() => setPanel(panel === 'refund' ? null : 'refund')}
                    className="h-12 w-full rounded-xl bg-perte-soft text-caption font-semibold text-perte"
                  >
                    {t('journal.refund')}
                  </button>

                  <AnimatePresence initial={false}>
                    {panel === 'refund' && (
                      <AnimatePresencePanel>
                        <p className="text-caption font-semibold">{t('journal.refundReason')}</p>
                        <div className="flex flex-wrap gap-2">
                          {REFUND_REASONS.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setReason(item.id)}
                              aria-pressed={reason === item.id}
                              className={cn(
                                'min-h-9 rounded-full px-3 text-caption font-semibold',
                                reason === item.id
                                  ? 'bg-perte text-white'
                                  : 'bg-card text-foreground',
                              )}
                            >
                              {t(item.key)}
                            </button>
                          ))}
                        </div>
                        <input
                          value={refundNote}
                          onChange={(event) => setRefundNote(event.target.value)}
                          placeholder={t('journal.refundNote')}
                          className="h-11 rounded-xl bg-card px-3 text-body outline-none"
                        />
                        <p data-refund-hint className="text-[0.625rem] text-muted-foreground">
                          {t('journal.refund')} · {formatDa(refundableDa)}
                        </p>
                        <button
                          type="button"
                          disabled={busy || !reason}
                          onClick={() => void refund()}
                          className="h-11 w-full rounded-xl bg-perte text-caption font-semibold text-white disabled:opacity-40"
                        >
                          {t('journal.refundAndCancel')}
                        </button>
                      </AnimatePresencePanel>
                    )}
                  </AnimatePresence>
                </>
              )}

              {deleteBlocked === null ? (
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    data-delete-sale
                    onClick={() => setPanel(panel === 'delete' ? null : 'delete')}
                    className="flex h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-perte-soft text-caption font-semibold text-perte"
                  >
                    <Trash2Icon className="size-4" aria-hidden="true" />
                    {t('journal.deleteSale')}
                  </button>
                  <p className="text-center text-[0.625rem] text-faint-foreground">
                    {t('journal.deleteSaleHint')}
                  </p>
                </div>
              ) : (
                <p className="rounded-xl bg-capital-soft px-3 py-2 text-[0.6875rem] leading-snug text-capital">
                  {t(
                    deleteBlocked === 'line'
                      ? 'insights.deleteBlockedLine'
                      : 'insights.deleteBlocked',
                  )}
                </p>
              )}

              <AnimatePresence initial={false}>
                {panel === 'delete' && (
                  <AnimatePresencePanel>
                    <p className="text-caption leading-snug">{t('insights.deleteSheetBody')}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={voidBusy}
                        onClick={() => setPanel(null)}
                        className="h-11 flex-1 rounded-xl bg-card text-caption font-semibold text-foreground disabled:opacity-40"
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        data-delete-confirm
                        disabled={voidBusy}
                        onClick={() => void confirmDelete()}
                        className="h-11 flex-1 rounded-xl bg-perte text-caption font-semibold text-white disabled:opacity-40"
                      >
                        {t('journal.deleteConfirm')}
                      </button>
                    </div>
                  </AnimatePresencePanel>
                )}
              </AnimatePresence>
            </div>
          )}

          {view.canceled && view.cancelKind === 'mistake' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void restore()}
              className="h-12 w-full rounded-xl bg-secondary text-caption font-semibold text-foreground disabled:opacity-40"
            >
              {t('journal.restoreSale')}
            </button>
          )}

          {!hideCost && (
            <AnimatePresence initial={false}>
              {panel === 'cost' && (
                <AnimatePresencePanel>
                  <p className="text-caption font-semibold">{t('journal.costHint')}</p>
                  <div className="flex items-baseline justify-between rounded-xl bg-secondary/60 px-4 py-2.5">
                    <span className="text-caption text-muted-foreground">{t('sheet.cost')}</span>
                    <span className="text-h3 tabular-nums">
                      {formatDa(digitsToAmount(costDigits))}
                    </span>
                  </div>
                  <Numpad
                    onDigit={(digit) =>
                      setCostDigits((current) => (current === '0' ? digit : current + digit))
                    }
                    onBackspace={() => setCostDigits((current) => current.slice(0, -1))}
                  />
                  <button
                    type="button"
                    onClick={() => void saveCost()}
                    className="h-11 w-full rounded-xl bg-primary text-caption font-semibold text-primary-foreground"
                  >
                    {t('common.save')}
                  </button>
                </AnimatePresencePanel>
              )}
            </AnimatePresence>
          )}
        </DrawerPanel>
      </DrawerPopup>
    </Drawer>
  )
}

function AnimatePresencePanel({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="flex flex-col gap-2 overflow-hidden rounded-2xl bg-secondary/50 p-3"
    >
      {children}
    </motion.div>
  )
}

function Row({
  label,
  value,
  tone = 'default',
  strong = false,
}: {
  label: string
  value: string
  tone?: 'default' | 'success' | 'warning' | 'danger'
  strong?: boolean
}) {
  const color =
    tone === 'success'
      ? 'text-fayda'
      : tone === 'warning'
        ? 'text-capital'
        : tone === 'danger'
          ? 'text-perte'
          : 'text-foreground'

  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className={cn('text-caption', strong ? 'font-semibold' : 'text-muted-foreground')}>
        {label}
      </span>
      <span
        className={cn('text-caption tabular-nums', strong ? 'font-bold' : 'font-semibold', color)}
      >
        {value}
      </span>
    </div>
  )
}

function StatusChip({
  label,
  tone,
}: {
  label: string
  tone: 'neutral' | 'success' | 'warning' | 'danger'
}) {
  const styles =
    tone === 'success'
      ? 'bg-fayda-soft text-fayda'
      : tone === 'warning'
        ? 'bg-capital-soft text-capital'
        : tone === 'danger'
          ? 'bg-perte-soft text-perte'
          : 'bg-secondary text-muted-foreground'

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.625rem] font-bold uppercase tracking-[0.04em]',
        styles,
      )}
    >
      <span className="size-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
      {label}
    </span>
  )
}
