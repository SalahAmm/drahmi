import { AnimatePresence, motion } from 'motion/react'
import { XIcon } from 'lucide-react'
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
import { OTHER_STOCK, cellOf, contributionTo, pendingQtyOf, type StockIndex } from '@/domain/stock'
import type { StockId } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useBedOrders, useStockIndex } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import {
  MOVEMENT_KIND_KEY,
  ORDER_STATE_KEY,
  quantityText,
  signedQuantityText,
  stockLabelKey,
} from './stock-ui'

type Panel = 'count' | 'receive' | 'move'

/** Stock is whole pieces: a typed field can never exceed this. */
const MAX_QTY = 9999

/** Digits from the pad become a quantity, never a money amount. */
function digitToQuantity(digits: string): number | null {
  if (digits === '') return null
  return Math.min(MAX_QTY, Number(digits))
}

function appendDigit(digits: string, digit: string): string {
  // Strip the padding zeros of `000` / `0` presses, then clamp.
  const next = `${digits}${digit}`.replace(/^0+(?=\d)/, '')
  return String(Math.min(MAX_QTY, Number(next)))
}

/**
 * One article of one reserve: its quantity, its ledger operations and its
 * recent history. Identical chrome to the sale sheet (handle, header, scrolling
 * panel, sticky action).
 *
 * A mattress sheet counts, receives and moves pieces. A bed sheet counts sold
 * orders that are not delivered yet: it only offers « Compter » and lists the
 * buyers behind the count, read-only — never a price, never a physical shelf.
 * Nothing here is money and nothing lets a short or uncounted cell block a
 * sale: an operation is only disabled while its own quantity field is unusable.
 */
