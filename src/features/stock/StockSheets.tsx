import { AnimatePresence, motion } from 'motion/react'
import { ChevronDownIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ProductEmblem } from '@/components/brand'
import { Numpad, SectionLabel } from '@/components/controls'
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
import { businessDateOf, formatDateShort } from '@/domain/dates'
import { formatNumber, sizeText } from '@/domain/money'
import { hasOptions, shadeLabel } from '@/domain/options'
import { rememberStockSource } from '@/lib/stock-source'
import type { StockId } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { anonymousQtyOf } from '@/domain/stock-view'
import { useStockIndex, useVariantOrders } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import {
  MOVEMENT_KIND_KEY,
  ORDER_STATE_KEY,
  movementLabelKey,
  quantityText,
  signedQuantityText,
  stockLabelKey,
} from './stock-ui'

type Panel = 'count' | 'receive' | 'remove' | 'move'

/** Which counter the sheet acts on: shelf pieces or pending orders (ADR 0015). */
export type StockSheetScope = 'shelf' | 'orders'

/** Stock is whole pieces: a typed field can never exceed this. */
const MAX_QTY = 9999

/** Digits from the pad become a quantity, never a money amount. */
function digitToQuantity(digits: string): number | null {
  if (digits === '') return null
  return Math.min(MAX_QTY, Number(digits))
}

function appendDigit(digits: string, digit: string): string {
  const next = `${digits}${digit}`.replace(/^0+(?=\d)/, '')
  return String(Math.min(MAX_QTY, Number(next)))
}

/** The repo refuses a bed count below the named orders (ADR 0013). */
function reconciliationOf(error: unknown): { namedQty: number } | null {
  if (error instanceof Error && error.name === 'StockCountNeedsReconciliationError') {
    const namedQty = (error as unknown as { namedQty?: unknown }).namedQty
    if (typeof namedQty === 'number') return { namedQty }
  }
  return null
}

/**
 * One article, both reserves together (ADR 0013): ONE big total, the two
 * reserves as small rows inside the sheet, order cards first for a bed.
 *
 * A mattress sheet counts, receives, removes and moves pieces. A bed sheet
 * lists WHO each pending bed belongs to (buyer, phone, date, reserve, shop)
 * with call / deliver right on the card, and counts pending orders. Nothing
 * here is money and nothing can block a sale.
 */
