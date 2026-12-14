import { AnimatePresence, motion } from 'motion/react'
import { ChevronDownIcon, ChevronRightIcon, FileDownIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { FilterTabs } from '@/components/controls'
import { ProductEmblem } from '@/components/brand'
import { categoryLabel, resolveCategories } from '@/domain/categories'
import { formatDayLabel, formatTime, todayKey } from '@/domain/dates'
import {
  computeChartBuckets,
  computeSoldItems,
  voidSaleBlock,
  type ChartBucket,
  type SoldItemEntry,
} from '@/domain/metrics'
import { formatDa, formatM, formatNumber, sizeText } from '@/domain/money'
import { lineVariantLabel } from '@/domain/options'
import type { CategoryId, Period, SaleView } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { usePeriodMetrics, useSaleViews, useTopEntries } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { DeleteSaleSheet } from '@/features/sales/DeleteSaleSheet'
import { RevenueReport } from './RevenueReport'
import { SpendChart } from './SpendChart'
import { bucketLabel } from './chart-labels'

/** The special rows, then any category id the operator created. */
type FeedFilter = 'all' | 'pending' | 'loss' | CategoryId
type FeedTab = 'items' | 'rankings'

export function InsightsScreen() {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const products = useAppStore((state) => state.products)
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const views = useSaleViews()

  const [period, setPeriod] = useState<Period>('today')
  const { metrics, previous, range } = usePeriodMetrics(period)
  const chartPeriod: Period = period === 'today' ? '7d' : period
  const buckets = useMemo(
    () => computeChartBuckets(views, payments, movements, chartPeriod, settings),
    [views, payments, movements, chartPeriod, settings],
  )
  const categoryByProductId = useMemo(
    () => new Map(products.map((product) => [product.id, product.family])),
    [products],
  )
  const categories = useMemo(() => resolveCategories(settings), [settings])
  const soldItems = useMemo(
    () => computeSoldItems(views, range.from, range.to, categoryByProductId),
    [views, range, categoryByProductId],
  )
  const topModels = useTopEntries(period, 'product')
  const topSizes = useTopEntries(period, 'size')
  // The sold archive lists single lines; deleting applies to the whole sale, so
  // every row needs its sale view to offer (or deny) the correction.
  const viewsBySale = useMemo(
    () => new Map<string, SaleView>(views.map((view) => [view.sale.id, view])),
    [views],
  )

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [tab, setTab] = useState<FeedTab>('items')
  const [filter, setFilter] = useState<FeedFilter>('all')
  const [visible, setVisible] = useState(10)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [deleteView, setDeleteView] = useState<SaleView | null>(null)

  useEffect(() => {
    const todayBucket =
      period === 'today'
        ? buckets.find(
            (bucket) =>
              bucket.kind === 'day' && bucket.startKey === todayKey(settings.dayStartHour),
          )
        : undefined
    const fallback =
      todayBucket ??
      [...buckets].reverse().find((bucket) => bucket.count > 0 || bucket.encaisse > 0) ??
      buckets[buckets.length - 1]
    setSelectedKey((current) =>
      current && buckets.some((bucket) => bucket.key === current)
        ? current
        : (fallback?.key ?? null),
    )
  }, [buckets, period, settings.dayStartHour])

  useEffect(() => {
    setVisible(10)
    setExpanded(null)
  }, [period, filter, tab])

  // The operator's categories can change while the archive is open: never leave
  // the feed filtered on an id that no longer exists.
  useEffect(() => {
    if (filter === 'all' || filter === 'pending' || filter === 'loss') return
    if (!categories.some((category) => category.id === filter)) setFilter('all')
  }, [filter, categories])

  const feedOptions = useMemo(
    () => [
      { value: 'all', label: t('insights.filterAll') },
      ...categories.map((category) => ({
        value: category.id,
        label: categoryLabel(category, lang),
      })),
      { value: 'pending', label: t('insights.filterPending') },
      { value: 'loss', label: t('insights.filterLoss') },
    ],
    [categories, lang, t],
  )

  const filteredItems = useMemo(
    () =>
      soldItems.filter((item) => {
        if (filter === 'all') return true
        if (filter === 'pending') return item.marginDa === null
        if (filter === 'loss') return item.marginDa !== null && item.marginDa < 0
        return item.categoryId === filter
      }),
    [soldItems, filter],
  )

  const bestBucket = useMemo(
    () =>
      buckets.reduce<ChartBucket | null>(
        (best, bucket) => (!best || bucket.fayda > best.fayda ? bucket : best),
        null,
      ),
    [buckets],
  )

  const previousHasSales = previous.nbVentes > 0 || previous.encaisse > 0
  const difference = metrics.faydaNette - previous.faydaNette
  const deltaText = !previousHasSales
    ? t('insights.firstPeriod')
    : Math.abs(difference) < 1
      ? t('insights.sameAs')
      : difference > 0
        ? t('insights.moreThan', { amount: formatDa(difference) })
        : t('insights.lessThan', { amount: formatDa(Math.abs(difference)) })

  const prefixKey =
    period === 'today'
      ? 'insights.earnedToday'
      : period === '7d'
        ? 'insights.earned7d'
        : period === 'month'
          ? 'insights.earnedMonth'
          : 'insights.earnedAll'

  const selectedBucket =
    buckets.find((bucket) => bucket.key === selectedKey) ?? buckets[buckets.length - 1] ?? null
  const heroEmpty = metrics.nbVentes === 0 && metrics.encaisse === 0
  const allCostsPending =
    metrics.pendingCostCount > 0 && metrics.rasElMal === 0 && metrics.faydaNette === 0
  const chartEmpty = buckets.every(
    (bucket) => bucket.encaisse === 0 && bucket.ca === 0 && bucket.fayda === 0,
  )

  return (
    <div className="flex flex-col gap-3 px-4 pb-8 pt-2">
      <FilterTabs
        layoutId="insights-period"
        options={[
          { value: 'today', label: t('common.today') },
          { value: '7d', label: t('common.7d') },
          { value: 'month', label: t('common.month') },
          { value: 'all', label: t('common.all') },
        ]}
        value={period}
        onChange={(next) => setPeriod(next as Period)}
      />

      <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
        {heroEmpty ? (
          <div className="flex flex-col gap-1.5 py-1">
            <p className="text-body font-semibold text-muted-foreground">
              {t(period === 'today' ? 'insights.heroZeroToday' : 'insights.heroZero')}
            </p>
            <p className="text-caption text-faint-foreground">{t('insights.emptyBody')}</p>
          </div>
        ) : (
          <>
            <p className="text-caption font-medium text-muted-foreground">{t(prefixKey)}</p>
            <div className="mt-1 flex items-baseline gap-2" dir="ltr">
              {allCostsPending ? (
                <span className="text-h3 font-semibold text-capital">—</span>
              ) : (
                <>
                  <span
                    className={cn(
                      'text-[2.375rem] font-bold leading-none tracking-[-0.04em] tabular-nums',
                      metrics.faydaNette < 0 ? 'text-perte' : 'text-fayda',
                    )}
                  >
                    {formatNumber(metrics.faydaNette)}
                  </span>
                  <span className="text-caption font-semibold text-muted-foreground">
                    {t('money.da')}
                  </span>
                </>
              )}
            </div>
            <p className="mt-0.5 text-[0.625rem] font-medium tabular-nums text-faint-foreground">
              {allCostsPending ? t('insights.faydaPending') : formatM(metrics.faydaNette)}
            </p>
            {allCostsPending && (
              <p className="mt-1 text-[0.6875rem] leading-snug text-faint-foreground">
                {t('settings.costHelp')}
              </p>
            )}
            {period !== 'all' && !allCostsPending && (
              <p
                className={cn(
                  'mt-1.5 text-caption font-medium',
                  difference > 0 ? 'text-fayda' : 'text-muted-foreground',
                )}
              >
                {deltaText}
              </p>
            )}
          </>
        )}

        {metrics.pendingCostCount > 0 && (
          <p className="mt-2 inline-flex items-center rounded-full bg-capital-soft px-3 py-1 text-[0.6875rem] font-semibold text-capital">
            {t('insights.pendingSales', { n: metrics.pendingCostCount })}
          </p>
        )}

        <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-hairline pt-2.5">
          <MiniStat
            label={`${t('insights.totalSold')} · ${metrics.nbVentes}`}
            value={formatDa(metrics.ca)}
          />
          <MiniStat label={t('insights.legendIn')} value={formatDa(metrics.encaisse)} />
          <MiniStat
            label={t('insights.capital')}
            value={formatDa(metrics.rasElMal)}
            tone="capital"
          />
          <MiniStat
            label={t('insights.sortiesShort')}
            value={formatDa(metrics.sorties)}
            tone="perte"
          />
        </div>
      </section>

      <button
        type="button"
        onClick={() => setReportOpen(true)}
        className="flex w-full items-center gap-3 rounded-[1.5rem] bg-card p-4 text-start shadow-card transition-transform active:scale-[0.99]"
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-fayda-soft text-fayda">
          <FileDownIcon className="size-5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-semibold">{t('report.title')}</span>
          <span className="truncate text-caption text-muted-foreground">
            {t('report.openHint')}
          </span>
        </span>
        <ChevronRightIcon
          className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
          aria-hidden="true"
        />
      </button>

      <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-body font-semibold">{t('insights.chartTitle')}</p>
            {(period === 'today' || period === 'month' || period === 'all') && (
              <p className="text-[0.6875rem] text-faint-foreground">
                {period === 'today'
                  ? t('insights.last7Days')
                  : period === 'month'
                    ? t('insights.byWeek')
                    : t('insights.chartAllNote')}
              </p>
            )}
          </div>
          <div
            dir="ltr"
            className="flex shrink-0 items-center gap-2.5 pt-1 text-[0.6875rem] font-medium text-muted-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-fayda-bright/45" />
              {t('insights.legendIn')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-fayda" />
              {t('insights.legendRest')}
            </span>
          </div>
        </div>

        {chartEmpty ? (
          <p className="py-10 text-center text-caption text-muted-foreground">
            {t('insights.emptyBody')}
          </p>
        ) : (
          <>
            <SpendChart
              buckets={buckets}
              lang={lang}
              selectedKey={selectedBucket?.key ?? null}
              onSelect={setSelectedKey}
              period={chartPeriod}
            />
            {selectedBucket && (
              <div className="mt-1.5 rounded-xl bg-secondary/60 px-3 py-2">
                <p className="text-caption font-semibold">{bucketLabel(selectedBucket, lang, t)}</p>
                <p className="mt-0.5 text-[0.75rem] font-medium tabular-nums text-muted-foreground">
                  {selectedBucket.count === 1
                    ? t('sell.saleOne')
                    : t('sell.salesCount', { n: selectedBucket.count })}
                  {' · '}
                  {formatDa(selectedBucket.encaisse)} {t('insights.captionIn')}
                  {' · '}
                  {formatDa(selectedBucket.fayda)} {t('insights.captionRest')}
                </p>
              </div>
            )}
            {bestBucket && bestBucket.fayda > 0 && bestBucket.kind === 'day' && (
              <p className="mt-1.5 flex items-center gap-1.5 text-[0.6875rem] font-medium text-capital">
                <span className="size-1.5 rounded-full bg-capital-bright" />
                {t('insights.bestDaySentence', {
                  day: bucketLabel(bestBucket, lang, t),
                  amount: formatDa(bestBucket.fayda),
                })}
              </p>
            )}
          </>
        )}
      </section>

      <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-body font-semibold">{t('insights.soldTitle')}</p>
            <p className="mt-0.5 text-[0.75rem] leading-snug text-muted-foreground">
              {t('insights.soldSubtitle')}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-[0.625rem] font-semibold tabular-nums text-muted-foreground">
            {t('insights.soldCount', {
              n: tab === 'items' ? filteredItems.length : topModels.length,
            })}
          </span>
        </div>

        <FilterTabs
          layoutId="insights-feed-tab"
          className="mt-3"
          options={[
            { value: 'items', label: t('insights.itemsTab') },
            { value: 'rankings', label: t('insights.rankingsTab') },
          ]}
          value={tab}
          onChange={(next) => setTab(next as FeedTab)}
        />

        {tab === 'items' ? (
          <>
            <FilterTabs
              layoutId="insights-filter"
              className="mt-2"
              options={feedOptions}
              value={filter}
              onChange={(next) => setFilter(next)}
            />

            {filteredItems.length === 0 ? (
              <p className="py-10 text-center text-caption text-muted-foreground">
                {t('insights.noItems')}
              </p>
            ) : (
              <SoldList
                items={filteredItems.slice(0, visible)}
                allItems={filteredItems}
                lang={lang}
                expanded={expanded}
                onToggle={(id) => setExpanded((current) => (current === id ? null : id))}
                saleViews={viewsBySale}
                onDelete={(saleId) => setDeleteView(viewsBySale.get(saleId) ?? null)}
              />
            )}

            {visible < filteredItems.length && (
              <button
                type="button"
                onClick={() => setVisible((current) => current + 12)}
                className="mt-3 h-11 w-full rounded-xl bg-secondary text-caption font-semibold text-foreground"
              >
                {t('insights.viewMore')}
              </button>
            )}
          </>
        ) : (
          <Rankings models={topModels} sizes={topSizes} lang={lang} />
        )}
      </section>

      <AnimatePresence>
        {reportOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 bg-background"
          >
            <RevenueReport onClose={() => setReportOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>

      <DeleteSaleSheet
        open={deleteView !== null}
        view={deleteView}
        onClose={() => setDeleteView(null)}
      />
    </div>
  )
}

function MiniStat({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: string
  tone?: 'default' | 'capital' | 'perte'
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-[0.75rem] font-medium text-muted-foreground">{label}</span>
      <span
        className={cn(
          'whitespace-nowrap text-[0.9375rem] font-semibold leading-tight tabular-nums',
          tone === 'capital' ? 'text-capital' : tone === 'perte' ? 'text-perte' : 'text-foreground',
        )}
      >
        {value}
      </span>
    </div>
  )
}

function SoldList({
  items,
  allItems,
  lang,
  expanded,
  onToggle,
  saleViews,
  onDelete,
}: {
  items: SoldItemEntry[]
  allItems: SoldItemEntry[]
  lang: 'fr' | 'ar'
  expanded: string | null
  onToggle: (id: string) => void
  saleViews: Map<string, SaleView>
  onDelete: (saleId: string) => void
}) {
  const { t } = useI18n()
  const groups = useMemo(() => {
    const map = new Map<string, SoldItemEntry[]>()
    for (const item of items) {
      const bucket = map.get(item.businessDate)
      if (bucket) bucket.push(item)
      else map.set(item.businessDate, [item])
    }
    return [...map.entries()]
  }, [items])

  const dayCounts = useMemo(() => {
    const map = new Map<string, { items: number; sales: Set<string> }>()
    for (const item of allItems) {
      const entry = map.get(item.businessDate) ?? { items: 0, sales: new Set<string>() }
      entry.items += 1
      entry.sales.add(item.saleId)
      map.set(item.businessDate, entry)
    }
    return map
  }, [allItems])

  return (
    <div className="mt-3 flex flex-col">
      {groups.map(([dateKey, dayItems]) => {
        const counts = dayCounts.get(dateKey)
        return (
          <div key={dateKey} className="flex flex-col">
            <div className="flex items-center justify-between gap-3 bg-secondary/50 px-3 py-1.5 first:rounded-t-xl">
              <span className="text-[0.6875rem] font-semibold text-muted-foreground">
                {formatDayLabel(dateKey, lang)}
              </span>
              <span className="text-[0.625rem] tabular-nums text-faint-foreground">
                {t('insights.dayHeader', {
                  items: counts?.items ?? dayItems.length,
                  sales: counts?.sales.size ?? 0,
                })}
              </span>
            </div>
            <div className="flex flex-col">
              {dayItems.map((item) => (
                <SoldRow
                  key={item.lineId}
                  item={item}
                  lang={lang}
                  expanded={expanded === item.lineId}
                  onToggle={() => onToggle(item.lineId)}
                  saleView={saleViews.get(item.saleId)}
                  onDelete={() => onDelete(item.saleId)}
                />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function SoldRow({
  item,
  lang,
  expanded,
  onToggle,
  saleView,
  onDelete,
}: {
  item: SoldItemEntry
  lang: 'fr' | 'ar'
  expanded: boolean
  onToggle: () => void
  saleView: SaleView | undefined
  onDelete: () => void
}) {
  const { t } = useI18n()
  const loss = item.marginDa !== null && item.marginDa < 0
  const blocked = saleView ? voidSaleBlock(saleView) : 'canceled'
  return (
    <div className="border-t border-hairline/70 first:border-t-0">
      <button
        type="button"
        data-sold-line={item.lineId}
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-start"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary">
          <ProductEmblem emblem={item.emblem} className="size-7" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-caption font-semibold">
            {lang === 'ar' ? item.nameAr : item.nameFr}
            {item.qty > 1 && (
              <span className="ms-1 text-[0.625rem] font-medium text-muted-foreground">
                {t('insights.qty', { n: item.qty })}
              </span>
            )}
          </span>
          <span className="truncate text-[0.625rem] text-muted-foreground">
            {lineVariantLabel(item, lang)}
            {item.clientName ? ` · ${item.clientName}` : ''}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="text-caption font-semibold tabular-nums">{formatDa(item.priceDa)}</span>
          {item.marginDa === null ? (
            <span className="rounded-full bg-capital-soft px-1.5 py-0.5 text-[0.5625rem] font-semibold text-capital">
              {t('insights.rowPending')}
            </span>
          ) : loss ? (
            <span className="rounded-full bg-perte-soft px-1.5 py-0.5 text-[0.5625rem] font-semibold tabular-nums text-perte">
              {t('insights.rowLoss')} {formatDa(Math.abs(item.marginDa))}
            </span>
          ) : (
            <span className="rounded-full bg-fayda-soft px-1.5 py-0.5 text-[0.5625rem] font-semibold tabular-nums text-fayda">
              {t('insights.rowProfit', { amount: formatDa(item.marginDa) })}
            </span>
          )}
        </span>
        <ChevronDownIcon
          className={cn(
            'size-4 shrink-0 text-faint-foreground transition-transform',
            expanded && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-2 bg-secondary/50 px-3 pb-2.5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[0.6875rem]">
                <span className="text-muted-foreground">
                  {formatTime(item.saleCreatedAt, lang)}
                </span>
                <span className="text-end tabular-nums text-muted-foreground">
                  {t('journal.reste')} {formatDa(item.resteDa)}
                </span>
                <span className="col-span-2 text-muted-foreground">
                  {t('journal.sale')} · {formatDayLabel(item.businessDate, lang)}
                </span>
              </div>
              {blocked === null ? (
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    data-delete-sale
                    onClick={onDelete}
                    className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-perte-soft text-[0.75rem] font-semibold text-perte transition-transform active:scale-[0.99]"
                  >
                    <Trash2Icon className="size-3.5" aria-hidden="true" />
                    {t('insights.deleteSale')}
                  </button>
                  <p className="text-center text-[0.5625rem] text-faint-foreground">
                    {t('insights.deleteSaleHint')}
                  </p>
                </div>
              ) : (
                <p className="text-[0.625rem] leading-snug text-muted-foreground">
                  {t(blocked === 'line' ? 'insights.deleteBlockedLine' : 'insights.deleteBlocked')}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Rankings({
  models,
  sizes,
  lang,
}: {
  models: ReturnType<typeof useTopEntries>
  sizes: ReturnType<typeof useTopEntries>
  lang: 'fr' | 'ar'
}) {
  const { t } = useI18n()
  return (
    <div className="mt-3 flex flex-col gap-4">
      <div className="flex flex-col">
        {models.length === 0 ? (
          <p className="py-8 text-center text-caption text-muted-foreground">
            {t('insights.noData')}
          </p>
        ) : (
          models.map((entry, index) => (
            <div
              key={entry.key}
              className="flex flex-col gap-1.5 border-t border-hairline/70 py-2.5 first:border-t-0 first:pt-1"
            >
              <div className="flex items-center gap-2.5">
                <span className="w-4 text-[0.6875rem] font-bold tabular-nums text-faint-foreground">
                  {index + 1}
                </span>
                <span className="grid size-8 place-items-center rounded-lg bg-secondary">
                  <ProductEmblem emblem={entry.emblem} className="size-6" />
                </span>
                <span className="min-w-0 flex-1 truncate text-caption font-semibold">
                  {lang === 'ar' ? entry.labelAr : entry.labelFr}
                </span>
                <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
                  {entry.qty === 1
                    ? t('insights.rankQtyOne')
                    : t('insights.rankQty', { n: entry.qty })}{' '}
                  · {formatDa(entry.revenueDa)}
                </span>
              </div>
              <div className="ms-6 h-1.5 overflow-hidden rounded-full bg-muted">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(4, entry.sharePct)}%` }}
                  transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full rounded-full bg-fayda"
                />
              </div>
            </div>
          ))
        )}
      </div>

      <div>
        <p className="text-[0.75rem] font-semibold text-muted-foreground">
          {t('insights.topSizes')}
        </p>
        <div className="mt-2 flex flex-col gap-2">
          {sizes.slice(0, 5).map((entry) => (
            <div key={entry.key} className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-caption font-semibold tabular-nums">
                {sizeText(entry.labelFr) || '—'}
              </span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-fayda"
                  style={{ width: `${Math.max(3, entry.sharePct)}%` }}
                />
              </div>
              <span className="w-14 shrink-0 text-end text-[0.625rem] tabular-nums text-muted-foreground">
                {entry.qty === 1
                  ? t('insights.rankQtyOne')
                  : t('insights.rankQty', { n: entry.qty })}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
