import { CalendarClockIcon, CloudOffIcon, DownloadIcon, RefreshCwIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { ProductEmblem } from '@/components/brand'
import { FilterTabs, MoneyDual, SectionLabel } from '@/components/controls'
import { Spinner } from '@/components/ui/spinner'
import { toastManager } from '@/components/ui/toast'
import { formatDateShort, formatTime } from '@/domain/dates'
import { buildLinkedReport } from '@/domain/linked-report'
import {
  linkedDailySeries,
  linkedMonthlySeries,
  linkedRange,
  linkedSoldLines,
  linkedTopProducts,
  linkedTopSizes,
  linkedTotals,
  type LinkedDayPoint,
  type LinkedMonthPoint,
  type LinkedPeriod,
  type LinkedSoldLine,
  type LinkedTopEntry,
} from '@/domain/linked-stats'
import { buildSaleViews } from '@/domain/metrics'
import { formatDa, formatNumber, sizeText } from '@/domain/money'
import { lineVariantLabel } from '@/domain/options'
import type { SaleView } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { LinkedSaleSheet } from './LinkedSaleSheet'

type LinkedView = 'sales' | 'insights' | 'products'

/**
 * Blob download that survives iOS Safari: the anchor must live in the document
 * while the browser starts the download, and the URL must outlive the click.
 * Same guarantees as the owner's report export.
 */
function downloadFile(file: File): void {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = file.name
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const PERIODS: LinkedPeriod[] = ['today', '7d', 'month', 'year']
const PERIOD_LABEL: Record<
  LinkedPeriod,
  'common.today' | 'common.7d' | 'common.month' | 'common.year'
> = {
  today: 'common.today',
  '7d': 'common.7d',
  month: 'common.month',
  year: 'common.year',
}
const VIEWS: LinkedView[] = ['sales', 'insights', 'products']
const VIEW_LABEL: Record<
  LinkedView,
  'linked.viewSales' | 'linked.viewInsights' | 'linked.viewProducts'
> = {
  sales: 'linked.viewSales',
  insights: 'linked.viewInsights',
  products: 'linked.viewProducts',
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
  const [generatingPdf, setGeneratingPdf] = useState(false)

  // Read the clock on every render. A screen left open past midnight must not
  // keep "Aujourd'hui" pointing at yesterday: no useMemo on a time-based value.
  const { from, to } = linkedRange(period, settings.dayStartHour)

  // `reload` reads the clock when it runs, so coming back to the foreground
  // after midnight fetches the new day, not the one captured at mount.
  const reload = useCallback(() => {
    void refresh(linkedRange(period, settings.dayStartHour))
  }, [refresh, period, settings.dayStartHour])

  useEffect(() => {
    if (!link) return
    reload()
    // Returning from the iPhone's background is when a new business day is
    // usually discovered: refresh then, even if nothing else re-rendered.
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reload()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [link, reload])

  // Never leave a fiche open across a window change: its ticket may not belong
  // to the window now being loaded.
  useEffect(() => {
    setSelectedSaleId(null)
  }, [from, to])

  const views = useMemo(
    () => (snapshot ? buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments) : []),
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
  const months = useMemo(() => linkedMonthlySeries(views, from, to), [views, from, to])
  const soldLines = useMemo(() => linkedSoldLines(views), [views])
  const topProducts = useMemo(() => linkedTopProducts(views), [views])
  const topSizes = useMemo(() => linkedTopSizes(views), [views])
  const selectedView = useMemo(
    () => views.find((entry) => entry.sale.id === selectedSaleId) ?? null,
    [views, selectedSaleId],
  )

  // Content is only trustworthy when the snapshot covers the selected window:
  // showing yesterday's tickets under "Aujourd'hui" would lie about the shop.
  const windowReady = snapshot !== null && snapshot.from === from && snapshot.to === to
  const readySnapshot = windowReady ? snapshot : null
  const differentWindow = snapshot !== null && !windowReady
  const failed = error && !windowReady

  /**
   * Export the balance of the window on screen. The report is built from the
   * same `views` as the panels — no network call, no re-fetch, no write — and
   * the PDF renderer is only loaded when the operator asks for it.
   */
  const exportPdf = useCallback(async () => {
    if (generatingPdf || !link || !snapshot || !windowReady || totals.tickets === 0) return
    setGeneratingPdf(true)
    try {
      const module = await import('@/features/report/pdf')
      const report = buildLinkedReport({
        views,
        label: link.label || t('linked.title'),
        shopName: link.shopName,
        from: snapshot.from,
        to: snapshot.to,
        fetchedAt: snapshot.fetchedAt,
        truncated: snapshot.truncated === true,
      })
      const { bytes, filename } = await module.buildLinkedReportPdf(report, { language: lang })
      const file = new File([new Uint8Array(bytes)], filename, { type: 'application/pdf' })
      const nav = navigator as Navigator & {
        canShare?: (data: { files: File[] }) => boolean
        share?: (data: { files: File[]; title?: string }) => Promise<void>
      }
      if (nav.canShare?.({ files: [file] }) && nav.share) {
        try {
          await nav.share({
            files: [file],
            title: t('linked.pdfShareTitle', { shop: report.label }),
          })
        } catch (error) {
          // Dismissing the share sheet is silent; any other share failure still
          // gives the operator the PDF through the direct download.
          if (error instanceof DOMException && error.name === 'AbortError') return
          downloadFile(file)
        }
      } else {
        downloadFile(file)
      }
      toastManager.add({ title: t('report.pdfReady'), type: 'success' })
    } catch (error) {
      // Dismissing the iOS share sheet is not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        toastManager.add({ title: t('report.pdfFailed'), type: 'error' })
      }
    } finally {
      setGeneratingPdf(false)
    }
  }, [generatingPdf, link, snapshot, windowReady, totals.tickets, views, t, lang])

  return (
    <div className="flex flex-col gap-5 px-4 pb-6 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {t('linked.readOnly')}
          </p>
          <h1 className="mt-1 truncate text-h2">{link?.label || t('linked.title')}</h1>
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

      {differentWindow && snapshot && (
        <p className="flex items-center gap-2 rounded-xl bg-capital-soft px-3 py-2 text-caption font-medium text-capital">
          <CalendarClockIcon className="size-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
          {t('linked.otherWindow', {
            from: formatDateShort(snapshot.from, lang),
            to: formatDateShort(snapshot.to, lang),
          })}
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
        // The selection stays visible but greys out when the snapshot on screen
        // covers another window: it must not pretend to show this period.
        className={differentWindow ? 'opacity-60' : undefined}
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

      {!windowReady && !failed && (
        <div role="status" className="flex flex-col gap-2.5">
          <p className="text-caption font-medium text-muted-foreground">{t('linked.loading')}</p>
          <WindowSkeleton view={view} />
        </div>
      )}

      {readySnapshot?.truncated && (
        <p className="rounded-xl bg-capital-soft px-3 py-2 text-caption font-medium text-capital">
          {t('linked.truncated')}
        </p>
      )}

      {windowReady && view === 'sales' && (
        <SalesPanel
          views={tickets}
          totals={totals}
          period={period}
          lang={lang}
          onOpen={(saleId) => setSelectedSaleId(saleId)}
        />
      )}

      {windowReady && view === 'insights' && (
        <InsightsPanel
          totals={totals}
          days={days}
          months={months}
          yearly={period === 'year'}
          topProducts={topProducts}
          topSizes={topSizes}
          lang={lang}
          generating={generatingPdf}
          onExportPdf={exportPdf}
        />
      )}

      {windowReady && view === 'products' && (
        <ProductsPanel
          lines={soldLines}
          topProducts={topProducts}
          lang={lang}
          onOpen={(saleId) => setSelectedSaleId(saleId)}
        />
      )}

      <LinkedSaleSheet
        open={windowReady && selectedView !== null}
        view={selectedView}
        onClose={() => setSelectedSaleId(null)}
        lang={lang}
      />
    </div>
  )
}

/** Placeholder shown while the requested window is not on screen yet. */
function WindowSkeleton({ view }: { view: LinkedView }) {
  return (
    <div className="flex flex-col gap-2.5" aria-hidden="true">
      {view === 'sales' ? (
        [0, 1, 2].map((index) => (
          <div key={index} className="h-[5.25rem] animate-pulse rounded-2xl bg-card/60" />
        ))
      ) : (
        <>
          <div className="h-28 animate-pulse rounded-[1.5rem] bg-card/60" />
          <div className="h-24 animate-pulse rounded-[1.25rem] bg-card/60" />
        </>
      )}
    </div>
  )
}

function SalesPanel({
  views,
  totals,
  period,
  lang,
  onOpen,
}: {
  views: SaleView[]
  totals: ReturnType<typeof linkedTotals>
  period: LinkedPeriod
  lang: 'fr' | 'ar'
  onOpen: (saleId: string) => void
}) {
  const { t } = useI18n()
  // Canceled tickets stay listed as a trace but never count as a sale: the
  // section counter, like every aggregate, only sees the live ones.
  const liveCount = views.filter((view) => !view.canceled).length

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
              {liveCount === 1 ? t('linked.saleOne') : t('linked.salesCount', { n: liveCount })}
            </span>
          }
        >
          {t(PERIOD_LABEL[period])}
        </SectionLabel>

        {views.length === 0 && (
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
  const variants = [...new Set(view.lines.map((item) => lineVariantLabel(item, lang)))].filter(
    Boolean,
  )

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'flex w-full flex-col gap-2 rounded-2xl bg-card p-3.5 text-start shadow-card transition-transform active:scale-[0.99]',
        view.canceled && 'opacity-55',
      )}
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
              {[variants.join(' · '), view.sale.clientName].filter(Boolean).join(' · ')}
            </p>
            <p className="mt-0.5 text-[0.625rem] tabular-nums text-faint-foreground">
              {formatTime(view.sale.createdAt, lang)}
            </p>
          </div>
        </div>
        <MoneyDual amountDa={view.totalDa} align="end" />
      </div>

      {view.canceled ? (
        // A canceled ticket must leave a visible trace: what happened, and the
        // fact that it stays out of every total of this screen.
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.04em] text-muted-foreground">
            {t(view.cancelKind === 'mistake' ? 'journal.deletedMistake' : 'journal.canceled')}
          </span>
          <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-faint-foreground">
            {t('linked.excludedTotals')}
          </span>
        </div>
      ) : (
        (view.resteDa > 0 || view.sale.orderState) && (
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
        )
      )}
    </button>
  )
}

function InsightsPanel({
  totals,
  days,
  months,
  yearly,
  topProducts,
  topSizes,
  lang,
  generating,
  onExportPdf,
}: {
  totals: ReturnType<typeof linkedTotals>
  days: LinkedDayPoint[]
  months: LinkedMonthPoint[]
  yearly: boolean
  topProducts: LinkedTopEntry[]
  topSizes: LinkedTopEntry[]
  lang: 'fr' | 'ar'
  generating: boolean
  onExportPdf: () => Promise<void>
}) {
  const { t } = useI18n()

  return (
    <>
      {/* The section header doubles as the export bar: the PDF is the only
          action of this read-only view, and it cannot exist without a sale. */}
      <SectionLabel
        trailing={
          <ExportPdfButton
            generating={generating}
            disabled={totals.tickets === 0 || generating}
            onExport={() => void onExportPdf()}
          />
        }
      >
        {t('linked.viewInsights')}
      </SectionLabel>

      {totals.tickets === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-center text-caption text-muted-foreground">
          {t('linked.insightsEmpty')}
        </p>
      ) : (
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
              <span className="text-caption font-semibold text-muted-foreground">
                {t('money.da')}
              </span>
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
              trailing={
                <span className="text-[0.625rem] text-faint-foreground">{t('money.da')}</span>
              }
            >
              {yearly ? t('linked.perMonth') : t('linked.perDay')}
            </SectionLabel>
            {yearly ? (
              <LinkedBars
                bars={months.map((month) => ({ key: month.month, value: month.ca }))}
                label={t('linked.perMonth')}
                unit={t('linked.monthsUnit')}
              />
            ) : (
              <LinkedBars
                bars={days.map((day) => ({ key: day.date, value: day.ca }))}
                label={t('linked.perDay')}
                unit={t('linked.daysUnit')}
                first={days[0]?.date.slice(5)}
                last={days[days.length - 1]?.date.slice(5)}
              />
            )}
          </section>

          {yearly && <MonthsTable months={months} lang={lang} />}

          <TopList title={t('linked.topProducts')} entries={topProducts} lang={lang} />
          <TopList title={t('linked.topSizes')} entries={topSizes} lang={lang} sizeMode />
        </>
      )}
    </>
  )
}

