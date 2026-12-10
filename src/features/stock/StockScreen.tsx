import { AnimatePresence, motion } from 'motion/react'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'

import { EmptyState, ProductEmblem } from '@/components/brand'
import { FilterTabs } from '@/components/controls'
import { categoryLabel, resolveCategories } from '@/domain/categories'
import { businessDateOf, formatDateShort, formatTime, todayKey } from '@/domain/dates'
import { formatNumber, sizeText } from '@/domain/money'
import {
  STOCK_IDS,
  cellOf,
  pendingQtyOf,
  piecesOf,
  ruptureCount,
  uncountedCount,
  type StockIndex,
} from '@/domain/stock'
import type { CategoryId, Product, StockId, Variant } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useStockIndex } from '@/state/hooks'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { StockItemSheet } from './StockSheets'
import { quantityText, stockLabelKey } from './stock-ui'

/** `all` or the id of one of the operator's categories. */
type CategoryFilter = 'all' | CategoryId

interface ReserveSummary {
  /** Physical pieces only: counted cells of the `En stock` assortment. */
  pieces: number
  ruptures: number
  uncounted: number
  counted: number
  /** Counted `En stock` cells: 0 means the physical quantity is unknown. */
  known: number
  /** Pending bed orders counted in this reserve (counted `commande` cells). */
  onOrder: number
}

/** Products without a resolved variant list render no sizes, not a crash. */
const NO_VARIANTS: readonly Variant[] = []

/**
 * The shared stock of the two physical reserves, owner only.
 *
 * One reserve is shown at a time: its counted pieces, what is out of stock and
 * what has never been counted. **Every catalogue size is listed**, beds
 * included. Mattresses are pieces: a counted cell is a real quantity, « Rupture »
 * when it reaches zero, « Non compté » while it was never counted. Beds are
 * counted in **pending orders**: a cell reads « N en commande » as soon as an
 * order is known, « En commande » only while it was never counted and holds no
 * known order — never a rupture, never an invented zero, and never in the
 * physical-pieces hero. The « à compter » obligation stays limited
 * to `En stock` sizes. Nothing here is money and nothing here can block a sale:
 * the screen only reads the ledger.
 */
