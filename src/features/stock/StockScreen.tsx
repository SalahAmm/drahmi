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
  pieces: number
  ruptures: number
  uncounted: number
  counted: number
}

/** A product always has at least one stock size to reach a card. */
const NO_VARIANTS: readonly Variant[] = []

/**
 * The shared stock of the two physical reserves, owner only.
 *
 * One reserve is shown at a time: its counted pieces, what is out of stock and
 * what has never been counted. Only sizes the catalogue marks `stock` are
 * followed — a made-to-order size has no quantity, so it is absent from the
 * totals, the cards and the empty states alike. Nothing here is money and
 * nothing here can block a sale: the screen only reads the ledger.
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

  /** Only stock-carrying variants are tracked; `commande` sizes are excluded. */
  const stockVariants = useMemo(
    () => variants.filter((variant) => variant.availability === 'stock'),
    [variants],
  )

  const summary = useMemo(() => {
    const perStock: Record<StockId, ReserveSummary> = {
      stock1: { pieces: 0, ruptures: 0, uncounted: 0, counted: 0 },
      stock2: { pieces: 0, ruptures: 0, uncounted: 0, counted: 0 },
    }
    for (const id of STOCK_IDS) {
      const missing = uncountedCount(stockIndex, stockVariants, id)
      perStock[id] = {
        pieces: piecesOf(stockIndex, stockVariants, id),
        ruptures: ruptureCount(stockIndex, stockVariants, id),
        uncounted: missing,
        counted: stockVariants.length - missing,
      }
    }
    return perStock
  }, [stockIndex, stockVariants])

  /** Stock sizes grouped by model, in the operator's order. */
  const variantsByProduct = useMemo(() => {
    const map = new Map<string, Variant[]>()
    for (const variant of stockVariants) {
      const owned = map.get(variant.productId)
      if (owned) owned.push(variant)
      else map.set(variant.productId, [variant])
    }
    for (const owned of map.values()) owned.sort((a, b) => a.sortOrder - b.sortOrder)
    return map
  }, [stockVariants])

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
  const anyCounted = summary.stock1.counted > 0 || summary.stock2.counted > 0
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
  const totalStockVariants = stockVariants.length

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
        total={totalStockVariants}
      />

      {!anyCounted && (
        <div data-stock-empty="" className="rounded-[1.5rem] bg-card shadow-card">
          <EmptyState title={t('stock.emptyTitle')} body={t('stock.emptyBody')} className="py-8" />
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
 * The reserve at a glance: its hero number of pieces, the two states that need
 * the operator's eyes (« Rupture », « à compter ») and how much of the
 * inventory has actually been counted.
 *
 * Ink for the number, amber only when a rupture deserves attention — never
 * crimson: a quantity is not money lost.
 */
function StockSummaryCard({
  label,
  pieces,
  ruptures,
  uncounted,
  counted,
  total,
}: {
  label: string
  pieces: number
  ruptures: number
  uncounted: number
  counted: number
  total: number
}) {
  const { t } = useI18n()
  const ratio = total > 0 ? counted / total : 0
  // An uncounted reserve has no known quantity: showing "0 pièces" would be a
  // lie the operator could act on. The hero says « Non compté », the pills keep
  // saying how much is left to count.
  const unknown = counted === 0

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
    </section>
  )
}

/**
 * One model and its tracked sizes. Each size is a readable chip — a quantity,
 * « Rupture » or « Non compté » — and tapping it opens that size's sheet. A
 * size that has never been counted keeps its own dashed, fully written state:
 * it is a fact the operator must see, not a disabled row.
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
          const state = !cell.counted
            ? 'uncounted'
            : cell.qty > 0
              ? 'available'
              : cell.qty < 0
                ? 'deficit'
                : 'rupture'
          return (
            <button
              key={variant.id}
              type="button"
              data-stock-quantity={cell.counted ? String(cell.qty) : 'uncounted'}
              onClick={() => onOpen(variant.id, stockId)}
              className={cn(
                'flex min-h-11 flex-col items-center justify-center gap-0 rounded-xl px-1.5 py-1 text-center transition-transform active:scale-[0.98]',
                (state === 'available' || state === 'rupture') && 'bg-secondary',
                state === 'deficit' && 'bg-capital-soft',
                state === 'uncounted' &&
                  'border border-dashed border-muted-foreground/30 bg-transparent',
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
                  'max-w-full text-[0.75rem] leading-tight tabular-nums',
                  state === 'available' && 'font-bold text-foreground',
                  state === 'rupture' && 'font-semibold text-muted-foreground',
                  state === 'deficit' && 'font-bold text-capital',
                  state === 'uncounted' && 'font-semibold text-muted-foreground',
                )}
              >
                {state === 'uncounted'
                  ? t('stock.notCounted')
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
