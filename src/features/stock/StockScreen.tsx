import { XIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ProductEmblem } from '@/components/brand'
import { categoryLabel, resolveCategories } from '@/domain/categories'
import { linkedRange } from '@/domain/linked-stats'
import { businessDateOf, formatDateShort, formatTime, todayKey } from '@/domain/dates'
import { formatNumber, sizeText } from '@/domain/money'
import {
  familyLabel,
  groupByFamily,
  groupBySize,
  hasOptions,
  normalizeKey,
  optionHexOf,
  shadeLabel,
  shadeName,
  sizeKey,
} from '@/domain/options'
import { STOCK_IDS, isCardImpact } from '@/domain/stock'
import { sectionsOfReserve, type StockSectionEntry } from '@/domain/stock-view'
import type { Product, StockId, Variant } from '@/domain/types'
import { useI18n } from '@/i18n'
import { readStockSource, rememberStockSource } from '@/lib/stock-source'
import { cn } from '@/lib/utils'
import { useStockBoard } from '@/state/hooks'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { FirstCountSheet } from './FirstCountSheet'
import { StockItemSheet, type StockSheetScope } from './StockSheets'
import {
  quantityText,
  shelfDisplayOf,
  shelfQuantityOf,
  shelfSpokenOf,
  shelfTextOf,
  stockLabelKey,
} from './stock-ui'

/** Products without a resolved variant list render no rows, not a crash. */
const NO_VARIANTS: readonly Variant[] = []

/** `all`, `orders`, or the id of one of the operator's categories (types). */
type StockMode = string

interface StockRowData {
  variant: Variant
  entry: StockSectionEntry
}

/** Search normalisation: NFC + lowercase, and `x` reads as the size `×`. */
function normSearch(text: string): string {
  return normalizeKey(text).replace(/x/g, '×')
}

/**
 * The easy Stock home (ADR 0016): product first, one list. A sticky bar
 * (reserve switcher, search, mode chips) stays on screen while scrolling:
 * modes are `الكل` (everything), a product TYPE (Matelas, Lits…), or
 * `طلبات ناس` (pending orders only — one tap, never buried under the shelf
 * list). Each product appears ONCE, grouped under its type heading; each
 * size/shade row carries labelled pills for the chosen reserve — tap
 * « En stock » to count pieces, tap « Sur commande » to see who ordered.
 * Search matches name (FR/AR), size, shade/colour and buyer, at row level.
 * Nothing here is money and nothing can block a sale.
 */
