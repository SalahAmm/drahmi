import { AnimatePresence, motion } from 'motion/react'
import { PlusIcon, RulerIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { MoneyDual, SectionLabel } from '@/components/controls'
import { DeltaPill, FilterTabs } from '@/components/controls'
import { ProductEmblem } from '@/components/brand'
import { Spinner } from '@/components/ui/spinner'
import { toastManager } from '@/components/ui/toast'
import { categoryLabel, categoryName, resolveCategories } from '@/domain/categories'
import { formatDual, formatNumber, formatPct, sizeText } from '@/domain/money'
import { variationPct } from '@/domain/metrics'
import { groupBySize } from '@/domain/options'
import { cellOf, STOCK_IDS } from '@/domain/stock'
import type { CategoryId, Product } from '@/domain/types'
import { syncVendeurCatalogue } from '@/data/vendeur-catalogue'
import { useI18n } from '@/i18n'
import { isVendeur } from '@/lib/role'
import { cn } from '@/lib/utils'
import { usePeriodMetrics, useStockIndex } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

/** `all` or the id of one of the operator's categories. */
type CategoryFilter = 'all' | CategoryId

/**
 * What the vendeur's read-only mirror looks like right now.
 *
 * `offline` and `empty` are real answers from the last sync attempt — the
 * screen used to say “chargement…” forever after a failed first launch, which
 * reads as “wait” when nothing is coming.
 */
type CatalogueState = 'idle' | 'syncing' | 'offline' | 'empty'

/** How often the mirror is re-read while the app stays in the foreground. */
const CATALOGUE_REFRESH_MS = 5 * 60_000

export function SellScreen() {
  const { t, lang } = useI18n()
  const products = useAppStore((state) => state.products)
  const settings = useAppStore((state) => state.settings)
  const variants = useAppStore((state) => state.variants)
  const stockIndex = useStockIndex()
  const vendeur = isVendeur()
  const [period, setPeriod] = useState<'today' | 'month'>('today')
  const { metrics, previous } = usePeriodMetrics(period)
  const categories = useMemo(() => resolveCategories(settings), [settings])
  const [categoryId, setCategoryId] = useState<CategoryFilter>('all')
  const [sheet, setSheet] = useState<{ productId: string | null; custom: boolean } | null>(null)
  const openProduct = useCallback((productId: string) => {
    setSheet({ productId, custom: false })
  }, [])
  /** Vendeur only: the state of the owner's catalogue mirror. */
  const [catalogue, setCatalogue] = useState<CatalogueState>('idle')
  const initialCatalogueSync = useRef(false)
  const catalogueBusy = catalogue === 'syncing'

  /** Vendeur only: fetch the owner's catalogue again after a failed mirror. */
  const retryCatalogue = useCallback(() => {
    if (catalogueBusy) return
    setCatalogue('syncing')
    void syncVendeurCatalogue({ force: true })
      .then((result) => {
        if (result === 'updated') {
          setCatalogue('idle')
          void useAppStore.getState().refresh()
          return
        }
        if (result === 'empty') {
          setCatalogue('empty')
          return
        }
        if (result === 'offline') {
          setCatalogue('offline')
          // A tap must answer: silence looks like a dead button.
          toastManager.add({ title: t('vendeur.catalogOffline'), type: 'error' })
          return
        }
        setCatalogue('idle')
      })
      .catch(() => setCatalogue('offline'))
  }, [catalogueBusy, t])

  // `init` already fired a background mirror sync before this screen mounted.
  // When the mirror is still empty there is no way to tell a first launch from
  // a failed fetch, so ask once — forced — and surface what actually happened.
  useEffect(() => {
    if (!vendeur || initialCatalogueSync.current) return
    if (products.length > 0) return
    initialCatalogueSync.current = true
    setCatalogue('syncing')
    void syncVendeurCatalogue({ force: true })
      .then((result) => {
        if (result === 'updated') {
          setCatalogue('idle')
          void useAppStore.getState().refresh()
          return
        }
        if (result === 'offline') setCatalogue('offline')
        else if (result === 'empty') setCatalogue('empty')
        else setCatalogue('idle')
      })
      .catch(() => setCatalogue('offline'))
  }, [vendeur, products.length])

  // The mirror is read once at launch: refresh it quietly when the phone comes
  // back to the foreground, and every five minutes while the app stays open.
  // Both calls are non-forced, so the 5 min TTL still throttles them.
  useEffect(() => {
    if (!vendeur) return
    const syncCatalogue = () => {
      if (document.visibilityState !== 'visible') return
      void syncVendeurCatalogue()
        .then((result) => {
          if (result === 'updated') {
            setCatalogue('idle')
            void useAppStore.getState().refresh()
          } else if (result === 'offline') {
            setCatalogue('offline')
          }
        })
        .catch(() => undefined)
    }
    const timer = window.setInterval(syncCatalogue, CATALOGUE_REFRESH_MS)
    document.addEventListener('visibilitychange', syncCatalogue)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', syncCatalogue)
    }
  }, [vendeur])

  // A category can disappear (renamed list restored, custom category removed):
  // never leave the catalogue filtered on an id that no longer exists.
  useEffect(() => {
    if (categoryId === 'all') return
    if (!categories.some((category) => category.id === categoryId)) setCategoryId('all')
  }, [categoryId, categories])

  const delta = variationPct(metrics.faydaNette, previous.faydaNette)
  const allCostsPending =
    metrics.pendingCostCount > 0 && metrics.rasElMal === 0 && metrics.faydaNette === 0
  const noSales = metrics.nbVentes === 0 && metrics.encaisse === 0
  const mLabel = t('money.m')

  const visibleProducts = useMemo(() => {
    const list = categoryId === 'all' ? products : products.filter((p) => p.family === categoryId)
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return a.sortOrder - b.sortOrder
    })
  }, [products, categoryId])

  /**
   * Pieces the owner can see on a card: every **En stock** size of the model,
   * both stocks summed, counted cells only. A made-to-order size is a pending
   * order, not a shelf piece: it contributes nothing here (its count lives in
   * the Stock tab). A model with nothing counted yet has no entry — unknown is
   * not zero, so the card stays silent. The vendeur never gets this map.
   */
  const stockByProduct = useMemo(() => {
    const map = new Map<string, number>()
    if (vendeur) return map
    for (const product of products) {
      let qty = 0
      let counted = false
      for (const variant of variants) {
        if (variant.productId !== product.id || variant.availability !== 'stock') continue
        for (const stockId of STOCK_IDS) {
          const cell = cellOf(stockIndex, variant.id, stockId)
          if (!cell.counted) continue
          counted = true
          qty += cell.qty
        }
      }
      if (counted) map.set(product.id, qty)
    }
    return map
  }, [vendeur, products, variants, stockIndex])

  return (
    <div className="flex flex-col gap-5 px-4 pb-6 pt-4">
      {!vendeur && (
        <section>
          <FilterTabs
            layoutId="sell-period"
            options={[
              { value: 'today', label: t('common.today') },
              { value: 'month', label: t('common.month') },
            ]}
            value={period}
            onChange={(next) => setPeriod(next as 'today' | 'month')}
          />

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="relative overflow-hidden rounded-[1.5rem] bg-card p-5 shadow-card"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {t('sell.fayda')}
                </p>
                <div className="mt-2 flex items-baseline gap-2">
                  {noSales ? (
                    <span className="text-h3 font-semibold text-muted-foreground">
                      {t('sell.firstSale')}
                    </span>
                  ) : allCostsPending ? (
                    <span className="text-h3 font-semibold text-capital">—</span>
                  ) : (
                    <>
                      <span className="text-[2.375rem] font-bold leading-none tracking-[-0.04em] tabular-nums text-fayda">
                        {formatNumber(metrics.faydaNette)}
                      </span>
                      <span className="text-caption font-semibold text-muted-foreground">
                        {t('money.da')}
                      </span>
                    </>
                  )}
                </div>
                <p className="mt-1 text-caption font-medium tabular-nums text-muted-foreground">
                  {noSales
                    ? t('sell.firstSaleHint')
                    : allCostsPending
                      ? t('sell.faydaPending')
                      : formatDual(metrics.faydaNette, settings.currency, {
                          da: t('money.da'),
                          m: mLabel,
                        }).secondary}
                </p>
                {allCostsPending && (
                  <p className="mt-1 text-[0.6875rem] leading-snug text-faint-foreground">
                    {t('settings.costHelp')}
                  </p>
                )}
              </div>
              <div className="flex flex-col items-end gap-1.5">
                {!allCostsPending && !noSales && <DeltaPill value={delta} />}
                <span className="text-[0.6875rem] font-medium text-faint-foreground">
                  {allCostsPending
                    ? t('settings.costTitle')
                    : noSales
                      ? t('sell.catalog')
                      : t('insights.compare')}
                </span>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-hairline pt-4">
              <div>
                <p className="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {t('sell.caisse')}
                </p>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-h3 tabular-nums">
                    {
                      formatDual(metrics.encaisse, settings.currency, {
                        da: t('money.da'),
                        m: mLabel,
                      }).primary
                    }
                  </span>
                </div>
                <span className="mt-1 inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-[0.625rem] font-semibold tabular-nums text-muted-foreground">
                  {metrics.nbVentes === 1
                    ? t('sell.saleOne')
                    : t('sell.salesCount', { n: metrics.nbVentes })}
                </span>
              </div>
              <div className="text-end">
                <p className="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {t('sell.capital')}
                </p>
                <p className="mt-1 text-h3 tabular-nums text-capital">
                  {
                    formatDual(metrics.rasElMal, settings.currency, {
                      da: t('money.da'),
                      m: mLabel,
                    }).primary
                  }
                </p>
                <p className="mt-1 text-[0.625rem] tabular-nums text-faint-foreground">
                  {
                    formatDual(metrics.rasElMal, settings.currency, {
                      da: t('money.da'),
                      m: mLabel,
                    }).secondary
                  }
                </p>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-full bg-capital-bright/80"
                  style={{
                    width:
                      metrics.rasElMal + metrics.faydaNette > 0
                        ? `${Math.min(100, (metrics.rasElMal / (metrics.rasElMal + Math.max(0, metrics.faydaNette))) * 100)}%`
                        : '0%',
                  }}
                />
                <div
                  className={cn('h-full', metrics.faydaNette < 0 ? 'bg-perte' : 'bg-fayda')}
                  style={{
                    width:
                      metrics.rasElMal + Math.max(0, metrics.faydaNette) > 0
                        ? `${Math.min(100, (Math.max(0, metrics.faydaNette) / (metrics.rasElMal + Math.max(0, metrics.faydaNette))) * 100)}%`
                        : '0%',
                  }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[0.6875rem] font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-capital-bright" />
                  {t('sell.capital')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {t('sell.fayda')}
                  <span className="size-1.5 rounded-full bg-fayda" />
                </span>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!noSales && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.625rem] font-semibold',
                    metrics.marginPct >= 10
                      ? 'bg-fayda-soft text-fayda'
                      : 'bg-capital-soft text-capital',
                  )}
                >
                  {t('insights.margin')} {formatPct(metrics.marginPct)}
                </span>
              )}
              {metrics.pendingCostCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-capital-soft px-2.5 py-1 text-[0.625rem] font-semibold text-capital">
                  {t('sell.pendingCost', { n: metrics.pendingCostCount })}
                </span>
              )}
              {(metrics.resteEnAttente > 0 || metrics.pendingCostValue > 0) && (
                <span className="ms-auto text-[0.625rem] font-medium text-faint-foreground">
                  {metrics.resteEnAttente > 0 &&
                    `${t('journal.reste')} ${formatDual(metrics.resteEnAttente, settings.currency, { da: t('money.da'), m: mLabel }).primary}`}
                </span>
              )}
            </div>
          </motion.div>
        </section>
      )}

      {vendeur && products.length === 0 && (
        <div className="rounded-2xl bg-card p-5 shadow-card">
          <p className="text-body font-semibold">
            {t(
              catalogue === 'offline'
                ? 'vendeur.catalogOffline'
                : catalogue === 'empty'
                  ? 'vendeur.catalogEmptyOwner'
                  : 'vendeur.catalogPending',
            )}
          </p>
          {catalogue !== 'empty' && (
            <>
              <p className="mt-1 text-caption text-muted-foreground">
                {t('vendeur.catalogPendingHint')}
              </p>
              <button
                type="button"
                onClick={retryCatalogue}
                disabled={catalogueBusy}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-secondary px-4 text-caption font-semibold disabled:opacity-60"
              >
                {catalogueBusy && <Spinner className="size-4" />}
                {t('vendeur.catalogRetry')}
              </button>
            </>
          )}
        </div>
      )}

      {/* The mirror still has prices, but the last fetch failed: selling with
          them is fine, pretending they are current is not. */}
      {vendeur && products.length > 0 && catalogue !== 'idle' && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-capital-soft px-4 py-3">
          <p className="text-caption font-semibold text-capital">{t('vendeur.staleCatalogue')}</p>
          <button
            type="button"
            onClick={retryCatalogue}
            disabled={catalogueBusy}
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl bg-card px-3 text-[0.6875rem] font-semibold disabled:opacity-60"
          >
            {catalogueBusy && <Spinner className="size-3.5" />}
            {t('vendeur.catalogRetry')}
          </button>
        </div>
      )}

      <section aria-labelledby="sell-catalog" className="flex flex-col gap-3">
        {/* While the linked shop's mirror is empty, the catalogue chrome would
            only show an empty filter and a "0": hide it behind the pending card. */}
        {(!vendeur || products.length > 0) && (
          <>
            <SectionLabel
              trailing={
                <span className="text-[0.625rem] tabular-nums text-faint-foreground">
                  {visibleProducts.length}
                </span>
              }
            >
              <span id="sell-catalog">{t('sell.catalog')}</span>
            </SectionLabel>

            <FilterTabs
              layoutId="sell-category"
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
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <AnimatePresence initial={false}>
            {visibleProducts.map((product, index) => (
              <ProductCard
                key={product.id}
                product={product}
                category={categoryName(categories, product.family, lang)}
                stockQty={stockByProduct.get(product.id)}
                index={index}
                onOpen={openProduct}
              />
            ))}
          </AnimatePresence>
        </div>

        <button
          type="button"
          onClick={() => setSheet({ productId: null, custom: true })}
          className="group flex min-h-[4.75rem] items-center justify-between gap-4 rounded-2xl border border-hairline bg-card px-4 py-3 text-foreground shadow-card transition-transform active:scale-[0.99]"
        >
          <span className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-secondary">
              <RulerIcon className="size-4" strokeWidth={1.8} aria-hidden="true" />
            </span>
            <span className="flex flex-col items-start">
              <span className="text-caption font-semibold">{t('sell.custom')}</span>
              <span className="text-[0.625rem] text-muted-foreground">{t('sell.customHint')}</span>
            </span>
          </span>
          <span className="grid size-8 place-items-center rounded-full bg-secondary">
            <PlusIcon className="size-4" strokeWidth={2.2} aria-hidden="true" />
          </span>
        </button>
      </section>

      <SaleSheet
        open={sheet !== null}
        productId={sheet?.productId ?? null}
        custom={sheet?.custom ?? false}
        onClose={() => setSheet(null)}
        lang={lang}
      />
    </div>
  )
}

