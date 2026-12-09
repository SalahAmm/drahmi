import { CloudOffIcon, RefreshCwIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { ProductEmblem } from '@/components/brand'
import { FilterTabs, MoneyDual, SectionLabel } from '@/components/controls'
import { formatTime, rangeFor } from '@/domain/dates'
import {
  linkedDailySeries,
  linkedTopProducts,
  linkedTopSizes,
  linkedTotals,
  type LinkedDayPoint,
  type LinkedTopEntry,
} from '@/domain/linked-stats'
import { buildSaleViews } from '@/domain/metrics'
import { formatDa, formatNumber, sizeText } from '@/domain/money'
import type { SaleView } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { LinkedSaleSheet } from './LinkedSaleSheet'

type LinkedPeriod = 'today' | '7d' | 'month'
type LinkedView = 'sales' | 'insights'

const PERIODS: LinkedPeriod[] = ['today', '7d', 'month']
const PERIOD_LABEL: Record<LinkedPeriod, 'common.today' | 'common.7d' | 'common.month'> = {
  today: 'common.today',
  '7d': 'common.7d',
  month: 'common.month',
}
const VIEWS: LinkedView[] = ['sales', 'insights']
const VIEW_LABEL: Record<LinkedView, 'linked.viewSales' | 'linked.viewInsights'> = {
  sales: 'linked.viewSales',
  insights: 'linked.viewInsights',
}

/**
 * Read-only view of the linked shop.
 *
 * Nothing here writes: no IndexedDB, no outbox, no cloud mutation. The tickets
 * are read window by window and cached for offline display, so the owner's own
 * numbers can never be affected by this screen. There is no purchase price in
 * this shop, so the stats show turnover and cash — never a Fayda.
 */
export function LinkedShopScreen() {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const link = useLinkedShopStore((state) => state.link)
  const snapshot = useLinkedShopStore((state) => state.snapshot)
  const loading = useLinkedShopStore((state) => state.loading)
  const stale = useLinkedShopStore((state) => state.stale)
  const error = useLinkedShopStore((state) => state.error)
  const refresh = useLinkedShopStore((state) => state.refresh)

  const [view, setView] = useState<LinkedView>('sales')
  const [period, setPeriod] = useState<LinkedPeriod>('today')
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null)

  const range = useMemo(
    () => rangeFor(period, settings.dayStartHour),
    [period, settings.dayStartHour],
  )
  const { from, to } = range

  const reload = useCallback(() => {
    void refresh({ from, to })
  }, [refresh, from, to])

  useEffect(() => {
    if (link) reload()
  }, [link, reload])

  const views = useMemo(
    () =>
      snapshot
        ? buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments).filter(
            (entry) => !entry.canceled,
          )
        : [],
    [snapshot],
  )

  const tickets = useMemo(
    () =>
      [...views].sort(
        (a, b) =>
          b.sale.createdAt.localeCompare(a.sale.createdAt) || b.sale.id.localeCompare(a.sale.id),
      ),
    [views],
  )

  const totals = useMemo(() => linkedTotals(views), [views])
  const days = useMemo(() => linkedDailySeries(views, from, to), [views, from, to])
  const topProducts = useMemo(() => linkedTopProducts(views), [views])
  const topSizes = useMemo(() => linkedTopSizes(views), [views])
  const selectedView = useMemo(
    () => views.find((entry) => entry.sale.id === selectedSaleId) ?? null,
    [views, selectedSaleId],
  )

  const pending = loading && snapshot === null
  const failed = error && snapshot === null
  const showContent = !failed && (snapshot !== null || pending)

  return (
    <div className="flex flex-col gap-5 px-4 pb-6 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {t('linked.readOnly')}
          </p>
          <h1 className="mt-1 truncate text-h2">{link?.label ?? t('linked.title')}</h1>
          <p className="mt-0.5 truncate text-caption text-muted-foreground">
            {link?.shopName ?? t('linked.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={reload}
          aria-label={t('linked.refresh')}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-foreground transition-transform active:scale-95"
        >
          <RefreshCwIcon
            className={cn('size-4.5', loading && 'animate-spin')}
            strokeWidth={1.9}
            aria-hidden="true"
          />
        </button>
      </header>

      {stale && snapshot && (
        <p className="flex items-center gap-2 rounded-xl bg-capital-soft px-3 py-2 text-caption font-medium text-capital">
          <CloudOffIcon className="size-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
          {t('linked.offline', { time: formatTime(snapshot.fetchedAt, lang) })}
        </p>
      )}

      <FilterTabs
        layoutId="linked-view"
        options={VIEWS.map((value) => ({ value, label: t(VIEW_LABEL[value]) }))}
        value={view}
        onChange={(next) => setView(next)}
      />

      <FilterTabs
        layoutId="linked-period"
        options={PERIODS.map((value) => ({ value, label: t(PERIOD_LABEL[value]) }))}
        value={period}
        onChange={(next) => setPeriod(next)}
      />

      {failed && (
        <div className="flex flex-col items-start gap-3 rounded-[1.25rem] bg-card p-5 shadow-card">
          <p className="text-body font-semibold">{t('linked.error')}</p>
          <button
            type="button"
            onClick={reload}
            className="rounded-xl bg-secondary px-4 py-2.5 text-caption font-semibold"
          >
            {t('linked.refresh')}
          </button>
        </div>
      )}

      {showContent && snapshot?.truncated && (
        <p className="rounded-xl bg-capital-soft px-3 py-2 text-caption font-medium text-capital">
          {t('linked.truncated')}
        </p>
      )}

      {showContent && view === 'sales' && (
        <SalesPanel
          views={tickets}
          totals={totals}
          pending={pending}
          period={period}
          lang={lang}
          onOpen={(saleId) => setSelectedSaleId(saleId)}
        />
      )}

      {showContent && view === 'insights' && (
        <InsightsPanel
          totals={totals}
          days={days}
          topProducts={topProducts}
          topSizes={topSizes}
          pending={pending}
          lang={lang}
        />
      )}

      <LinkedSaleSheet
        open={selectedView !== null}
        view={selectedView}
        onClose={() => setSelectedSaleId(null)}
        lang={lang}
      />
    </div>
  )
}

function SalesPanel({
  views,
  totals,
  pending,
  period,
  lang,
  onOpen,
}: {
  views: SaleView[]
  totals: ReturnType<typeof linkedTotals>
  pending: boolean
  period: LinkedPeriod
  lang: 'fr' | 'ar'
  onOpen: (saleId: string) => void
}) {
  const { t } = useI18n()

  return (
    <>
      <section className="grid grid-cols-2 gap-3" aria-label={t('linked.title')}>
        <div className="rounded-[1.25rem] bg-card p-4 shadow-card">
          <p className="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {t('linked.collected')}
          </p>
          <MoneyDual amountDa={totals.collected} className="mt-1.5" />
        </div>
        <div className="rounded-[1.25rem] bg-card p-4 shadow-card">
          <p className="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {t('linked.remaining')}
          </p>
          <MoneyDual amountDa={totals.remaining} className="mt-1.5" />
        </div>
      </section>

      <p className="text-caption font-medium text-muted-foreground">{t('linked.separate')}</p>

      <section className="flex flex-col gap-2.5" aria-label={t('journal.sales')}>
        <SectionLabel
          trailing={
            <span className="text-[0.625rem] tabular-nums text-faint-foreground">
              {views.length === 1
                ? t('linked.saleOne')
                : t('linked.salesCount', { n: views.length })}
            </span>
          }
        >
          {t(PERIOD_LABEL[period])}
        </SectionLabel>

        {pending && (
          <ul className="flex flex-col gap-2.5" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <li key={index} className="h-[5.25rem] animate-pulse rounded-2xl bg-card/60" />
            ))}
          </ul>
        )}

        {!pending && views.length === 0 && (
          <p className="rounded-2xl bg-card p-5 text-center text-caption text-muted-foreground">
            {t('linked.empty')}
          </p>
        )}

        <ul className="flex flex-col gap-2.5" role="list">
          {views.map((view) => (
            <li key={view.sale.id}>
              <SaleTile view={view} lang={lang} onOpen={() => onOpen(view.sale.id)} />
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function SaleTile({
  view,
  lang,
  onOpen,
}: {
  view: SaleView
  lang: 'fr' | 'ar'
  onOpen: () => void
}) {
  const { t } = useI18n()
  const line = view.lines[0]
  const models = [...new Set(view.lines.map((item) => item.nameFr))]
  const title =
    lang === 'ar'
      ? [...new Set(view.lines.map((item) => item.nameAr))].join(' · ')
      : models.join(' · ')
  const sizes = [...new Set(view.lines.map((item) => item.sizeLabel))].filter(Boolean).join(' · ')

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full flex-col gap-2 rounded-2xl bg-card p-3.5 text-start shadow-card transition-transform active:scale-[0.99]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
            <ProductEmblem emblem={line?.emblem ?? 'custom'} className="size-8" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-body font-semibold">
              {title || line?.nameFr || t('linked.title')}
            </p>
            <p className="mt-0.5 truncate text-caption text-muted-foreground">
              {[sizes, view.sale.clientName].filter(Boolean).join(' · ')}
            </p>
            <p className="mt-0.5 text-[0.625rem] tabular-nums text-faint-foreground">
              {formatTime(view.sale.createdAt, lang)}
            </p>
          </div>
        </div>
        <MoneyDual amountDa={view.totalDa} align="end" />
      </div>

      {(view.resteDa > 0 || view.sale.orderState) && (
        <div className="flex flex-wrap gap-1.5">
          {view.sale.orderState && (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
              {t(view.sale.orderState === 'delivered' ? 'journal.delivered' : 'journal.order')}
            </span>
          )}
          {view.resteDa > 0 && (
            <span className="rounded-full bg-capital-soft px-2.5 py-1 text-[0.625rem] font-semibold tabular-nums text-capital">
              {t('linked.remaining')} {formatDa(view.resteDa)}
            </span>
          )}
        </div>
      )}
    </button>
  )
}

function InsightsPanel({
  totals,
  days,
  topProducts,
  topSizes,
  pending,
  lang,
}: {
  totals: ReturnType<typeof linkedTotals>
  days: LinkedDayPoint[]
  topProducts: LinkedTopEntry[]
  topSizes: LinkedTopEntry[]
  pending: boolean
  lang: 'fr' | 'ar'
}) {
  const { t } = useI18n()

  if (pending) {
    return (
      <div className="flex flex-col gap-3" aria-hidden="true">
        <div className="h-28 animate-pulse rounded-[1.5rem] bg-card/60" />
        <div className="h-24 animate-pulse rounded-[1.25rem] bg-card/60" />
      </div>
    )
  }

  if (totals.tickets === 0) {
    return (
      <p className="rounded-2xl bg-card p-5 text-center text-caption text-muted-foreground">
        {t('linked.insightsEmpty')}
      </p>
    )
  }

  return (
    <>
      <section
        className="rounded-[1.5rem] bg-card p-5 shadow-card"
        aria-label={t('linked.viewInsights')}
      >
        <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {t('insights.totalSold')}
        </p>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-[2.375rem] font-bold leading-none tracking-[-0.04em] tabular-nums text-foreground">
            {formatNumber(totals.ca)}
          </span>
          <span className="text-caption font-semibold text-muted-foreground">{t('money.da')}</span>
        </div>
        <p className="mt-1 text-caption font-medium tabular-nums text-muted-foreground">
          {totals.tickets === 1
            ? t('linked.saleOne')
            : t('linked.salesCount', { n: totals.tickets })}
        </p>
      </section>

      <section className="grid grid-cols-2 gap-3" aria-label={t('linked.viewInsights')}>
        <KpiCard label={t('linked.collected')} amountDa={totals.collected} />
        <KpiCard label={t('linked.remaining')} amountDa={totals.remaining} />
        <KpiCard label={t('insights.basket')} amountDa={totals.basketDa} />
        <KpiCard label={t('journal.sales')} value={String(totals.tickets)} />
      </section>

      <section className="flex flex-col gap-2 rounded-[1.25rem] bg-card p-4 shadow-card">
        <SectionLabel
          trailing={<span className="text-[0.625rem] text-faint-foreground">{t('money.da')}</span>}
        >
          {t('linked.perDay')}
        </SectionLabel>
        <LinkedBars points={days} label={t('linked.perDay')} />
        <div className="flex justify-between text-[0.5625rem] tabular-nums text-faint-foreground">
          <span>{days[0]?.date.slice(5)}</span>
          <span>{days[days.length - 1]?.date.slice(5)}</span>
        </div>
      </section>

      <TopList title={t('linked.topProducts')} entries={topProducts} lang={lang} />
      <TopList title={t('linked.topSizes')} entries={topSizes} lang={lang} sizeMode />
    </>
  )
}

function KpiCard({ label, amountDa, value }: { label: string; amountDa?: number; value?: string }) {
  return (
    <div className="rounded-[1.25rem] bg-card p-4 shadow-card">
      <p className="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </p>
      {amountDa !== undefined ? (
        <MoneyDual amountDa={amountDa} className="mt-1.5" />
      ) : (
        <p className="mt-1.5 text-h3 tabular-nums">{value}</p>
      )}
    </div>
  )
}

function LinkedBars({ points, label }: { points: LinkedDayPoint[]; label: string }) {
  const max = Math.max(1, ...points.map((point) => point.ca))
  return (
    <div
      role="img"
      aria-label={`${label} — ${points.length} jours`}
      className="flex h-28 items-end gap-1.5"
    >
      {points.map((point) => (
        <div
          key={point.date}
          className={cn(
            'min-w-1 flex-1 rounded-t-md',
            point.ca > 0 ? 'bg-fayda-bright/80' : 'bg-muted',
          )}
          style={{
            height: `${point.ca > 0 ? Math.max(6, Math.round((point.ca / max) * 100)) : 3}%`,
          }}
        />
      ))}
    </div>
  )
}

function TopList({
  title,
  entries,
  lang,
  sizeMode = false,
}: {
  title: string
  entries: LinkedTopEntry[]
  lang: 'fr' | 'ar'
  sizeMode?: boolean
}) {
  if (entries.length === 0) return null

  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>{title}</SectionLabel>
      <ul className="flex flex-col gap-1.5" role="list">
        {entries.map((entry, index) => (
          <li
            key={entry.key}
            className="flex items-center gap-3 rounded-xl bg-card px-3 py-2.5 shadow-card"
          >
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-[0.625rem] font-bold tabular-nums text-muted-foreground">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1 truncate text-caption font-semibold">
              {sizeMode ? sizeText(entry.nameFr) : lang === 'ar' ? entry.nameAr : entry.nameFr}
            </span>
            <span className="shrink-0 text-[0.625rem] tabular-nums text-muted-foreground">
              ×{entry.qty}
            </span>
            <span className="shrink-0 text-caption font-semibold tabular-nums">
              {formatDa(entry.revenueDa)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
