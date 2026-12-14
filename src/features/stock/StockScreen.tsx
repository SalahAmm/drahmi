import { AnimatePresence, motion } from 'motion/react'
import { ChevronDownIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'

import { EmptyState, ProductEmblem } from '@/components/brand'
import { FilterTabs } from '@/components/controls'
import { categoryLabel, resolveCategories } from '@/domain/categories'
import { businessDateOf, formatDateShort, formatTime, todayKey } from '@/domain/dates'
import { formatNumber, sizeText } from '@/domain/money'
import {
  familyLabel,
  groupByFamily,
  groupBySize,
  hasOptions,
  optionHexOf,
  shadeLabel,
  shadeName,
  sizeKey,
} from '@/domain/options'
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
import {
  colorSummaryOf,
  countText,
  quantityText,
  shadeDisplayOf,
  shadeQuantityOf,
  shadeSpokenOf,
  shadeTextOf,
  sizeTotalOf,
  sizeTotalTextOf,
  stockLabelKey,
  type ShadeDisplay,
  type SizeTotal,
} from './stock-ui'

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
 *
 * V4 colours: a model whose variants carry no colour keeps **today's three
 * column grid, untouched** (the operator's daily path must not move a pixel).
 * A coloured model becomes a shelf card: a collapsed header with its colour and
 * shade counts, a horizontal rail of size totals, and — for the selected size —
 * a vertical list of shades grouped by colour, one card open at a time. The
 * reserve summary above is unchanged: pieces, ruptures and the « à compter »
 * counter stay physical; the bed pill stays a work queue.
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
  // V4 — one coloured model open at a time. `selectedSizeKey` is the normalised
  // key of the size whose shades are on the shelf; it survives a close so the
  // operator reopens on the size he was working on.
  const [openProductId, setOpenProductId] = useState<string | null>(null)
  const [selectedSizeKey, setSelectedSizeKey] = useState<string | null>(null)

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
  // never leave the catalogue filtered on an id that no longer exists, and never
  // leave a shelf open on a model the filter hides.
  useEffect(() => {
    if (categoryId === 'all') return
    if (!categories.some((category) => category.id === categoryId)) {
      setCategoryId('all')
      setOpenProductId(null)
    }
  }, [categoryId, categories])

  const openItem = useCallback((variantId: string, reserve: StockId) => {
    setSelection({ variantId, stockId: reserve })
    setSheetOpen(true)
  }, [])

  /**
   * The chevron is the only fold control: it closes the open card, or opens a
   * card on the last size the operator selected (the card falls back to its
   * first size when that key does not exist on the model).
   */
  const toggleProduct = useCallback((productId: string) => {
    setOpenProductId((current) => (current === productId ? null : productId))
  }, [])

  /** Tapping a size pill opens (or keeps open) the shelf on that exact size. */
  const selectSize = useCallback((productId: string, key: string) => {
    setOpenProductId(productId)
    setSelectedSizeKey(key)
  }, [])

  /**
   * A category filter that hides the open model must close its shelf: an open
   * card the operator cannot see would fold the next one unexpectedly.
   */
  const changeCategory = useCallback(
    (next: CategoryFilter) => {
      setCategoryId(next)
      setOpenProductId((current) => {
        if (!current) return null
        const product = products.find((item) => item.id === current)
        if (!product) return null
        return next === 'all' || product.family === next ? current : null
      })
    },
    [products],
  )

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
        // « Tout » / « الكل » is a one-word tab: keep it a 44 px tap target
        // here only, without changing the shared FilterTabs for other screens.
        className="[&>button]:min-w-11"
        options={[
          { value: 'all', label: t('sell.allCategories') },
          ...categories.map((category) => ({
            value: category.id,
            label: categoryLabel(category, lang),
          })),
        ]}
        value={categoryId}
        onChange={changeCategory}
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
              expanded={openProductId === product.id}
              selectedSizeKey={selectedSizeKey}
              onToggle={toggleProduct}
              onSelectSize={selectSize}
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

interface ModelCardProps {
  product: Product
  variants: readonly Variant[]
  stockId: StockId
  stockIndex: StockIndex
  order: number
  onOpen: (variantId: string, stockId: StockId) => void
}

interface ShelfCardProps extends ModelCardProps {
  expanded: boolean
  selectedSizeKey: string | null
  onToggle: (productId: string) => void
  onSelectSize: (productId: string, key: string) => void
}

/**
 * Two layouts chosen by the data (UX-SPEC §4.1): a model without any colour
 * keeps the historical three-column grid untouched; as soon as one variant
 * carries a colour, the model becomes a shelf card. The split is a memoised
 * branch so a shelf's open/close never re-renders the legacy cards.
 */
const ModelCard = memo(function ModelCard({
  product,
  variants,
  stockId,
  stockIndex,
  order,
  onOpen,
  expanded,
  selectedSizeKey,
  onToggle,
  onSelectSize,
}: ShelfCardProps) {
  const colored = useMemo(() => variants.some((variant) => hasOptions(variant)), [variants])
  if (!colored) {
    return (
      <LegacyModelCard
        product={product}
        variants={variants}
        stockId={stockId}
        stockIndex={stockIndex}
        order={order}
        onOpen={onOpen}
      />
    )
  }
  return (
    <ColorModelCard
      product={product}
      variants={variants}
      stockId={stockId}
      stockIndex={stockIndex}
      order={order}
      onOpen={onOpen}
      expanded={expanded}
      selectedSizeKey={selectedSizeKey}
      onToggle={onToggle}
      onSelectSize={onSelectSize}
    />
  )
})

/** The historical card: one three-column grid of size chips, no fold. */
const LegacyModelCard = memo(function LegacyModelCard({
  product,
  variants,
  stockId,
  stockIndex,
  order,
  onOpen,
}: ModelCardProps) {
  const { t, lang } = useI18n()
  const name = lang === 'ar' ? product.nameAr : product.nameFr

  return (
    <motion.div
      data-stock-row={product.id}
      data-stock-layout="legacy"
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

/**
 * A coloured model becomes a shelf (UX-SPEC §4.2–§4.4): the header summary
 * counts colours, shades and pending beds; a size rail shows each **size
 * total**; the open shelf lists the selected size's shades grouped by colour,
 * one line per shade with its own quantity. `data-stock-quantity` lives on the
 * shade line — a size total is an aggregate, never a variant quantity.
 */
function ColorModelCard({
  product,
  variants,
  stockId,
  stockIndex,
  order,
  onOpen,
  expanded,
  selectedSizeKey,
  onToggle,
  onSelectSize,
}: ShelfCardProps) {
  const { t, lang } = useI18n()
  const name = lang === 'ar' ? product.nameAr : product.nameFr
  const shelfId = `stock-shelf-${product.id}`

  const sizeRows = useMemo(
    () =>
      groupBySize(variants).map((group) => ({
        group,
        total: sizeTotalOf(group.variants, stockIndex, stockId),
      })),
    [variants, stockIndex, stockId],
  )
  const summary = useMemo(
    () => colorSummaryOf(variants, stockIndex, stockId),
    [variants, stockIndex, stockId],
  )
  const selectedIndex = useMemo(() => {
    if (!selectedSizeKey) return 0
    const index = sizeRows.findIndex(({ group }) => sizeKey(group.sizeLabel) === selectedSizeKey)
    return index >= 0 ? index : 0
  }, [sizeRows, selectedSizeKey])
  const selected = sizeRows[selectedIndex]

  // One shelf is mounted at a time, so this projection only runs for the open
  // card: the closed cards merely computed their size totals above.
  const shelf = useMemo(() => {
    if (!selected) return { groups: [], colors: 0, ruptures: 0, anyCounted: false }
    const groups = groupByFamily(selected.group.variants)
    let colors = 0
    let ruptures = 0
    let anyCounted = false
    for (const group of groups) {
      const colorless = group.familyKey === ''
      if (!colorless) colors += 1
      for (const variant of group.variants) {
        if (variant.availability === 'commande') {
          if (pendingQtyOf(stockIndex, variant.id, stockId).counted) anyCounted = true
          continue
        }
        const cell = cellOf(stockIndex, variant.id, stockId)
        if (!cell.counted) continue
        anyCounted = true
        // A bed is a work queue, never a rupture: only shelves can be out.
        if (cell.qty <= 0) ruptures += 1
      }
    }
    return { groups, colors, ruptures, anyCounted }
  }, [selected, stockIndex, stockId])

  return (
    <motion.div
      data-stock-row={product.id}
      data-stock-layout="colors"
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
        <button
          type="button"
          aria-label={name}
          aria-expanded={expanded}
          // Only point at the shelf while it is mounted: a collapsed card has no
          // target in the DOM and an invalid `aria-controls` misleads screen readers.
          aria-controls={expanded ? shelfId : undefined}
          onClick={() => onToggle(product.id)}
          className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors active:bg-secondary"
        >
          <ChevronDownIcon
            className={cn('size-5 transition-transform duration-200', expanded && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
      </div>

      <p className="mt-1 text-[0.625rem] font-medium text-faint-foreground">
        {countText(t, 'common.colorCountOne', 'common.colorCount', summary.colors)}
        {' · '}
        {countText(t, 'common.shadeCountOne', 'common.shadeCount', summary.shades)}
        {summary.onOrder > 0 && (
          <>
            {' · '}
            {t('stock.onOrder', { n: quantityText(summary.onOrder) })}
          </>
        )}
      </p>

      {sizeRows.length > 1 && (
        <div
          role="group"
          aria-label={t('sheet.size')}
          className="rail-fade no-scrollbar mt-2.5 flex gap-2 overflow-x-auto pb-1"
        >
          {sizeRows.map(({ group, total }, index) => {
            const active = index === selectedIndex
            return (
              <button
                key={sizeKey(group.sizeLabel)}
                type="button"
                data-stock-size={group.sizeLabel}
                data-stock-size-total={total.value}
                aria-pressed={active}
                onClick={() => onSelectSize(product.id, sizeKey(group.sizeLabel))}
                className={cn(
                  'flex min-h-14 min-w-[4.75rem] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 transition-colors active:scale-[0.98]',
                  active
                    ? 'bg-foreground text-background shadow-card'
                    : 'bg-secondary text-foreground',
                )}
              >
                <span
                  dir="ltr"
                  className={cn(
                    'max-w-full truncate text-[0.65625rem] font-semibold tabular-nums',
                    active ? 'text-background/80' : 'text-muted-foreground',
                  )}
                >
                  {sizeText(group.sizeLabel)}
                </span>
                <span
                  className={cn(
                    'max-w-full break-words text-center text-[0.75rem] leading-[1.15] tabular-nums',
                    active
                      ? 'font-semibold text-background'
                      : cn('font-semibold', sizeTotalValueClass(total)),
                  )}
                >
                  {sizeTotalTextOf(total, t)}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <AnimatePresence initial={false}>
        {expanded && selected && (
          <motion.div
            key="shelf"
            id={shelfId}
            data-stock-shelf=""
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="border-t border-hairline pt-3">
              {(shelf.colors > 0 || shelf.ruptures > 0) && (
                <p className="flex flex-wrap items-center gap-x-1.5 text-[0.625rem] font-semibold text-muted-foreground">
                  {shelf.colors > 0 &&
                    countText(t, 'common.colorCountOne', 'common.colorCount', shelf.colors)}
                  {shelf.colors > 0 && shelf.ruptures > 0 && <span aria-hidden="true">·</span>}
                  {shelf.ruptures > 0 && (
                    <span className="inline-flex items-center gap-1">
                      {t('stock.rupture')}
                      <span className="tabular-nums text-foreground">
                        {formatNumber(shelf.ruptures)}
                      </span>
                    </span>
                  )}
                </p>
              )}

              <div className="mt-1.5 flex flex-col gap-3">
                {shelf.groups.map((group) => {
                  const first = group.variants[0]
                  if (!first) return null
                  const groupName =
                    group.familyKey === '' ? t('common.noColor') : familyLabel(first, lang)
                  return (
                    <div
                      key={group.familyKey || 'no-color'}
                      role="group"
                      aria-label={t('common.shadesOf', { name: groupName })}
                    >
                      <p className="px-2 text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        {groupName}
                      </p>
                      <div className="mt-0.5 flex flex-col">
                        {group.variants.map((variant) => (
                          <ShadeRow
                            key={variant.id}
                            variant={variant}
                            stockId={stockId}
                            stockIndex={stockIndex}
                            onOpen={onOpen}
                          />
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>

              {!shelf.anyCounted && (
                <p className="mt-1.5 px-2 text-[0.6875rem] leading-snug text-muted-foreground">
                  {t('stock.ledgerHint')}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

/**
 * One shade of the open shelf: its colour dot, its short name and its own value
 * (pieces, « Rupture », « Non compté », « N en commande »). The accessible label
 * carries the **full** name (colour included) and a spoken quantity with its
 * unit — the dot and the ink are never the only signal. Tapping opens the item
 * sheet on that exact variant and reserve.
 */
function ShadeRow({
  variant,
  stockId,
  stockIndex,
  onOpen,
}: {
  variant: Variant
  stockId: StockId
  stockIndex: StockIndex
  onOpen: (variantId: string, stockId: StockId) => void
}) {
  const { t, lang } = useI18n()
  const cell = cellOf(stockIndex, variant.id, stockId)
  const pending =
    variant.availability === 'commande' ? pendingQtyOf(stockIndex, variant.id, stockId) : null
  const display = shadeDisplayOf(variant.availability, cell, pending)
  const hex = optionHexOf(variant)
  // The full label comes from the domain: one helper for every surface. The
  // size is only a defensive fallback for a colourless variant that a partially
  // saved catalogue could leave on a coloured model's shelf.
  const label = shadeLabel(variant, lang) || sizeText(variant.sizeLabel)

  return (
    <button
      type="button"
      data-stock-shade={variant.optionLabel ?? ''}
      data-stock-quantity={shadeQuantityOf(display)}
      aria-label={`${label} — ${shadeSpokenOf(display, t)}`}
      onClick={() => onOpen(variant.id, stockId)}
      className="flex min-h-12 w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-start transition-colors active:bg-secondary"
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-3.5 shrink-0 rounded-full',
          hex ? 'ring-1 ring-inset ring-border' : 'border border-dashed border-muted-foreground/40',
        )}
        style={hex ? { backgroundColor: hex } : undefined}
      />
      <bdi className="min-w-0 flex-1 text-caption font-semibold leading-tight">
        {shadeName(variant, lang)}
      </bdi>
      <span className={cn('min-w-[5.25rem] text-end tabular-nums', shadeValueClass(display))}>
        {shadeTextOf(display, t)}
      </span>
    </button>
  )
}

function shadeValueClass(display: ShadeDisplay): string {
  switch (display.kind) {
    case 'available':
      return 'text-[0.8125rem] font-bold text-foreground'
    case 'deficit':
      return 'text-[0.8125rem] font-bold text-capital'
    case 'rupture':
      return 'text-[0.75rem] font-semibold text-muted-foreground'
    case 'uncounted':
      return 'text-[0.75rem] font-medium text-muted-foreground'
    case 'orderQty':
      return 'text-[0.75rem] font-semibold text-foreground'
    case 'order':
      return 'text-[0.75rem] font-medium text-muted-foreground'
  }
}

function sizeTotalValueClass(total: SizeTotal): string {
  switch (total.display.kind) {
    case 'pieces':
      return total.display.qty < 0 ? 'text-capital' : 'text-foreground'
    case 'rupture':
    case 'uncounted':
    case 'order':
      return 'text-muted-foreground'
    case 'orderQty':
      return 'text-foreground'
  }
}