const ProductCard = memo(function ProductCard({
  product,
  category,
  stockQty,
  index,
  onOpen,
}: {
  product: Product
  /** Parent category label, shown before the size so "Autres" is visible. */
  category: string | null
  /**
   * Counted pieces for the model, both reserves summed; `undefined` when nothing
   * is counted yet (unknown is not zero) or for the vendeur, who never sees a
   * quantity.
   */
  stockQty?: number
  index: number
  onOpen: (productId: string) => void
}) {
  const { t, lang } = useI18n()
  const variants = useAppStore((state) => state.variants)
  const settings = useAppStore((state) => state.settings)

  const owned = variants.filter((variant) => variant.productId === product.id)
  const prices = owned.map((variant) => variant.sellPriceDa)
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0
  const defaultVariant = owned.find((variant) => variant.isDefault) ?? owned[0]
  const name = lang === 'ar' ? product.nameAr : product.nameFr
  const isOrder = owned.some((variant) => variant.availability === 'commande')
  const stockLabel =
    stockQty === undefined
      ? null
      : stockQty <= 0
        ? t('stock.rupture')
        : stockQty === 1
          ? t('sell.inStockOne')
          : t('sell.inStock', { n: stockQty })

  return (
    <motion.button
      type="button"
      onClick={() => onOpen(product.id)}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index * 0.03, 0.18), ease: [0.22, 1, 0.36, 1] }}
      whileTap={{ scale: 0.98 }}
      className="flex min-h-[10.5rem] flex-col rounded-2xl bg-card p-3.5 text-start shadow-card"
    >
      <div className="flex w-full items-start justify-between gap-2">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-fayda-soft/70">
          <ProductEmblem emblem={product.emblem} className="size-9" />
        </span>
        <span className="flex flex-col items-end gap-1">
          {product.pinned ? (
            <span className="rounded-full bg-capital-soft px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.06em] text-capital">
              {t('sell.bestseller')}
            </span>
          ) : isOrder ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.5625rem] font-semibold text-muted-foreground">
              {t('sell.surCommande')}
            </span>
          ) : null}
          {stockLabel ? (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.5625rem] font-semibold tabular-nums text-muted-foreground">
              {stockLabel}
            </span>
          ) : null}
        </span>
      </div>

      <p className="mt-3 line-clamp-2 text-body font-semibold leading-snug">{name}</p>
      <p className="mt-0.5 line-clamp-1 text-[0.6875rem] font-medium text-faint-foreground">
        {category ? `${category} · ` : ''}
        {defaultVariant
          ? t('sell.defaultSize', { size: sizeText(defaultVariant.sizeLabel) })
          : t('sell.sizes', { n: groupBySize(owned).length })}
      </p>

      <div className="mt-auto flex w-full items-end justify-between pt-3">
        <span className="flex flex-col">
          <span className="text-[0.5625rem] font-medium uppercase tracking-[0.1em] text-faint-foreground">
            {t('sell.from')}
          </span>
          <MoneyDual amountDa={minPrice} emphasis={settings.currency} className="mt-0.5" />
        </span>
      </div>
    </motion.button>
  )
})