/** Compact export action: label + icon, spinner while the PDF is generated. */
function ExportPdfButton({
  disabled,
  generating,
  onExport,
}: {
  disabled: boolean
  generating: boolean
  onExport: () => void
}) {
  const { t } = useI18n()

  return (
    <button
      type="button"
      onClick={onExport}
      disabled={disabled}
      aria-label={t('linked.exportPdf')}
      aria-busy={generating}
      className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3.5 text-[0.6875rem] font-semibold text-foreground transition-transform active:scale-95 disabled:opacity-40"
    >
      {generating ? (
        <Spinner className="size-3.5" aria-hidden="true" />
      ) : (
        <DownloadIcon className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
      )}
      <span>{t('linked.exportPdf')}</span>
    </button>
  )
}

function MonthsTable({ months, lang }: { months: LinkedMonthPoint[]; lang: 'fr' | 'ar' }) {
  const { t } = useI18n()
  const active = months.filter((month) => month.tickets > 0)
  if (active.length === 0) return null

  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>{t('linked.monthlyTable')}</SectionLabel>
      <ul className="flex flex-col gap-1.5" role="list">
        {active.map((month) => (
          <li
            key={month.month}
            className="flex items-center gap-3 rounded-xl bg-card px-3 py-2.5 shadow-card"
          >
            <span className="min-w-0 flex-1 truncate text-caption font-semibold">
              {monthLabel(month.month, lang)}
            </span>
            <span className="shrink-0 text-[0.625rem] tabular-nums text-muted-foreground">
              {month.tickets === 1
                ? t('linked.saleOne')
                : t('linked.salesCount', { n: month.tickets })}
            </span>
            <span className="shrink-0 text-caption font-semibold tabular-nums">
              {formatDa(month.ca)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** `2026-03` → « mars » / « مارس ». */
function monthLabel(month: string, lang: 'fr' | 'ar'): string {
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5, 7)) - 1
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-DZ' : 'fr-FR', {
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(new Date(year, index, 1))
}

function ProductsPanel({
  lines,
  topProducts,
  lang,
  onOpen,
}: {
  lines: LinkedSoldLine[]
  topProducts: LinkedTopEntry[]
  lang: 'fr' | 'ar'
  onOpen: (saleId: string) => void
}) {
  const { t } = useI18n()

  if (lines.length === 0) {
    return (
      <p className="rounded-2xl bg-card p-5 text-center text-caption text-muted-foreground">
        {t('linked.productsEmpty')}
      </p>
    )
  }

  return (
    <>
      <TopList title={t('linked.topProducts')} entries={topProducts} lang={lang} />
      <section className="flex flex-col gap-2">
        <SectionLabel
          trailing={
            <span className="text-[0.625rem] tabular-nums text-faint-foreground">
              {lines.length}
            </span>
          }
        >
          {t('linked.soldProducts')}
        </SectionLabel>
        <ul className="flex flex-col gap-1.5" role="list">
          {lines.map((line) => (
            <li key={line.id}>
              <button
                type="button"
                onClick={() => onOpen(line.saleId)}
                className="flex w-full items-center gap-3 rounded-xl bg-card px-3 py-2.5 text-start shadow-card transition-transform active:scale-[0.99]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-caption font-semibold">
                    {lang === 'ar' ? line.nameAr : line.nameFr}
                  </p>
                  <p className="text-[0.625rem] tabular-nums text-muted-foreground">
                    {/* `LinkedSoldLine` carries the size only today: the label
                        falls back to the size, no invented shade (UX-SPEC §6.4). */}
                    {lineVariantLabel(line, lang)} · ×{line.qty} ·{' '}
                    {formatDateShort(line.date, lang)}
                  </p>
                </div>
                <span className="shrink-0 text-caption font-semibold tabular-nums">
                  {formatDa(line.totalDa)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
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

function LinkedBars({
  bars,
  label,
  unit,
  first,
  last,
}: {
  bars: { key: string; value: number }[]
  label: string
  unit: string
  first?: string
  last?: string
}) {
  const max = Math.max(1, ...bars.map((bar) => bar.value))
  return (
    <>
      <div
        role="img"
        aria-label={`${label} — ${bars.length} ${unit}`}
        className="flex h-28 items-end gap-1.5"
      >
        {bars.map((bar) => (
          <div
            key={bar.key}
            className={cn(
              'min-w-1 flex-1 rounded-t-md',
              bar.value > 0 ? 'bg-fayda-bright/80' : 'bg-muted',
            )}
            style={{
              height: `${bar.value > 0 ? Math.max(6, Math.round((bar.value / max) * 100)) : 3}%`,
            }}
          />
        ))}
      </div>
      {first && last && (
        <div className="flex justify-between text-[0.5625rem] tabular-nums text-faint-foreground">
          <span>{first}</span>
          <span>{last}</span>
        </div>
      )}
    </>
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