export function StockItemSheet({
  open,
  onClose,
  variantId,
  stockId,
}: {
  open: boolean
  onClose: () => void
  variantId: string | null
  stockId: StockId
}) {
  const { t, lang } = useI18n()
  const variants = useAppStore((state) => state.variants)
  const products = useAppStore((state) => state.products)
  const settings = useAppStore((state) => state.settings)
  const countStock = useAppStore((state) => state.countStock)
  const receiveStock = useAppStore((state) => state.receiveStock)
  const moveStock = useAppStore((state) => state.moveStock)
  const stockIndex: StockIndex = useStockIndex()
  // Pending bed orders of this cell, joined to their buyer. Pure projection:
  // the stock ledger keeps quantities, the sale keeps the customer. Read-only.
  // `pendingQty` is the bed's work queue (starting count + every active order);
  // `counted` says whether the operator already verified that queue.
  const {
    orders,
    namedQty,
    unnamedQty,
    pendingQty: bedPendingQty,
    counted: bedCounted,
    // The join runs only while the sheet is visibly open: a closed sheet must not
    // keep a ledger projection alive for every write.
  } = useBedOrders(open ? variantId : null, stockId)

  const [panel, setPanel] = useState<Panel | null>(null)
  const [digits, setDigits] = useState('')
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap
  // from writing two ledger rows.
  const pending = useRef(false)

  const variant = variantId ? variants.find((item) => item.id === variantId) : undefined
  const product = variant ? products.find((item) => item.id === variant.productId) : undefined
  const otherStockId = OTHER_STOCK[stockId]

  /**
   * The rows that actually moved this reserve, newest first. A sale made from
   * the other reserve, or a transfer that does not touch this one, is not
   * "how this shelf got its quantity" and stays out. A cancelled sale keeps
   * its trace, struck through.
   */
  const history = useMemo(() => {
    if (!variant) return []
    return (stockIndex.historyByVariant.get(variant.id) ?? [])
      .map((movement) => ({ movement, qty: contributionTo(movement, stockId) }))
      .filter(({ movement, qty }) => {
        // A count belongs to the reserve it was read in: the other reserve's
        // inventory contributes 0 to this one and must not appear in its
        // history.
        if (movement.kind === 'inventaire') {
          return movement.active && movement.stockId === stockId
        }
        // A cancelled sale keeps its trace only in the reserve it left.
        return movement.active ? qty !== 0 : movement.stockId === stockId
      })
      .slice(0, 8)
  }, [stockIndex, variant, stockId])

  // Another article or another reserve is another operation: start clean.
  useEffect(() => {
    if (!open) return
    setPanel(null)
    setDigits('')
  }, [open, variantId, stockId])

  const qty = digitToQuantity(digits)

  if (!variant) return null

  const cell = cellOf(stockIndex, variant.id, stockId)
  const otherCell = cellOf(stockIndex, variant.id, otherStockId)
  const otherLabel = t(stockLabelKey(otherStockId))
  // A bed is counted in pending orders, never in pieces on a shelf: its sheet
  // says so, only offers « Compter », and lists the buyers it represents.
  const madeToOrder = variant.availability === 'commande'
  // A bed's big number is its work queue: the unnamed starting count plus every
  // active pending order, even one sold before the operator counted the cell.
  // A mattress keeps the shelf rule (`cellOf`): a count reads physical pieces.
  const counted = madeToOrder ? bedCounted : cell.counted
  const displayedQty = madeToOrder ? bedPendingQty : cell.qty
  // The other reserve must speak the same language as this sheet: for a bed it
  // is a pending-order queue too, never `cellOf`'s frozen absolute-baseline
  // quantity that would disagree with the orders the operator sees.
  const otherPending = madeToOrder ? pendingQtyOf(stockIndex, variant.id, otherStockId) : null
  const otherDisplayed = otherPending ? Math.max(0, otherPending.qty) : otherCell.qty
  const otherCounted = otherPending ? otherPending.counted : otherCell.counted
  const moveReady = cell.counted && otherCell.counted
  const difference = qty === null ? null : qty - displayedQty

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
        : t('stock.moveTitle', { stock: otherLabel })

  const panelHint =
    panel === 'count'
      ? madeToOrder
        ? t('stock.orderSheetHint')
        : t('stock.countHint')
      : panel === 'receive'
        ? t('stock.receptionHint')
        : t('stock.moveHint')

  const ctaLabel =
    panel === 'receive' ? t('stock.add') : panel === 'move' ? t('stock.move') : t('stock.saveCount')

  const openPanel = async (next: Panel) => {
    if (next === 'count') {
      // A bed count reconciles the queue against the linked-shop mirror: wait
      // for a fresh read so a slow fetch cannot let a pre-count order or
      // delivery land after the number was just captured. Offline keeps the
      // last mirror; the screen's freshness caption says so.
      await useAppStore.getState().syncStock({ force: true })
    }
    setPanel((current) => (current === next ? null : next))
    setDigits('')
  }

  const closePanel = () => {
    setPanel(null)
    setDigits('')
  }

  const onDigit = (digit: string) => setDigits((current) => appendDigit(current, digit))
  const onBackspace = () => setDigits((current) => current.slice(0, -1))

  const submit = async () => {
    if (!canSubmit || pending.current || qty === null) return
    pending.current = true
    setBusy(true)
    try {
      if (panel === 'count') {
        await countStock({ variantId: variant.id, stockId, countedQty: qty })
      } else if (panel === 'receive') {
        await receiveStock({ variantId: variant.id, stockId, qty })
      } else {
        await moveStock({
          variantId: variant.id,
          fromStockId: stockId,
          toStockId: otherStockId,
          qty,
        })
      }
      toastManager.add({ title: t('stock.saved'), type: 'success' })
      // The store refreshed: the quantity below is already the new one. Keep
      // the sheet open so the operator sees the result of his tap.
      closePanel()
    } catch {
      toastManager.add({ title: t('stock.error'), type: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const productName = product ? (lang === 'ar' ? product.nameAr : product.nameFr) : ''
  const reserveLabel = t(stockLabelKey(stockId))
  // A coloured variant names its shade in the sheet's subtitle: the sheet is
  // scoped to one variant, so the shade is the only thing the operator cannot
  // read from the product name alone. Empty for a colourless article: its
  // subtitle keeps today's exact wording.
  const variantShade = hasOptions(variant) ? shadeLabel(variant, lang) : ''
  const showNumpad = !(panel === 'move' && !moveReady)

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
                    // A shade segment can wrap to two lines at 375: only then
                    // does the line-height matter. A colourless article keeps
                    // today's exact subtitle.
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
                  )}{' '}
                  · {reserveLabel}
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

        <DrawerPanel className="flex flex-col gap-4 px-5 pb-28 pt-0">
          <div className="rounded-2xl bg-secondary/60 px-4 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {madeToOrder ? t('stock.onOrderShort') : reserveLabel}
              </p>
              {counted && (
                <span className="rounded-full bg-card px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                  {t('stock.countedAt')}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              {counted ? (
                <span
                  dir="ltr"
                  className="text-[2.375rem] font-bold leading-none tracking-[-0.04em] tabular-nums"
                >
                  {formatNumber(displayedQty)}
                </span>
              ) : (
                <span className="text-h2 font-semibold leading-none text-muted-foreground">
                  {t('stock.notCounted')}
                </span>
              )}
            </div>
            {madeToOrder && (
              <p className="mt-1.5 text-caption font-medium leading-snug text-muted-foreground">
                {t('stock.orderSheetHint')}
              </p>
            )}
            {madeToOrder && namedQty > bedPendingQty && (
              // The operator counted fewer orders than the ledger already
              // names: the count is honest about the queue, the sales are still
              // open. Explain instead of silently showing a total the list
              // contradicts.
              <p className="mt-1.5 text-caption font-medium leading-snug text-capital">
                {t('stock.orderGap', { n: quantityText(namedQty - bedPendingQty) })}
              </p>
            )}
            <p className="mt-1.5 text-caption font-medium tabular-nums text-muted-foreground">
              {otherCounted
                ? t('stock.inOther', {
                    stock: otherLabel,
                    n: quantityText(otherDisplayed),
                  })
                : t('stock.notCountedShort')}
            </p>
          </div>

          {!cell.counted && panel === null && !madeToOrder && (
            <p className="text-caption leading-snug text-muted-foreground">
              {t('stock.uncountedHint')}
            </p>
          )}

          {/* Pending beds: the buyer list is read-only and never shows money.
              It reconciles the counted cell with the orders sold through the
              app; the leftover is the operator's initial count, shown plainly
              instead of silently disagreeing with the total. */}
          {madeToOrder && panel === null && (
            <div className="flex flex-col gap-2">
              <SectionLabel
                trailing={
                  namedQty > 0 ? (
                    <span className="text-[0.625rem] tabular-nums text-faint-foreground">
                      {namedQty}
                    </span>
                  ) : undefined
                }
              >
                {t('stock.ordersTitle')}
              </SectionLabel>
              {orders.length === 0 && unnamedQty === 0 ? (
                <p className="rounded-xl bg-secondary/40 px-3 py-2.5 text-caption text-muted-foreground">
                  {t('common.none')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {orders.map((order) => (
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
                            {/* The shade opens the line: the buyer list is the
                                only place where two pending beds of the same
                                model could be compared, so it must say which
                                shade each order was sold in (BRIEF §4.3). */}
                            {variantShade && (
                              <>
                                <bdi>{variantShade}</bdi>
                                {' · '}
                              </>
                            )}
                            {/* One row may hold several beds: show the count so
                                the list reconciles with « N en commande ». */}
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
                          </span>
                        </span>
                        {order.orderState && (
                          <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                            {t(ORDER_STATE_KEY[order.orderState])}
                          </span>
                        )}
                      </div>
                      {order.deliveryDate && (
                        <p className="mt-1 text-[0.625rem] text-muted-foreground">
                          {t('journal.livraison')} ·{' '}
                          <span dir="ltr" className="tabular-nums">
                            {formatDateShort(order.deliveryDate, lang)}
                          </span>
                        </p>
                      )}
                      {order.note && (
                        <p className="mt-1 line-clamp-2 text-[0.625rem] leading-snug text-muted-foreground">
                          {order.note}
                        </p>
                      )}
                    </li>
                  ))}
                  {unnamedQty > 0 && (
                    <li className="rounded-xl bg-secondary/40 px-3 py-2 text-caption text-muted-foreground">
                      {t('stock.orderBaseline', { n: quantityText(unnamedQty) })}
                    </li>
                  )}
                </ul>
              )}
              {/* The linked shop's tickets stay in its own app: the owner reads
                  them here but can never deliver them from this device. */}
              {orders.some((order) => order.shop === 'linked') && (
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
                      {counted ? (
                        <>
                          <span className="text-muted-foreground">
                            {t('stock.expected', { n: quantityText(displayedQty) })}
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
                        // The app does not know this cell's quantity: showing "0"
                        // would make the operator believe a gap against a number.
                        <span className="text-muted-foreground">{t('stock.notCounted')}</span>
                      )}
                    </div>
                  )}

                  {panel === 'move' && !moveReady && (
                    <p className="rounded-xl bg-secondary/60 px-3 py-2 text-caption leading-snug text-muted-foreground">
                      {t('stock.moveNeedsCount')}
                    </p>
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

          {/* While a quantity is being entered the history is secondary: it
              would only be clipped behind the sticky action. */}
          {panel === null && (
            <div className="flex flex-col gap-2">
              <SectionLabel
                trailing={
                  history.length > 0 ? (
                    <span className="text-[0.625rem] tabular-nums text-faint-foreground">
                      {history.length}
                    </span>
                  ) : undefined
                }
              >
                {t('stock.history')}
              </SectionLabel>
              {history.length === 0 ? (
                <p className="rounded-xl bg-secondary/40 px-3 py-2.5 text-caption text-muted-foreground">
                  {t('common.none')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {history.map(({ movement, qty: movedQty }) => {
                    // A delivered order is a normal end, not a correction: its
                    // row is muted, never struck through like a cancellation.
                    const releasedByDelivery =
                      !movement.active && movement.deactivatedBy === 'delivered'
                    // On a bed cell an inventory row is not the typed count: it
                    // stores the **unnamed share** of that count (typed minus the
                    // named orders known at the time), so the number can be
                    // negative and must never be read as « Inventaire −1 ». The
                    // sub-line says what the row really holds, in the same words
                    // as the buyer list, so the two surfaces reconcile.
                    const bedBaselineRow = madeToOrder && movement.kind === 'inventaire'
                    return (
                      <li
                        key={movement.id}
                        className="flex items-center justify-between gap-3 rounded-xl bg-secondary/50 px-3 py-2"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-caption font-semibold">
                            {t(MOVEMENT_KIND_KEY[movement.kind])}
                            {!movement.active && (
                              <span className="ms-1.5 text-[0.625rem] font-medium text-muted-foreground">
                                {movement.deactivatedBy === 'delivered'
                                  ? t('stock.deliveredTag')
                                  : t('stock.canceledSale')}
                              </span>
                            )}
                          </span>
                          <span className="block truncate text-[0.625rem] tabular-nums text-faint-foreground">
                            {formatDateShort(movement.businessDate, lang)}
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
                                {movement.toStockId === stockId
                                  ? t('stock.moveFrom', {
                                      stock: t(stockLabelKey(movement.stockId)),
                                    })
                                  : t('stock.moveTitle', {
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
                              ? movedQty > 0
                                ? 'text-foreground'
                                : 'text-muted-foreground'
                              : releasedByDelivery
                                ? 'text-muted-foreground'
                                : 'text-faint-foreground line-through',
                          )}
                        >
                          {/* A count is an absolute quantity, not a delta. */}
                          {bedBaselineRow
                            ? '—'
                            : movement.kind === 'inventaire'
                              ? quantityText(movement.deltaQty)
                              : signedQuantityText(movement.active ? movedQty : movement.deltaQty)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
        </DrawerPanel>

        <DrawerFooter
          variant="bare"
          className="flex flex-col border-t border-hairline bg-card px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3"
        >
          {panel === null ? (
            madeToOrder ? (
              // A bed is counted, never received on a shelf or moved between
              // reserves: a single, obvious action.
              <button
                type="button"
                onClick={() => openPanel('count')}
                className="flex min-h-12 w-full items-center justify-center rounded-xl bg-primary text-caption font-semibold text-primary-foreground transition-transform active:scale-[0.99]"
              >
                {t('stock.count')}
              </button>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => openPanel('count')}
                  className="flex min-h-12 items-center justify-center rounded-xl bg-primary text-caption font-semibold text-primary-foreground transition-transform active:scale-[0.99]"
                >
                  {t('stock.count')}
                </button>
                <button
                  type="button"
                  onClick={() => openPanel('receive')}
                  className="flex min-h-12 items-center justify-center rounded-xl bg-secondary text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
                >
                  {t('common.add')}
                </button>
                <button
                  type="button"
                  onClick={() => openPanel('move')}
                  className="flex min-h-12 items-center justify-center rounded-xl bg-secondary text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
                >
                  {t('stock.move')}
                </button>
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