export function StockScreen() {
  const { t, lang } = useI18n()
  const products = useAppStore((state) => state.products)
  const variants = useAppStore((state) => state.variants)
  const settings = useAppStore((state) => state.settings)
  const stockSyncedAt = useAppStore((state) => state.stockSyncedAt)
  const syncStock = useAppStore((state) => state.syncStock)
  const linkedShop = useLinkedShopStore((state) => state.link)
  const stockIndex = useStockIndex()

  const [stockId, setStockId] = useState<StockId>('stock1')
  const [categoryId, setCategoryId] = useState<CategoryFilter>('all')
  const [online, setOnline] = useState(() => navigator.onLine)
  const [selection, setSelection] = useState<{ variantId: string; stockId: StockId } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  const categories = useMemo(() => resolveCategories(settings), [settings])

  /**
   * Every size is listed: a `Sur Commande` size can still be physically in the
   * storeroom (a made-to-order bed that arrived early, a display model), so the
   * operator must be able to count it and sell it from a reserve. The label is
   * the default sales mode, not a stock gate.
   */
  const variantsByProduct = useMemo(() => {
    const map = new Map<string, Variant[]>()
    for (const variant of variants) {
      const owned = map.get(variant.productId)
      if (owned) owned.push(variant)
      else map.set(variant.productId, [variant])
    }
    for (const owned of map.values()) owned.sort((a, b) => a.sortOrder - b.sortOrder)
    return map
  }, [variants])

  /**
   * Sizes that must be counted (the normal shelf assortment). Made-to-order
   * sizes are optional: counting one is allowed but never demanded, so they do
   * not inflate the "à compter" obligation.
   */
  const inventoryVariants = useMemo(
    () => variants.filter((variant) => variant.availability === 'stock'),
    [variants],
  )
  /**
   * Beds are not pieces on a shelf: a `commande` cell counts sold orders that
   * have not been delivered yet. The two natures share the ledger but never the
   * summary: pieces and ruptures describe the shelves, the order pill describes
   * the beds.
   */
  const orderVariants = useMemo(
    () => variants.filter((variant) => variant.availability === 'commande'),
    [variants],
  )

  const summary = useMemo(() => {
    const perStock: Record<StockId, ReserveSummary> = {
      stock1: { pieces: 0, ruptures: 0, uncounted: 0, counted: 0, known: 0, onOrder: 0 },
      stock2: { pieces: 0, ruptures: 0, uncounted: 0, counted: 0, known: 0, onOrder: 0 },
    }
    for (const id of STOCK_IDS) {
      const missing = uncountedCount(stockIndex, inventoryVariants, id)
      let known = 0
      for (const variant of inventoryVariants) {
        if (cellOf(stockIndex, variant.id, id).counted) known += 1
      }
      let onOrder = 0
      for (const variant of orderVariants) {
        // A work queue, not a shelf: every active pending order counts, even
        // one sold before the operator's starting count.
        onOrder += Math.max(0, pendingQtyOf(stockIndex, variant.id, id).qty)
      }
      perStock[id] = {
        pieces: piecesOf(stockIndex, inventoryVariants, id),
        ruptures: ruptureCount(stockIndex, inventoryVariants, id),
        uncounted: missing,
        counted: inventoryVariants.length - missing,
        known,
        onOrder,
      }
    }
    return perStock
  }, [stockIndex, inventoryVariants, orderVariants])

  const stockProducts = useMemo(() => {
    const scoped =
      categoryId === 'all' ? products : products.filter((product) => product.family === categoryId)
    return [...scoped]
      .filter((product) => variantsByProduct.has(product.id))
      .sort((a, b) => {
        // Pinned models first, exactly like the sale catalogue.
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return a.sortOrder - b.sortOrder
      })
  }, [products, categoryId, variantsByProduct])

  // The linked shop's mirror refreshes in the background: render the last one
  // immediately, then ask again (the module throttles the call with a 2 min TTL).
  useEffect(() => {
    void syncStock()
    const syncFromForeground = () => {
      if (document.visibilityState === 'visible') void syncStock()
    }
    window.addEventListener('online', syncFromForeground)
    document.addEventListener('visibilitychange', syncFromForeground)
    return () => {
      window.removeEventListener('online', syncFromForeground)
      document.removeEventListener('visibilitychange', syncFromForeground)
    }
  }, [syncStock])

  useEffect(() => {
    const refresh = () => setOnline(navigator.onLine)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [])

  // A category can disappear (renamed list restored, custom category removed):
  // never leave the catalogue filtered on an id that no longer exists.
  useEffect(() => {
    if (categoryId === 'all') return
    if (!categories.some((category) => category.id === categoryId)) setCategoryId('all')
  }, [categoryId, categories])

  const openItem = useCallback((variantId: string, reserve: StockId) => {
    setSelection({ variantId, stockId: reserve })
    setSheetOpen(true)
  }, [])

  const current = summary[stockId]
  // Any counted cell counts — including a made-to-order size the operator put on
  // a shelf — so the empty state disappears as soon as something was counted.
  const anyCounted = useMemo(
    () =>
      variants.some((variant) =>
        STOCK_IDS.some((id) => cellOf(stockIndex, variant.id, id).counted),
      ),
    [variants, stockIndex],
  )
  // An old mirror must not read as "updated at 09:12": after a weekend offline,
  // the hour alone would look fresh. Show the day as soon as it is not today.
  const syncedDay = stockSyncedAt
    ? businessDateOf(new Date(stockSyncedAt), settings.dayStartHour)
    : null
  const syncedTime = stockSyncedAt
    ? syncedDay === todayKey(settings.dayStartHour)
      ? formatTime(stockSyncedAt, lang)
      : formatDateShort(syncedDay ?? '', lang)
    : null
  // Without a linked shop there is no mirror to refresh: the owner's own ledger
  // is local, so a « never updated » legend would describe a failure that is
  // not one. The legend only exists when a second shop actually feeds the stock.
  const freshness = syncedTime
    ? online
      ? t('stock.linkedTime', { time: syncedTime })
      : t('stock.offline', { time: syncedTime })
    : linkedShop
      ? t('stock.lastSyncNone')
      : null
  const totalStockVariants = inventoryVariants.length

  return (
    <div data-stock-tab={stockId} className="flex flex-col gap-4 px-4 pb-6 pt-4">
      <div className="px-1">
        <h1 className="text-h1">{t('stock.title')}</h1>
        {freshness && (
          <p className="mt-1 text-caption font-medium text-muted-foreground">{freshness}</p>
        )}
      </div>

      <FilterTabs
        layoutId="stock-view"
        options={[
          {
            value: 'stock1',
            label: t('stock.tab1'),
            count: summary.stock1.pieces > 0 ? summary.stock1.pieces : undefined,
          },
          {
            value: 'stock2',
            label: t('stock.tab2'),
            count: summary.stock2.pieces > 0 ? summary.stock2.pieces : undefined,
          },
        ]}
        value={stockId}
        onChange={(next) => setStockId(next)}
      />

      <StockSummaryCard
        label={t(stockLabelKey(stockId))}
        pieces={current.pieces}
        ruptures={current.ruptures}
        uncounted={current.uncounted}
        counted={current.counted}
        known={current.known}
        onOrder={current.onOrder}
        total={totalStockVariants}
      />

      {!anyCounted && (
        <div data-stock-empty="" className="rounded-[1.5rem] bg-card shadow-card">
          <EmptyState title={t('stock.emptyTitle')} body={t('stock.emptyBody')} className="pb-3" />
          <p className="px-6 pb-8 text-center text-caption leading-snug text-muted-foreground">
            {t('stock.bedsHint')}
          </p>
        </div>
      )}

      <FilterTabs
        layoutId="stock-category"
        options={[
          { value: 'all', label: t('sell.allCategories') },
          ...categories.map((category) => ({
            value: category.id,
            label: categoryLabel(category, lang),
          })),
        ]}
        value={categoryId}
        onChange={(next) => setCategoryId(next)}
      />

      <div className="flex flex-col gap-2.5">
        <AnimatePresence initial={false}>
          {stockProducts.map((product, order) => (
            <ModelCard
              key={product.id}
              product={product}
              variants={variantsByProduct.get(product.id) ?? NO_VARIANTS}
              stockId={stockId}
              stockIndex={stockIndex}
              order={order}
              onOpen={openItem}
            />
          ))}
        </AnimatePresence>
        {stockProducts.length === 0 && (
          <p className="py-10 text-center text-caption text-muted-foreground">{t('common.none')}</p>
        )}
      </div>

      <StockItemSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        variantId={selection?.variantId ?? null}
        stockId={selection?.stockId ?? stockId}
      />
    </div>
  )
}

/**
 * The reserve at a glance: its hero number of **physical pieces** (counted
 * `En stock` cells only), the two states that need the operator's eyes
 * (« Rupture », « à compter ») and how much of the normal assortment has
 * actually been counted.
 *
 * Beds are counted in pending orders, not in pieces: their pending total is a
 * neutral pill (« N en commande ») and never enters the pieces hero, the
 * ruptures or the inventory progress. Ink for the number, amber only when a
 * shortfall deserves attention — never crimson: a quantity is not money lost.
 */
function StockSummaryCard({
  label,
  pieces,
  ruptures,
  uncounted,
  counted,
  known,
  onOrder,
  total,
}: {
  label: string
  pieces: number
  ruptures: number
  uncounted: number
  counted: number
  known: number
  onOrder: number
  total: number
}) {
  const { t } = useI18n()
  const ratio = total > 0 ? counted / total : 0
  // An uncounted reserve has no known quantity: showing "0 pièces" would be a
  // lie the operator could act on. Only a counted `En stock` cell proves the
  // physical quantity is known.
  const unknown = known === 0

  return (
    <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
      <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <div className="mt-2 flex items-baseline gap-2">
        {unknown ? (
          <span className="text-h2 font-semibold leading-none text-muted-foreground">
            {t('stock.notCounted')}
          </span>
        ) : (
          <motion.span
            key={pieces}
            initial={{ opacity: 0.4, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16 }}
            className="text-[2.375rem] font-bold leading-none tracking-[-0.04em] tabular-nums"
          >
            {formatNumber(pieces)}
          </motion.span>
        )}
      </div>
      {!unknown && (
        <p className="mt-1 text-caption font-medium tabular-nums text-muted-foreground">
          {pieces === 1 ? t('stock.pieceOne') : t('stock.pieces')}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
        {/* A bed's pending total never reads as a rupture: it is a work queue,
            not a shelf. */}
        {onOrder > 0 && (
          <span className="inline-flex items-center rounded-full bg-secondary px-3 py-1.5 text-[0.6875rem] font-semibold text-foreground">
            {t('stock.onOrderTotal', { n: quantityText(onOrder) })}
          </span>
        )}
        {!unknown && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-[0.6875rem] font-semibold text-muted-foreground">
            {t('stock.rupture')}
            <span className={cn('tabular-nums', ruptures > 0 ? 'text-capital' : 'text-foreground')}>
              {formatNumber(ruptures)}
            </span>
          </span>
        )}
        <span className="inline-flex items-center rounded-full bg-secondary px-3 py-1.5 text-[0.6875rem] font-semibold tabular-nums text-foreground">
          {t('stock.toCount', { n: quantityText(uncounted) })}
        </span>
      </div>

      {total > 0 && (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              className="h-full rounded-full bg-foreground/80"
              style={{ width: `${Math.round(ratio * 100)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[0.625rem] font-medium tabular-nums text-faint-foreground">
            {t('stock.progress', { done: quantityText(counted), total: quantityText(total) })}
          </p>
        </div>
      )}
    </section>
  )
}

/**
 * One model and its tracked sizes. Each size is a readable chip — a physical
 * quantity, « Rupture », « Non compté » for a mattress, « N en commande » or
 * « En commande » for a bed — and tapping it opens that size's sheet. A size
 * that was never counted keeps its own fully written state: it is a fact the
 * operator must see, not a disabled row.
 */
const ModelCard = memo(function ModelCard({
  product,
  variants,
  stockId,
  stockIndex,
  order,
  onOpen,
}: {
  product: Product
  variants: readonly Variant[]
  stockId: StockId
  stockIndex: StockIndex
  order: number
  onOpen: (variantId: string, stockId: StockId) => void
}) {
  const { t, lang } = useI18n()
  const name = lang === 'ar' ? product.nameAr : product.nameFr

  return (
    <motion.div
      data-stock-row={product.id}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28, delay: Math.min(order * 0.03, 0.15), ease: [0.22, 1, 0.36, 1] }}
      className="rounded-2xl bg-card p-3.5 shadow-card"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
          <ProductEmblem emblem={product.emblem} className="size-8" />
        </span>
        <p className="min-w-0 flex-1 truncate text-body font-semibold">{name}</p>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {variants.map((variant) => {
          const cell = cellOf(stockIndex, variant.id, stockId)
          const madeToOrder = variant.availability === 'commande'
          // Bed cells are a work queue, not a shelf: their truth is the unnamed
          // starting count plus every active pending order, whatever its date.
          const pending = madeToOrder ? pendingQtyOf(stockIndex, variant.id, stockId) : null
          const pendingQty = pending ? Math.max(0, pending.qty) : 0
          // A bed is never a piece on a shelf: it never reads « Rupture » and
          // never shows an invented 0. Both bed states stay in one muted,
          // neutral visual family.
          const state = madeToOrder
            ? 'order'
            : cell.counted
              ? cell.qty > 0
                ? 'available'
                : cell.qty < 0
                  ? 'deficit'
                  : 'rupture'
              : 'uncounted'
          // Only a counted bed cell shows its quantity: an uncounted one says
          // « En commande » instead of inventing a verified number.
          const showsPendingQty = madeToOrder && pending?.counted === true
          return (
            <button
              key={variant.id}
              type="button"
              data-stock-quantity={
                madeToOrder
                  ? showsPendingQty
                    ? String(pendingQty)
                    : 'commande'
                  : cell.counted
                    ? String(cell.qty)
                    : 'uncounted'
              }
              onClick={() => onOpen(variant.id, stockId)}
              className={cn(
                'flex min-h-11 flex-col items-center justify-center gap-0 rounded-xl px-1.5 py-1 text-center transition-transform active:scale-[0.98]',
                (state === 'available' || state === 'rupture') && 'bg-secondary',
                state === 'deficit' && 'bg-capital-soft',
                state === 'uncounted' &&
                  'border border-dashed border-muted-foreground/30 bg-transparent',
                state === 'order' && 'bg-secondary/50',
              )}
            >
              <span
                dir="ltr"
                className="max-w-full truncate text-[0.6875rem] font-semibold tabular-nums text-muted-foreground"
              >
                {sizeText(variant.sizeLabel)}
              </span>
              <span
                className={cn(
                  'max-w-full leading-tight tabular-nums',
                  state === 'order' ? 'text-[0.6875rem]' : 'text-[0.75rem]',
                  state === 'available' && 'font-bold text-foreground',
                  (state === 'rupture' || state === 'uncounted') &&
                    'font-semibold text-muted-foreground',
                  state === 'deficit' && 'font-bold text-capital',
                  state === 'order' &&
                    (showsPendingQty
                      ? 'font-semibold text-foreground'
                      : 'font-medium text-muted-foreground'),
                )}
              >
                {state === 'uncounted'
                  ? t('stock.notCounted')
                  : state === 'order'
                    ? showsPendingQty
                      ? t('stock.onOrder', { n: quantityText(pendingQty) })
                      : t('stock.onOrderShort')
                    : state === 'available'
                      ? formatNumber(cell.qty)
                      : t('stock.rupture')}
              </span>
            </button>
          )
        })}
      </div>
    </motion.div>
  )
})