export function StockScreen() {
  const { t, lang } = useI18n()
  const products = useAppStore((state) => state.products)
  const variants = useAppStore((state) => state.variants)
  const sales = useAppStore((state) => state.sales)
  const saleLines = useAppStore((state) => state.lines)
  const stockMovements = useAppStore((state) => state.stockMovements)
  const settings = useAppStore((state) => state.settings)
  const stockSyncedAt = useAppStore((state) => state.stockSyncedAt)
  const syncStock = useAppStore((state) => state.syncStock)
  const linkedShop = useLinkedShopStore((state) => state.link)
  const board = useStockBoard()

  const [reserve, setReserve] = useState<StockId>(() => readStockSource())
  const otherReserve: StockId = reserve === 'stock1' ? 'stock2' : 'stock1'
  const [mode, setMode] = useState<StockMode>('all')
  const [query, setQuery] = useState('')
  const [online, setOnline] = useState(() => navigator.onLine)
  const [firstCountOpen, setFirstCountOpen] = useState(false)
  const [selection, setSelection] = useState<{
    variantId: string
    stockId: StockId
    scope: StockSheetScope
  } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  const categories = useMemo(() => resolveCategories(settings), [settings])
  useEffect(() => {
    if (mode === 'all' || mode === 'orders') return
    if (!categories.some((category) => category.id === mode)) setMode('all')
  }, [mode, categories])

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

  const sections = useMemo(
    () => sectionsOfReserve(board.lines, variants, reserve),
    [board, variants, reserve],
  )
  const entryByVariant = useMemo(() => {
    const map = new Map<string, StockSectionEntry>()
    for (const entry of [...sections.inStock, ...sections.onOrder, ...sections.notCounted]) {
      if (!map.has(entry.variantId)) map.set(entry.variantId, entry)
    }
    return map
  }, [sections])

  /** Shelf cells never counted in this reserve (the guided first-count queue). */
  const queueCount = useMemo(
    () =>
      variants.filter((variant) => {
        const line = board.lines.get(variant.id)
        return line !== undefined && !line.reserves[reserve].counted
      }).length,
    [variants, board, reserve],
  )

  /** Variants with a pending order in THIS reserve sold to a matching buyer. */
  const linkedStockMovements = useAppStore((state) => state.linkedStock)
  const linkedSnapshot = useLinkedShopStore((state) => state.snapshot)
  const buyerMatchVariantIds = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return null
    const matched = new Set<string>()
    const sources = [
      { movements: stockMovements, lines: saleLines, sales },
      {
        movements: linkedStockMovements,
        lines: linkedSnapshot?.lines ?? [],
        sales: linkedSnapshot?.sales ?? [],
      },
    ]
    for (const source of sources) {
      const saleById = new Map(source.sales.map((sale) => [sale.id, sale]))
      const saleIdByLine = new Map(source.lines.map((line) => [line.id, line.saleId]))
      for (const movement of source.movements) {
        if (!isCardImpact(movement) || movement.stockId !== reserve) continue
        const lineId = movement.saleLineId ?? movement.id
        const sale = saleById.get(saleIdByLine.get(lineId) ?? '')
        const name = (sale?.clientName ?? '').toLowerCase()
        if (name.includes(needle)) matched.add(movement.variantId)
      }
    }
    return matched
  }, [query, reserve, sales, saleLines, stockMovements, linkedStockMovements, linkedSnapshot])

  const searchTokens = useMemo(() => normSearch(query).split(/\s+/).filter(Boolean), [query])
  const searching = searchTokens.length > 0

  const matchesSearch = useCallback(
    (product: Product, row: StockRowData): boolean => {
      if (!searching) return true
      if (buyerMatchVariantIds?.has(row.variant.id)) return true
      const text = normSearch(
        [
          product.nameFr,
          product.nameAr,
          row.variant.sizeLabel,
          row.variant.optionFamily ?? '',
          row.variant.optionFamilyAr ?? '',
          row.variant.optionLabel ?? '',
          row.variant.optionLabelAr ?? '',
        ].join(' '),
      )
      return searchTokens.every((token) => text.includes(token))
    },
    [searching, searchTokens, buyerMatchVariantIds],
  )

  /** Rows of one product visible under the current mode/search. */
  const visibleRows = useCallback(
    (product: Product): StockRowData[] => {
      const owned = variantsByProduct.get(product.id) ?? NO_VARIANTS
      const rows: StockRowData[] = []
      for (const variant of owned) {
        const entry = entryByVariant.get(variant.id)
        if (entry) rows.push({ variant, entry })
      }
      if (searching) return rows.filter((row) => matchesSearch(product, row))
      if (mode === 'orders') return rows.filter((row) => row.entry.orderQty > 0)
      // ADR 0018: every catalogue product is listed (counted or À compter) so the
      // shopkeeper never has to search just to reveal a product in order to count it.
      if (mode !== 'all' && product.family !== mode) return []
      return rows
    },
    [variantsByProduct, entryByVariant, searching, matchesSearch, mode],
  )

  const catalogueProducts = useMemo(
    () =>
      [...products]
        .filter((product) => variantsByProduct.has(product.id))
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
          return a.sortOrder - b.sortOrder
        }),
    [products, variantsByProduct],
  )

  const groups = useMemo(() => {
    const known = new Set(categories.map((category) => category.id))
    const byCategory = categories
      .map((category) => ({
        category,
        products: catalogueProducts
          .filter((product) => product.family === category.id)
          .map((product) => ({ product, rows: visibleRows(product) }))
          .filter(({ rows }) => rows.length > 0),
      }))
      .filter((group) => group.products.length > 0)
    const leftover = catalogueProducts
      .filter((product) => !known.has(product.family))
      .map((product) => ({ product, rows: visibleRows(product) }))
      .filter(({ rows }) => rows.length > 0)
    return leftover.length > 0
      ? [...byCategory, { category: null, products: leftover }]
      : byCategory
  }, [categories, catalogueProducts, visibleRows])

  const hasAnyCard = groups.some((group) => group.products.length > 0)

  // Linked buyer names live in the Boutique 2 snapshot, which normally loads
  // only when that tab is visited. This screen is where the operator looks
  // for WHO a bed belongs to — so it pulls the snapshot itself on mount.
  const refreshLinked = useLinkedShopStore((state) => state.refresh)
  useEffect(() => {
    if (linkedShop && !linkedSnapshot) {
      void refreshLinked(linkedRange('year', settings.dayStartHour))
    }
    // Once per linked shop per mount: the snapshot check keeps it idempotent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedShop?.id])

  // Buyer names come from the snapshot, but new linked-shop movements can land
  // after it was fetched (a sale created after this screen mounted): without a
  // refresh, buyer search stays blind to that sale until remount. Refresh the
  // snapshot whenever the mirror GREWS since the last refresh.
  const lastMirrorCount = useRef(linkedStockMovements.length)
  useEffect(() => {
    if (linkedShop && linkedStockMovements.length > lastMirrorCount.current) {
      lastMirrorCount.current = linkedStockMovements.length
      void refreshLinked(linkedRange('year', settings.dayStartHour))
      // The outbox pushes movements BEFORE their sale rows, so this first
      // snapshot can still miss the very sale that grew the mirror. One
      // delayed retry closes that race instead of staying blind until remount.
      const retry = setTimeout(() => {
        void refreshLinked(linkedRange('year', settings.dayStartHour))
      }, 15_000)
      return () => clearTimeout(retry)
    }
  }, [linkedShop, linkedStockMovements.length, refreshLinked, settings.dayStartHour])

  useEffect(() => {
    void syncStock()
    const syncFromForeground = () => {
      if (document.visibilityState === 'visible') void syncStock()
    }
    window.addEventListener('online', syncFromForeground)
    document.addEventListener('visibilitychange', syncFromForeground)
    // The screen can stay open for a long session: poll the mirror on a timer
    // (the store TTL gates the real fetch to every 2 minutes) so a Boutique 2
    // sale lands without waiting for a remount or an app reopen.
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void syncStock()
    }, 60_000)
    return () => {
      clearInterval(poll)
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

  const selectReserve = useCallback((next: StockId) => {
    setReserve(next)
    rememberStockSource(next)
  }, [])

  const openItem = useCallback(
    (variantId: string, scope: StockSheetScope) => {
      setSelection({ variantId, stockId: reserve, scope })
      setSheetOpen(true)
    },
    [reserve],
  )

  // Without a linked shop there is no mirror to refresh: no freshness caption.
  const syncedDay = stockSyncedAt
    ? businessDateOf(new Date(stockSyncedAt), settings.dayStartHour)
    : null
  const syncedTime = stockSyncedAt
    ? syncedDay === todayKey(settings.dayStartHour)
      ? formatTime(stockSyncedAt, lang)
      : formatDateShort(syncedDay ?? '', lang)
    : null
  const freshness = syncedTime
    ? online
      ? t('stock.linkedTime', { time: syncedTime })
      : t('stock.offline', { time: syncedTime })
    : linkedShop
      ? t('stock.lastSyncNone')
      : null

  const modeOptions: { value: StockMode; label: string; count?: number }[] = [
    { value: 'all', label: t('sell.allCategories') },
    ...categories.map((category) => ({
      value: category.id as StockMode,
      label: categoryLabel(category, lang),
    })),
    {
      value: 'orders',
      label: t('stock.pendingOrders'),
      count: sections.onOrderTotal,
    },
  ]

  return (
    <div data-stock-tab={reserve} className="flex flex-col gap-4 px-4 pb-6 pt-4">
      <div className="px-1">
        <h1 className="text-h1">{t('stock.title')}</h1>
        {freshness && (
          <p className="mt-1 text-caption font-medium text-muted-foreground">{freshness}</p>
        )}
      </div>

      {linkedShop && !stockSyncedAt && (
        <div
          data-stock-linked-never=""
          className="flex items-center justify-between gap-3 rounded-2xl bg-secondary px-4 py-3"
        >
          <p className="text-caption font-medium leading-snug">{t('stock.linkedNeverSynced')}</p>
          <button
            type="button"
            onClick={() => void syncStock({ force: true })}
            className="flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-card px-3 text-caption font-semibold"
          >
            {t('stock.retrySync')}
          </button>
        </div>
      )}

      {/* Sticky command bar (ADR 0016): which stock, find, which view —
          always on screen while the product list scrolls. */}
      <div
        data-stock-sticky-bar=""
        className="sticky top-[calc(max(env(safe-area-inset-top),0.5rem)+3.625rem)] z-20 -mx-4 flex flex-col gap-2 bg-background/95 px-4 pb-2 pt-2 backdrop-blur-xl"
      >
        <div
          role="group"
          aria-label={t('stock.source')}
          className="flex gap-1 rounded-2xl bg-secondary/70 p-1"
        >
          {STOCK_IDS.map((id) => {
            const active = id === reserve
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                data-stock-home-reserve={id}
                onClick={() => selectReserve(id)}
                className={cn(
                  'flex min-h-12 flex-1 items-center justify-center rounded-xl px-3 text-body font-semibold transition-transform active:scale-[0.99]',
                  active ? 'bg-foreground text-background shadow-card' : 'text-muted-foreground',
                )}
              >
                {t(stockLabelKey(id))}
              </button>
            )
          })}
        </div>

        <div className="relative">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('stock.searchPlaceholder')}
            aria-label={t('stock.searchPlaceholder')}
            className={cn(
              'min-h-12 w-full rounded-2xl bg-card px-4 text-body shadow-card outline-none placeholder:text-faint-foreground',
              query && 'pe-14',
            )}
          />
          {query && (
            <button
              type="button"
              aria-label={t('stock.clearSearch')}
              onClick={() => setQuery('')}
              className="absolute end-1.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-transform active:scale-95"
            >
              <XIcon className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label={t('stock.inStockSection')}
          className="flex flex-wrap gap-2 py-0.5"
        >
          {modeOptions.map((option) => {
            const active = mode === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                data-stock-mode={option.value}
                onClick={() => setMode(option.value)}
                className={cn(
                  'flex max-w-full min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-caption font-semibold transition-transform active:scale-[0.98]',
                  active
                    ? 'bg-foreground text-background shadow-card'
                    : 'bg-card text-muted-foreground shadow-card',
                )}
              >
                <span className="truncate">{option.label}</span>
                {option.count !== undefined && option.count > 0 && (
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] tabular-nums',
                      active ? 'bg-background/20 text-background' : 'bg-secondary text-foreground',
                    )}
                  >
                    {formatNumber(option.count)}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Guided first count: only until the first shelf piece is counted in
            this reserve — afterwards each row's À compter pill does the job. */}
        {queueCount > 0 && sections.pieces === null && (
          <button
            type="button"
            data-stock-first-count=""
            onClick={() => setFirstCountOpen(true)}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-secondary px-3 text-caption font-semibold text-foreground transition-transform active:scale-[0.99]"
          >
            {`${t('stock.startCount')} (${formatNumber(queueCount)})`}
          </button>
        )}
      </div>

      {groups.map((group) => (
        <div key={group.category?.id ?? 'leftover'} className="flex flex-col gap-2.5">
          {group.category && (
            <h2 className="px-1 pt-1 text-h3">{categoryLabel(group.category, lang)}</h2>
          )}
          {group.products.map(({ product, rows }) => (
            <ProductCard
              key={product.id}
              product={product}
              variants={variantsByProduct.get(product.id) ?? NO_VARIANTS}
              rows={rows}
              reserve={reserve}
              otherReserve={otherReserve}
              onOpen={openItem}
            />
          ))}
        </div>
      ))}

      {!hasAnyCard && (
        <p className="py-10 text-center text-caption text-muted-foreground">
          {searching
            ? t('stock.searchEmpty')
            : mode === 'orders'
              ? t('stock.noOrdersHere')
              : t('stock.nothingCountedHere')}
        </p>
      )}

      <StockItemSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        variantId={selection?.variantId ?? null}
        stockId={selection?.stockId ?? reserve}
        initialScope={selection?.scope ?? 'shelf'}
      />
      <FirstCountSheet
        open={firstCountOpen}
        onClose={() => setFirstCountOpen(false)}
        reserve={reserve}
      />
    </div>
  )
}

interface ProductCardProps {
  product: Product
  variants: readonly Variant[]
  rows: readonly StockRowData[]
  reserve: StockId
  otherReserve: StockId
  onOpen: (variantId: string, scope: StockSheetScope) => void
}

/**
 * One model, seen once: a header, then one row per visible size/shade.
 * Coloured models group their shades under each size with family headers;
 * every row ends with labelled pills for the chosen reserve.
 */
const ProductCard = memo(function ProductCard({
  product,
  variants,
  rows,
  reserve,
  otherReserve,
  onOpen,
}: ProductCardProps) {
  const { t, lang } = useI18n()
  const name = lang === 'ar' ? product.nameAr : product.nameFr
  const colored = useMemo(() => variants.some((variant) => hasOptions(variant)), [variants])
  const rowById = useMemo(() => new Map(rows.map((row) => [row.variant.id, row])), [rows])

  return (
    <div
      data-stock-row={product.id}
      data-stock-layout={colored ? 'colors' : 'legacy'}
      className="rounded-2xl bg-card p-3.5 shadow-card"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
          <ProductEmblem emblem={product.emblem} className="size-8" />
        </span>
        <p className="min-w-0 flex-1 truncate text-body font-semibold">{name}</p>
      </div>

      <div className="mt-2 flex flex-col">
        {!colored &&
          rows.map((row) => (
            <VariantRow
              key={row.variant.id}
              row={row}
              label={null}
              reserve={reserve}
              otherReserve={otherReserve}
              onOpen={onOpen}
            />
          ))}

        {colored &&
          groupBySize(variants)
            .map((group) => ({
              group,
              shades: group.variants
                .map((variant) => rowById.get(variant.id))
                .filter((row): row is StockRowData => row !== undefined),
            }))
            .filter(({ shades }) => shades.length > 0)
            .map(({ group, shades }) => {
              const families = groupByFamily(shades.map((row) => row.variant))
              return (
                <div key={sizeKey(group.sizeLabel)} className="mt-1.5 first:mt-0">
                  <p
                    dir="ltr"
                    className="px-1 pb-0.5 text-[0.6875rem] font-semibold tabular-nums text-muted-foreground"
                  >
                    {sizeText(group.sizeLabel)}
                  </p>
                  {families.map((family) => {
                    const first = family.variants[0]
                    if (!first) return null
                    const showFamily = families.length > 1 || family.familyKey !== ''
                    const familyName =
                      family.familyKey === '' ? t('common.noColor') : familyLabel(first, lang)
                    return (
                      <div key={family.familyKey || 'no-color'}>
                        {showFamily && (
                          <p className="px-1 pb-0.5 pt-1 text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                            {familyName}
                          </p>
                        )}
                        {family.variants.map((variant) => {
                          const row = rowById.get(variant.id)
                          if (!row) return null
                          return (
                            <VariantRow
                              key={row.variant.id}
                              row={row}
                              label={shadeLabel(variant, lang) || null}
                              reserve={reserve}
                              otherReserve={otherReserve}
                              onOpen={onOpen}
                            />
                          )
                        })}
                      </div>
                    )
                  })}
                </div>
              )
            })}
      </div>
    </div>
  )
})

interface VariantRowProps {
  row: StockRowData
  reserve: StockId
  otherReserve: StockId
  onOpen: (variantId: string, scope: StockSheetScope) => void
  /** Full shade label for coloured models; null = plain size row. */
  label: string | null
}

function VariantRow({ row, reserve, otherReserve, onOpen, label }: VariantRowProps) {
  const { t, lang } = useI18n()
  const { variant, entry } = row
  const shelf = shelfDisplayOf({ qty: entry.shelfQty, counted: entry.shelfCounted })
  const reserveLabel = t(stockLabelKey(reserve))
  const otherLabel = t(stockLabelKey(otherReserve))
  const fullLabel = label ?? sizeText(variant.sizeLabel)

  const otherParts: string[] = []
  if (entry.otherShelfCounted)
    otherParts.push(
      `${otherLabel} — ${t('stock.inStockSection')} : ${quantityText(entry.otherShelfQty ?? 0)}`,
    )
  if (entry.otherOrderQty > 0)
    otherParts.push(
      `${otherLabel} — ${t('stock.onOrderSection')} : ${quantityText(entry.otherOrderQty)}`,
    )

  const hex = label ? optionHexOf(variant) : null

  return (
    <div
      data-stock-variant-row={variant.id}
      data-stock-shade={label ? (variant.optionLabel ?? '') : undefined}
      className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-2 py-1.5"
    >
      <span className="flex min-w-0 flex-1 basis-[8rem] flex-col">
        <span className="flex min-w-0 items-center gap-2">
          {label && (
            <span
              aria-hidden="true"
              className={cn(
                'size-3.5 shrink-0 rounded-full',
                hex
                  ? 'ring-1 ring-inset ring-border'
                  : 'border border-dashed border-muted-foreground/40',
              )}
              style={hex ? { backgroundColor: hex } : undefined}
            />
          )}
          <bdi
            className="min-w-0 break-words text-body font-semibold leading-tight"
            dir={label ? undefined : 'ltr'}
          >
            {label ? shadeName(variant, lang) : fullLabel}
          </bdi>
        </span>
        {otherParts.length > 0 && (
          <span className="mt-0.5 truncate text-[0.6875rem] font-medium tabular-nums text-faint-foreground">
            {otherParts.join(' · ')}
          </span>
        )}
        {entry.lateCount > 0 && (
          <span className="mt-0.5 text-[0.6875rem] font-semibold tabular-nums text-capital">
            {t('stock.lateAfterCount', { n: quantityText(entry.lateCount) })}
          </span>
        )}
      </span>

      <span className="flex shrink-0 flex-wrap justify-end gap-2">
        <button
          type="button"
          data-stock-pill="shelf"
          data-stock-quantity={shelfQuantityOf(shelf)}
          aria-label={`${fullLabel} — ${t('stock.inStockSection')}: ${shelfSpokenOf(shelf, t)} (${reserveLabel})`}
          onClick={() => onOpen(variant.id, 'shelf')}
          className={cn(
            'flex min-h-12 items-center justify-center rounded-xl px-3 text-caption font-bold tabular-nums transition-transform active:scale-[0.98]',
            shelf.kind === 'uncounted' &&
              'border border-dashed border-muted-foreground/40 text-muted-foreground',
            shelf.kind === 'available' && 'bg-secondary text-foreground',
            shelf.kind === 'deficit' && 'bg-secondary text-capital',
            shelf.kind === 'rupture' && 'bg-secondary/60 text-muted-foreground',
          )}
        >
          {shelf.kind === 'uncounted'
            ? t('stock.countMe')
            : `${t('stock.inStockSection')} : ${shelfTextOf(shelf, t)}`}
        </button>
        {entry.orderQty > 0 && (
          <button
            type="button"
            data-stock-pill="orders"
            data-stock-quantity={String(entry.orderQty)}
            data-stock-order-quantity={String(entry.orderQty)}
            aria-label={`${fullLabel} — ${t('stock.onOrderSection')}: ${t('stock.onOrder', { n: quantityText(entry.orderQty) })} (${reserveLabel})`}
            onClick={() => onOpen(variant.id, 'orders')}
            className="flex min-h-12 items-center justify-center rounded-xl bg-secondary px-3 text-caption font-bold tabular-nums text-foreground transition-transform active:scale-[0.98]"
          >
            {`${t('stock.onOrderSection')} : ${quantityText(entry.orderQty)}`}
          </button>
        )}
      </span>
    </div>
  )
}