export function StockItemSheet({
  open,
  onClose,
  variantId,
  stockId: initialStockId,
  initialScope = 'shelf',
}: {
  open: boolean
  onClose: () => void
  variantId: string | null
  stockId: StockId
  initialScope?: StockSheetScope
}) {
  const { t, lang } = useI18n()
  const variants = useAppStore((state) => state.variants)
  const products = useAppStore((state) => state.products)
  const settings = useAppStore((state) => state.settings)
  const countStock = useAppStore((state) => state.countStock)
  const receiveStock = useAppStore((state) => state.receiveStock)
  const removeStock = useAppStore((state) => state.removeStock)
  const moveStock = useAppStore((state) => state.moveStock)
  const undoStock = useAppStore((state) => state.undoStock)
  const backfillImpact = useAppStore((state) => state.backfillImpact)
  const markSaleDelivered = useAppStore((state) => state.markSaleDelivered)
  const syncStock = useAppStore((state) => state.syncStock)
  const stockIndex = useStockIndex()
  const { orders, line, orphanLineIds } = useVariantOrders(open ? variantId : null)

  const [activeReserve, setActiveReserve] = useState<StockId>(initialStockId)
  const [panel, setPanel] = useState<Panel | null>(null)
  // ADR 0014: which counter a count panel writes — shelf pieces or orders.
  const [countScope, setCountScope] = useState<'shelf' | 'orders'>('shelf')
  // ADR 0015: the card the operator tapped decides what the footer offers.
  const [scope, setScope] = useState<StockSheetScope>(initialScope)
  const [detailsOpen, setDetailsOpen] = useState(false)
  // Reserve the operator was on when opening Déplacer: an inline count of the
  // OTHER reserve must not silently reverse the transfer direction (E2E bug).
  const [moveSource, setMoveSource] = useState<StockId | null>(null)
  const [digits, setDigits] = useState('')
  const [busy, setBusy] = useState(false)
  const [reconcileNamed, setReconcileNamed] = useState<number | null>(null)
  const pending = useRef(false)

  const variant = variantId ? variants.find((item) => item.id === variantId) : undefined
  const product = variant ? products.find((item) => item.id === variant.productId) : undefined
  const otherReserve: StockId = activeReserve === 'stock1' ? 'stock2' : 'stock1'

  /** History of BOTH reserves, newest first — an empty reserve can no longer hide the other one's movements. */
  const history = useMemo(() => {
    if (!variant) return []
    return (stockIndex.historyByVariant.get(variant.id) ?? []).slice(0, 8)
  }, [stockIndex, variant])

  /** The last manual action the operator can still undo (ADR 0013). */
  const undoableId = useMemo(() => {
    if (!variant) return null
    const rows = stockIndex.historyByVariant.get(variant.id) ?? []
    let latest: (typeof rows)[number] | null = null
    for (const row of rows) {
      if (!row.active || row.saleId !== null || row.saleLineId !== null) continue
      if (
        !latest ||
        row.createdAt > latest.createdAt ||
        (row.createdAt === latest.createdAt && row.id > latest.id)
      ) {
        latest = row
      }
    }
    return latest?.id ?? null
  }, [stockIndex, variant])

  // Another article is another operation: start clean, on the reserve the
  // screen opened with (the last one used for a sale).
  useEffect(() => {
    if (!open) return
    setPanel(null)
    setDigits('')
    setReconcileNamed(null)
    setMoveSource(null)
    setActiveReserve(initialStockId)
    setScope(initialScope)
    setDetailsOpen(false)
  }, [open, variantId, initialStockId, initialScope])

  const qty = digitToQuantity(digits)

  if (!variant || !line) return null

  // Legacy interpreter only: unmarked historical counts keep their old meaning.
  const madeToOrder = variant.availability === 'commande'
  const activeView = line.reserves[activeReserve]
  const otherView = line.reserves[otherReserve]
  const moveReady = activeView.counted && otherView.counted
  // The count panel speaks about the ACTIVE reserve AND the chosen scope
  // (ADR 0014): its expected quantity and gap, never the combined total.
  const panelQty = countScope === 'orders' ? activeView.orderQty : (activeView.qty ?? 0)
  const panelKnown = countScope === 'orders' ? true : activeView.counted
  const activeQty = panelQty
  const activeKnown = panelKnown
  const difference = qty === null ? null : qty - activeQty
  // ADR 0015: both counters always exist; the tapped card decides the actions.
  // The shelf is actionable for EVERY variant (a finished bed bought to sell
  // counts as pieces even when its catalogue default is Sur Commande).
  const showOrders = scope === 'orders'

  const canSubmit =
    panel !== null &&
    qty !== null &&
    !busy &&
    (panel === 'count' || (qty > 0 && (panel !== 'move' || moveReady)))

  const panelTitle =
    panel === 'count'
      ? t('stock.count')
      : panel === 'receive'
        ? t('stock.add')
        : panel === 'remove'
          ? t('stock.remove')
          : t('stock.moveTitle', { stock: t(stockLabelKey(otherReserve)) })

  const panelHint =
    panel === 'count'
      ? countScope === 'orders'
        ? t('stock.orderSheetHint')
        : t('stock.countHint')
      : panel === 'receive'
        ? t('stock.receptionHint')
        : panel === 'remove'
          ? t('stock.removeHint')
          : t('stock.moveHint')

  const ctaLabel =
    panel === 'receive'
      ? t('stock.add')
      : panel === 'remove'
        ? t('stock.remove')
        : panel === 'move'
          ? t('stock.move')
          : t('stock.saveCount')

  const pickReserve = (reserve: StockId) => {
    setActiveReserve(reserve)
    rememberStockSource(reserve)
  }

  const openPanel = async (next: Panel, scope: 'shelf' | 'orders' = 'shelf') => {
    if (next === 'count') {
      // An orders count reconciles the queue against the linked-shop mirror.
      if (scope === 'orders') await syncStock({ force: true })
      setCountScope(scope)
    }
    if (next === 'move') setMoveSource(activeReserve)
    setPanel((current) => (current === next ? null : next))
    setDigits('')
    setReconcileNamed(null)
  }

  const closePanel = () => {
    setPanel(null)
    setDigits('')
    setReconcileNamed(null)
    setMoveSource(null)
  }

  const pickScope = (next: StockSheetScope) => {
    setScope(next)
    if (panel !== null) closePanel()
  }

  const onDigit = (digit: string) => setDigits((current) => appendDigit(current, digit))
  const onBackspace = () => setDigits((current) => current.slice(0, -1))

  const submit = async () => {
    if (!canSubmit || pending.current || qty === null) return
    pending.current = true
    setBusy(true)
    try {
      if (panel === 'count') {
        await countStock({
          variantId: variant.id,
          stockId: activeReserve,
          countedQty: qty,
          countScope,
        })
      } else if (panel === 'receive') {
        await receiveStock({ variantId: variant.id, stockId: activeReserve, qty })
      } else if (panel === 'remove') {
        await removeStock({ variantId: variant.id, stockId: activeReserve, qty })
      } else {
        await moveStock({
          variantId: variant.id,
          fromStockId: activeReserve,
          toStockId: otherReserve,
          qty,
        })
      }
      toastManager.add({ title: t('stock.saved'), type: 'success' })
      // Arriving from « Déplacer » via an inline count: go back to the move
      // panel ON the source reserve the operator started from — the transfer
      // must never silently reverse direction after counting the other side.
      if (panel === 'count' && moveSource) {
        pickReserve(moveSource)
        setMoveSource(null)
        setPanel('move')
        setDigits('')
        setReconcileNamed(null)
      } else {
        closePanel()
      }
    } catch (error) {
      const reconcile = reconciliationOf(error)
      if (reconcile) {
        setReconcileNamed(reconcile.namedQty)
      } else {
        toastManager.add({ title: t('stock.error'), type: 'error' })
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const undoLast = async () => {
    if (!undoableId || busy) return
    setBusy(true)
    try {
      const undone = await undoStock(undoableId)
      toastManager.add(
        undone
          ? { title: t('stock.undone'), type: 'success' }
          : { title: t('stock.cannotUndo'), type: 'error' },
      )
    } catch {
      toastManager.add({ title: t('stock.cannotUndo'), type: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const repairOrphans = async () => {
    if (busy || orphanLineIds.length === 0) return
    setBusy(true)
    try {
      for (const saleLineId of orphanLineIds) {
        await backfillImpact({ saleLineId, stockId: activeReserve })
      }
      toastManager.add({ title: t('stock.repaired'), type: 'success' })
    } catch {
      toastManager.add({ title: t('stock.error'), type: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const deliver = async (saleId: string) => {
    if (busy || !saleId) return
    setBusy(true)
    try {
      await markSaleDelivered(saleId)
      toastManager.add({ title: t('stock.saved'), type: 'success' })
    } catch {
      toastManager.add({ title: t('stock.error'), type: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const showNumpad = !(panel === 'move' && !moveReady)
  const uncountedForMove = !activeView.counted
    ? activeReserve
    : !otherView.counted
      ? otherReserve
      : null
  const countNamedHere = orders.filter((order) => order.stockId === activeReserve).length
  // ADR 0015: the buyer cards follow the chosen reserve (the home row that
  // was tapped). The other reserve's orders stay visible as a count on the
  // orders card, never as another man's card in the wrong stock.
  const visibleOrders = orders.filter((order) => order.stockId === activeReserve)
  const activeAnonymousQty = anonymousQtyOf(
    stockIndex,
    variant.id,
    activeReserve,
    variant.availability,
  )

  const productName = product ? (lang === 'ar' ? product.nameAr : product.nameFr) : ''
  const variantShade = hasOptions(variant) ? shadeLabel(variant, lang) : ''

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="gap-1 px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-secondary">
                <ProductEmblem emblem={product?.emblem ?? 'custom'} className="size-8" />
              </span>
              <div className="min-w-0">
                <DrawerTitle className="truncate text-h3">
                  {productName || t('stock.title')}
                </DrawerTitle>
                <p
                  className={cn(
                    'mt-0.5 text-caption text-muted-foreground',
                    variantShade && 'leading-snug',
                  )}
                >
                  <span dir="ltr" className="tabular-nums">
                    {sizeText(variant.sizeLabel)}
                  </span>
                  {variantShade && (
                    <>
                      {' · '}
                      <bdi>{variantShade}</bdi>
                    </>
                  )}
                  {' · '}
                  <bdi>{t(stockLabelKey(activeReserve))}</bdi>
                  {' · '}
                  <bdi>
                    {scope === 'shelf' ? t('stock.inStockSection') : t('stock.onOrderSection')}
                  </bdi>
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
          {/* ADR 0016: which reserve? In the FIXED header, labels only — the
              numbers live in the two counter cards below, so a pill can
              never be misread and never scrolls away. */}
          <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label={t('stock.source')}>
            {(['stock1', 'stock2'] as const).map((reserve) => {
              const active = reserve === activeReserve
              return (
                <button
                  key={reserve}
                  type="button"
                  aria-pressed={active}
                  data-stock-reserve={reserve}
                  onClick={() => pickReserve(reserve)}
                  className={cn(
                    'flex min-h-12 items-center justify-center rounded-xl px-2 text-caption font-semibold transition-transform active:scale-[0.98]',
                    active ? 'bg-foreground text-background' : 'bg-secondary/60 text-foreground',
                  )}
                >
                  {t(stockLabelKey(reserve))}
                </button>
              )
            })}
          </div>
        </DrawerHeader>

        <DrawerPanel className="flex flex-col gap-4 px-5 pb-28 pt-0">
          {/* The two counters of the ACTIVE reserve, always both visible.
              Tap a card to act on it: the footer follows the tapped card. */}
          <div
            className="flex flex-col gap-2"
            role="group"
            aria-label={t(stockLabelKey(activeReserve))}
          >
            <button
              type="button"
              aria-pressed={scope === 'shelf'}
              data-stock-scope-card="shelf"
              onClick={() => pickScope('shelf')}
              className={cn(
                'flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-start transition-transform active:scale-[0.99]',
                scope === 'shelf'
                  ? 'bg-foreground text-background shadow-card'
                  : 'bg-secondary/60 text-foreground',
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold">{t('stock.inStockSection')}</span>
                <span
                  className={cn(
                    'text-caption font-medium leading-snug',
                    scope === 'shelf' ? 'opacity-80' : 'text-muted-foreground',
                  )}
                >
                  {t('stock.inStockSectionSub')}
                </span>
                {!activeView.counted && (
                  <span
                    className={cn(
                      'mt-0.5 text-caption font-semibold',
                      scope === 'shelf' ? 'opacity-90' : 'text-muted-foreground',
                    )}
                  >
                    {t('stock.notCounted')}
                  </span>
                )}
              </span>
              <span dir="ltr" className="shrink-0 text-[2rem] font-bold leading-none tabular-nums">
                {activeView.counted ? formatNumber(activeView.qty ?? 0) : '—'}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={scope === 'orders'}
              data-stock-scope-card="orders"
              onClick={() => pickScope('orders')}
              className={cn(
                'flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-start transition-transform active:scale-[0.99]',
                scope === 'orders'
                  ? 'bg-foreground text-background shadow-card'
                  : 'bg-secondary/60 text-foreground',
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold">{t('stock.onOrderSection')}</span>
                <span
                  className={cn(
                    'text-caption font-medium leading-snug',
                    scope === 'orders' ? 'opacity-80' : 'text-muted-foreground',
                  )}
                >
                  {t('stock.orderSheetHint')}
                </span>
                {otherView.orderQty > 0 && (
                  <span
                    className={cn(
                      'mt-0.5 text-caption font-semibold tabular-nums',
                      scope === 'orders' ? 'opacity-90' : 'text-muted-foreground',
                    )}
                  >
                    {t('stock.otherReserve', {
                      stock: t(stockLabelKey(otherReserve)),
                      n: quantityText(otherView.orderQty),
                    })}
                  </span>
                )}
              </span>
              <span dir="ltr" className="shrink-0 text-[2rem] font-bold leading-none tabular-nums">
                {formatNumber(activeView.orderQty)}
              </span>
            </button>

            {line.unexplainedQty > 0 && (
              <p className="text-caption font-medium leading-snug text-capital">
                {t('stock.ordersToCheck', { n: quantityText(line.unexplainedQty) })}
              </p>
            )}
            {/* ADR 0017: a movement received after the count but stamped
                before it must never stay silent — recount to resettle. */}
            {activeView.lateCount > 0 && (
              <div className="rounded-xl bg-capital-soft px-3 py-2.5" data-stock-late-warning="">
                <p className="text-caption font-semibold tabular-nums text-capital">
                  {t('stock.lateAfterCount', { n: quantityText(activeView.lateCount) })}
                </p>
                <p className="mt-1 text-caption leading-snug text-muted-foreground">
                  {t('stock.lateHint')}
                </p>
              </div>
            )}
          </div>

          {/* Pending beds: WHO each bed belongs to, first. Never money.
              ADR 0014: shown for every variant with order activity, whatever
              its default nature. */}
          {showOrders && panel === null && (
            <div className="flex flex-col gap-2">
              <SectionLabel
                trailing={
                  visibleOrders.length > 0 ? (
                    <span className="text-[0.625rem] tabular-nums text-faint-foreground">
                      {visibleOrders.length}
                    </span>
                  ) : undefined
                }
              >
                {t('stock.ordersTitle')}
              </SectionLabel>
              {visibleOrders.length === 0 && activeAnonymousQty === 0 ? (
                <p className="rounded-xl bg-secondary/40 px-3 py-2.5 text-caption text-muted-foreground">
                  {t('common.none')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {visibleOrders.map((order) => (
                    <li key={order.saleLineId} className="rounded-xl bg-secondary/50 px-3 py-2">
                      <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-caption font-semibold">
                            {order.clientName ??
                              (order.shop === 'linked'
                                ? t('stock.orderLinkedShop')
                                : t('stock.orderNoName'))}
                          </span>
                          <span className="block truncate text-[0.625rem] tabular-nums text-faint-foreground">
                            {order.qty > 1 && (
                              <>
                                <span dir="ltr">× {formatNumber(order.qty)}</span>
                                {' · '}
                              </>
                            )}
                            <span dir="ltr">{order.clientPhone ?? '—'}</span>
                            {' · '}
                            {formatDateShort(
                              businessDateOf(new Date(order.createdAt), settings.dayStartHour),
                              lang,
                            )}
                            {' · '}
                            {t(stockLabelKey(order.stockId))}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          {order.orderState && (
                            <span className="rounded-full bg-card px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                              {t(ORDER_STATE_KEY[order.orderState])}
                            </span>
                          )}
                          <span className="rounded-full bg-card px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                            {order.shop === 'linked'
                              ? t('stock.orderLinkedShop')
                              : t(stockLabelKey(order.stockId))}
                          </span>
                        </span>
                      </div>
                      {order.lineNote && (
                        <p className="mt-1 line-clamp-2 text-[0.625rem] font-medium leading-snug text-foreground">
                          {order.lineNote}
                        </p>
                      )}
                      {order.note && (
                        <p className="mt-1 line-clamp-2 text-[0.625rem] leading-snug text-muted-foreground">
                          {order.note}
                        </p>
                      )}
                      <div className="mt-2 flex gap-2">
                        {order.clientPhone && (
                          <a
                            href={`tel:${order.clientPhone}`}
                            className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-card px-3 text-caption font-semibold text-foreground"
                          >
                            {t('stock.call')}
                          </a>
                        )}
                        {order.shop === 'own' &&
                          order.orderState !== 'delivered' &&
                          order.saleId && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void deliver(order.saleId)}
                              className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-primary px-3 text-caption font-semibold text-primary-foreground transition-transform active:scale-[0.99] disabled:opacity-50"
                            >
                              {t('stock.deliverOrder')}
                            </button>
                          )}
                      </div>
                    </li>
                  ))}
                  {activeAnonymousQty > 0 && (
                    <li className="rounded-xl bg-secondary/40 px-3 py-2 text-caption text-muted-foreground">
                      {t('stock.orderBaseline', { n: quantityText(activeAnonymousQty) })}
                    </li>
                  )}
                </ul>
              )}
              {visibleOrders.some((order) => order.shop === 'linked') && (
                <p className="text-[0.6875rem] leading-snug text-muted-foreground">
                  {t('stock.orderLinkedHint')}
                </p>
              )}
            </div>
          )}

          <AnimatePresence initial={false} mode="wait">
            {panel !== null && (
              <motion.div
                key={panel}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div role="group" aria-label={panelTitle} className="flex flex-col gap-3">
                  <SectionLabel>{panelTitle}</SectionLabel>
                  <p className="text-caption leading-snug text-muted-foreground">{panelHint}</p>

                  {panel === 'count' && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption tabular-nums">
                      {activeKnown ? (
                        <>
                          <span className="text-muted-foreground">
                            {t('stock.expected', { n: quantityText(activeQty) })}
                          </span>
                          {difference !== null && (
                            <span
                              className={cn(
                                'font-semibold',
                                difference < 0
                                  ? 'text-capital'
                                  : difference > 0
                                    ? 'text-foreground'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {t('stock.difference', { n: signedQuantityText(difference) })}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground">{t('stock.notCounted')}</span>
                      )}
                    </div>
                  )}

                  {panel === 'move' && !moveReady && uncountedForMove && (
                    <div className="rounded-xl bg-secondary/60 px-3 py-2">
                      <p className="text-caption leading-snug text-muted-foreground">
                        {t('stock.moveNeedsCount')}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          pickReserve(uncountedForMove)
                          setPanel('count')
                          setDigits('')
                        }}
                        className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl bg-card px-3 text-caption font-semibold text-foreground"
                      >
                        {t('stock.countFirstForMove', {
                          stock: t(stockLabelKey(uncountedForMove)),
                        })}
                      </button>
                    </div>
                  )}

                  {panel === 'count' && reconcileNamed !== null && (
                    <div className="rounded-xl bg-capital-soft px-3 py-2.5" data-stock-reconcile="">
                      <p className="text-caption font-semibold">{t('stock.reconcileTitle')}</p>
                      <p className="mt-1 text-caption leading-snug text-muted-foreground">
                        {t('stock.reconcileBody', {
                          counted: quantityText(qty ?? 0),
                          named: quantityText(reconcileNamed),
                        })}
                      </p>
                      <ul className="mt-2 flex flex-col gap-1.5">
                        {orders
                          .filter(
                            (order) => order.shop === 'own' && order.stockId === activeReserve,
                          )
                          .map((order) => (
                            <li
                              key={order.saleLineId}
                              className="flex items-center justify-between gap-2 rounded-xl bg-card px-3 py-1.5"
                            >
                              <span className="min-w-0 truncate text-caption font-semibold">
                                {order.clientName ?? t('stock.orderNoName')}
                              </span>
                              {order.saleId && order.orderState !== 'delivered' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void deliver(order.saleId)}
                                  className="flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-primary px-3 text-caption font-semibold text-primary-foreground disabled:opacity-50"
                                >
                                  {t('stock.deliverOrder')}
                                </button>
                              )}
                            </li>
                          ))}
                      </ul>
                      <p className="mt-2 text-[0.6875rem] tabular-nums text-faint-foreground">
                        {t('stock.inOther', {
                          stock: t(stockLabelKey(activeReserve)),
                          n: quantityText(countNamedHere),
                        })}
                      </p>
                      <button
                        type="button"
                        onClick={closePanel}
                        className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl bg-card px-3 text-caption font-semibold text-foreground"
                      >
                        {t('stock.reconcileStillThere')}
                      </button>
                    </div>
                  )}

                  {showNumpad && (
                    <>
                      <div className="flex items-center justify-between gap-3 rounded-xl bg-secondary/60 px-4 py-3">
                        <span className="text-caption font-medium text-muted-foreground">
                          {t('stock.entryTitle')}
                        </span>
                        <span dir="ltr" className="text-h2 font-semibold tabular-nums">
                          {qty === null ? '—' : formatNumber(qty)}
                        </span>
                      </div>
                      <Numpad onDigit={onDigit} onBackspace={onBackspace} disabled={busy} />
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {panel === null && (
            <div className="flex flex-col gap-2">
              {/* ADR 0015: traceability stays one tap away, never in the face
                  of the daily counting / ordering work above. */}
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((current) => !current)}
                className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl bg-secondary/50 px-3 text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
              >
                <span>
                  {t('stock.details')}
                  {history.length > 0 && (
                    <span className="ms-1.5 tabular-nums text-faint-foreground">
                      {formatNumber(history.length)}
                    </span>
                  )}
                </span>
                <ChevronDownIcon
                  className={cn(
                    'size-5 shrink-0 text-muted-foreground transition-transform duration-200',
                    detailsOpen && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              </button>
              {detailsOpen && (
                <div className="flex flex-col gap-2">
                  <SectionLabel>{t('stock.history')}</SectionLabel>
                  {history.length === 0 ? (
                    <p className="rounded-xl bg-secondary/40 px-3 py-2.5 text-caption text-muted-foreground">
                      {t('common.none')}
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {history.map((movement) => {
                        const releasedByDelivery =
                          !movement.active && movement.deactivatedBy === 'delivered'
                        const bedBaselineRow =
                          movement.kind === 'inventaire' &&
                          (movement.countScope === 'orders' ||
                            (movement.countScope == null && madeToOrder))
                        const shownQty =
                          movement.kind === 'transfert' ? movement.deltaQty : movement.deltaQty
                        return (
                          <li
                            key={movement.id}
                            className="flex items-center justify-between gap-3 rounded-xl bg-secondary/50 px-3 py-2"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-caption font-semibold">
                                {t(movementLabelKey(movement.kind, movement.deltaQty))}
                                {!movement.active && (
                                  <span className="ms-1.5 text-[0.625rem] font-medium text-muted-foreground">
                                    {movement.deactivatedBy === 'delivered'
                                      ? t('stock.deliveredTag')
                                      : movement.saleId == null
                                        ? // Manual undo (ADR 0013): not a canceled sale.
                                          t('stock.undoneAction')
                                        : t('stock.canceledSale')}
                                  </span>
                                )}
                              </span>
                              <span className="block truncate text-[0.625rem] tabular-nums text-faint-foreground">
                                {formatDateShort(movement.businessDate, lang)}
                                {` · ${t(stockLabelKey(movement.stockId))}`}
                                {bedBaselineRow && (
                                  <>
                                    {' · '}
                                    {t('stock.orderBaseline', {
                                      n: quantityText(Math.max(0, movement.deltaQty)),
                                    })}
                                  </>
                                )}
                                {movement.toStockId && (
                                  <>
                                    {' · '}
                                    {t('stock.moveTitle', {
                                      stock: t(stockLabelKey(movement.toStockId)),
                                    })}
                                  </>
                                )}
                              </span>
                            </span>
                            <span
                              dir="ltr"
                              className={cn(
                                'shrink-0 text-caption font-semibold tabular-nums',
                                movement.active
                                  ? 'text-foreground'
                                  : releasedByDelivery
                                    ? 'text-muted-foreground'
                                    : 'text-faint-foreground line-through',
                              )}
                            >
                              {bedBaselineRow
                                ? '—'
                                : movement.kind === 'inventaire'
                                  ? quantityText(movement.deltaQty)
                                  : signedQuantityText(
                                      movement.active ? shownQty : movement.deltaQty,
                                    )}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {orphanLineIds.length > 0 && (
                    <div className="rounded-xl bg-secondary/40 px-3 py-2.5">
                      <p className="text-caption leading-snug text-muted-foreground">
                        {t('stock.orphanHint', { n: quantityText(orphanLineIds.length) })}
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void repairOrphans()}
                        className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl bg-card px-3 text-caption font-semibold text-foreground disabled:opacity-50"
                      >
                        {t('stock.repairOrphans', { n: quantityText(orphanLineIds.length) })}
                      </button>
                    </div>
                  )}
                  {undoableId && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void undoLast()}
                      className="flex min-h-12 w-full items-center justify-center rounded-xl bg-secondary px-3 text-caption font-semibold text-foreground disabled:opacity-50"
                    >
                      {t('stock.undoLast')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </DrawerPanel>

        <DrawerFooter
          variant="bare"
          className="flex flex-col border-t border-hairline bg-card px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3"
        >
          {panel === null ? (
            scope === 'orders' ? (
              <button
                type="button"
                onClick={() => void openPanel('count', 'orders')}
                className="flex min-h-12 w-full items-center justify-center rounded-xl bg-secondary px-3 text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
              >
                {t('stock.countOrdersIn', { stock: t(stockLabelKey(activeReserve)) })}
              </button>
            ) : (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void openPanel('count', 'shelf')}
                  className="flex h-16 w-full items-center justify-center rounded-2xl bg-primary px-3 text-body-lg font-semibold text-primary-foreground shadow-card transition-transform active:scale-[0.99]"
                >
                  {t('stock.countShelfIn', { stock: t(stockLabelKey(activeReserve)) })}
                </button>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void openPanel('receive')}
                    className="flex min-h-12 items-center justify-center rounded-xl bg-secondary px-1 text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
                  >
                    {t('common.add')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPanel('move')}
                    className="flex min-h-12 items-center justify-center rounded-xl bg-secondary px-1 text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
                  >
                    {t('stock.move')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPanel('remove')}
                    className="flex min-h-12 items-center justify-center rounded-xl bg-secondary px-1 text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
                  >
                    {t('stock.remove')}
                  </button>
                </div>
              </div>
            )
          ) : (
            <>
              <button
                type="button"
                disabled={!canSubmit}
                aria-busy={busy}
                onClick={() => void submit()}
                className="flex h-16 w-full items-center justify-center rounded-2xl bg-primary text-body-lg font-semibold text-primary-foreground shadow-card transition-transform active:scale-[0.99] disabled:opacity-50"
              >
                {ctaLabel}
              </button>
              <button
                type="button"
                onClick={closePanel}
                className="mt-1 min-h-11 w-full rounded-xl text-caption font-semibold text-muted-foreground"
              >
                {t('common.cancel')}
              </button>
            </>
          )}
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

// Re-exported for history rows built elsewhere (kept for compatibility).
export { MOVEMENT_KIND_KEY }
