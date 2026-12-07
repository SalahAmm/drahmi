import { DownloadIcon, XIcon } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

import { EmptyState } from '@/components/brand'
import { FilterTabs, SectionLabel } from '@/components/controls'
import { Spinner } from '@/components/ui/spinner'
import { toastManager } from '@/components/ui/toast'
import { todayKey } from '@/domain/dates'
import { formatDa, formatM, formatNumber, isolateMoney } from '@/domain/money'
import { computeRevenueReport, monthName } from '@/domain/revenue-report'
import type { RevenueReport, RevenueYear } from '@/domain/revenue-report'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useSaleViews } from '@/state/hooks'
import { useAppStore } from '@/state/store'

const YEAR_GRID = 'grid-cols-[3.25rem_2.25rem_1fr_1fr_1fr]'

/**
 * Blob download that survives iOS Safari: the anchor must live in the document
 * while the browser starts the download, and the URL must outlive the click.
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

/**
 * The yearly balance, opened from Bilans: one full-screen page that shows the
 * selected year, its twelve months and every year the shop has traded, then
 * prints the same report as a PDF. Amounts stay integer dinars; the formatting
 * helpers own the units, so no money formula is duplicated here.
 */
export function RevenueReport({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const views = useSaleViews()
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const settings = useAppStore((state) => state.settings)

  const report = useMemo(
    () => computeRevenueReport(views, payments, movements, settings),
    [views, payments, movements, settings],
  )

  const [selectedYear, setSelectedYear] = useState(
    () =>
      report.years.find((entry) => entry.year === report.currentYear)?.year ??
      report.years[0]?.year ??
      report.currentYear,
  )
  const [generating, setGenerating] = useState(false)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  const yearData =
    report.years.find((entry) => entry.year === selectedYear) ??
    report.years.find((entry) => entry.year === report.currentYear) ??
    report.years[0]

  const today = todayKey(settings.dayStartHour)
  const currentMonthIndex = Number(today.slice(5, 7)) - 1

  // The bilans tab opened this page from a button: give the focus back on close.
  useEffect(() => {
    const trigger = document.activeElement
    return () => {
      if (trigger instanceof HTMLElement) trigger.focus()
    }
  }, [])

  // A full-screen page behaves like a modal: start on its explicit close button.
  useEffect(() => {
    closeButtonRef.current?.focus()
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const downloadPdf = async () => {
    if (report.empty || !yearData || generating) return
    setGenerating(true)
    try {
      const module = await import('@/features/report/pdf')
      const { bytes, filename } = await module.buildRevenueReportPdf(report, {
        language: lang,
        shopName: settings.shopName,
        generatedAt: new Date(),
        year: yearData.year,
        today,
      })
      const file = new File([new Uint8Array(bytes)], filename, { type: 'application/pdf' })
      const nav = navigator as Navigator & {
        canShare?: (data: { files: File[] }) => boolean
        share?: (data: { files: File[]; title?: string }) => Promise<void>
      }
      if (nav.canShare?.({ files: [file] }) && nav.share) {
        try {
          await nav.share({
            files: [file],
            title: t('report.shareTitle', { shop: settings.shopName }),
          })
        } catch (error) {
          // Dismissing the share sheet is silent; any other share failure still
          // gives the operator his PDF through the direct download.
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
      setGenerating(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-background">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="revenue-report-title"
        className="safe-top flex h-svh flex-col"
      >
        <header className="flex items-start justify-between gap-3 px-4 pb-2 pt-2">
          <div className="min-w-0">
            <h1 id="revenue-report-title" className="text-h2">
              {t('report.title')}
            </h1>
            <p className="mt-0.5 text-caption text-muted-foreground">{t('report.subtitle')}</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary"
          >
            <XIcon className="size-4.5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          {report.empty || !yearData ? (
            <EmptyState
              title={t('report.emptyTitle')}
              body={t('report.emptyBody')}
              className="py-16"
            />
          ) : (
            <div className="flex flex-col gap-3">
              <FilterTabs
                layoutId="report-year"
                options={report.years.map((entry) => ({
                  value: String(entry.year),
                  label: String(entry.year),
                }))}
                value={String(yearData.year)}
                onChange={(next) => setSelectedYear(Number(next))}
              />

              <YearSummary year={yearData} />

              {yearData.metrics.pendingCostCount > 0 && (
                <p className="rounded-xl bg-capital-soft px-3 py-2 text-[0.6875rem] font-semibold leading-snug text-capital">
                  {t('report.pendingNote', {
                    count: yearData.metrics.pendingCostCount,
                    amount: formatDa(yearData.pendingRevenue),
                  })}
                </p>
              )}

              <MonthsTable
                year={yearData}
                currentYear={report.currentYear}
                currentMonthIndex={currentMonthIndex}
              />

              <YearsTable report={report} selectedYear={yearData.year} onSelect={setSelectedYear} />
            </div>
          )}
        </div>

        <footer className="sticky bottom-0 border-t border-hairline bg-background px-4 pt-2.5 pb-[max(env(safe-area-inset-bottom),0.5rem)]">
          <button
            type="button"
            onClick={() => void downloadPdf()}
            disabled={report.empty || !yearData || generating}
            className="flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-body-lg font-semibold text-primary-foreground shadow-card transition-transform active:scale-[0.99] disabled:opacity-40"
          >
            {generating ? (
              <Spinner className="size-5" aria-hidden="true" />
            ) : (
              <DownloadIcon className="size-5" aria-hidden="true" />
            )}
            <span>{t(generating ? 'report.pdfGenerating' : 'report.pdfButton')}</span>
          </button>
        </footer>
      </div>
    </div>
  )
}

function YearSummary({ year }: { year: RevenueYear }) {
  const { t } = useI18n()
  const metrics = year.metrics

  return (
    <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
      <p className="text-caption font-medium text-muted-foreground">{t('insights.totalSold')}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <span
          dir="ltr"
          className="text-[2.375rem] font-bold leading-none tracking-[-0.04em] tabular-nums"
        >
          {isolateMoney(formatNumber(metrics.ca))}
        </span>
        <span className="text-caption font-semibold text-muted-foreground">{t('money.da')}</span>
      </div>
      <p className="mt-0.5 text-[0.625rem] font-medium tabular-nums text-faint-foreground">
        {formatM(metrics.ca)}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-hairline pt-2.5">
        <YearStat label={t('insights.caisse')} value={formatDa(metrics.encaisse)} />
        <YearStat
          label={t('insights.fayda')}
          value={formatDa(metrics.faydaNette)}
          tone={metrics.faydaNette < 0 ? 'perte' : 'fayda'}
        />
        <YearStat label={t('insights.capital')} value={formatDa(metrics.rasElMal)} tone="capital" />
        <YearStat label={t('report.charges')} value={formatDa(metrics.charges)} />
        <YearStat label={t('insights.sortiesShort')} value={formatDa(metrics.sorties)} />
        <YearStat
          label={t('insights.sales')}
          value={isolateMoney(formatNumber(metrics.nbVentes))}
        />
        <YearStat label={t('insights.basket')} value={formatDa(metrics.panierMoyen)} />
        <YearStat label={t('journal.reste')} value={formatDa(metrics.resteEnAttente)} />
      </div>
    </section>
  )
}

function YearStat({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: string
  tone?: 'default' | 'capital' | 'fayda' | 'perte'
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-[0.75rem] font-medium text-muted-foreground">{label}</span>
      <span
        className={cn(
          'truncate whitespace-nowrap text-[0.9375rem] font-semibold leading-tight tabular-nums',
          tone === 'capital' && 'text-capital',
          tone === 'fayda' && 'text-fayda',
          tone === 'perte' && 'text-perte',
        )}
      >
        {value}
      </span>
    </div>
  )
}

function MonthsTable({
  year,
  currentYear,
  currentMonthIndex,
}: {
  year: RevenueYear
  currentYear: number
  currentMonthIndex: number
}) {
  const { t, lang } = useI18n()

  return (
    <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
      <SectionLabel trailing={<AmountUnit />}>{t('report.monthsTitle')}</SectionLabel>

      <table className="mt-2 w-full table-fixed border-collapse">
        <caption className="sr-only">{t('report.monthsTitle')}</caption>
        <colgroup>
          <col className="w-[23%]" />
          <col className="w-[12%]" />
          <col className="w-[21.67%]" />
          <col className="w-[21.67%]" />
          <col className="w-[21.66%]" />
        </colgroup>
        <thead>
          <tr className="text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-faint-foreground">
            <th scope="col" className="pb-1.5 text-start font-semibold">
              {t('report.monthColumn')}
            </th>
            <th scope="col" className="pb-1.5 text-end font-semibold">
              {t('insights.sales')}
            </th>
            <th scope="col" className="pb-1.5 text-end font-semibold">
              {t('insights.totalSold')}
            </th>
            <th scope="col" className="pb-1.5 text-end font-semibold">
              {t('insights.caisse')}
            </th>
            <th scope="col" className="pb-1.5 text-end font-semibold">
              {t('insights.legendRest')}
            </th>
          </tr>
        </thead>
        <tbody>
          {year.months.map((month) => {
            const current = year.year === currentYear && month.monthIndex === currentMonthIndex
            const metrics = month.metrics
            return (
              <Fragment key={month.key}>
                <tr className={cn('border-t border-hairline/70', current && 'bg-fayda-soft/60')}>
                  <th scope="row" className="py-1.5 pe-1 text-start text-[0.75rem] font-semibold">
                    {monthName(year.year, month.monthIndex, lang)}
                  </th>
                  <td className="py-1.5 text-end text-[0.6875rem] tabular-nums text-muted-foreground">
                    {isolateMoney(formatNumber(metrics.nbVentes))}
                  </td>
                  <td className="py-1.5 text-end text-[0.6875rem] font-semibold tabular-nums">
                    {isolateMoney(formatNumber(metrics.ca))}
                    <MoneyUnit />
                  </td>
                  <td className="py-1.5 text-end text-[0.6875rem] tabular-nums text-muted-foreground">
                    {isolateMoney(formatNumber(metrics.encaisse))}
                    <MoneyUnit />
                  </td>
                  <td
                    className={cn(
                      'py-1.5 text-end text-[0.6875rem] font-semibold tabular-nums',
                      metrics.faydaNette < 0 && 'text-perte',
                    )}
                  >
                    {isolateMoney(formatNumber(metrics.faydaNette))}
                    <MoneyUnit />
                  </td>
                </tr>
                <tr className={cn(current && 'bg-fayda-soft/60')}>
                  <td
                    colSpan={5}
                    className="pb-1.5 text-[0.625rem] leading-snug text-faint-foreground"
                  >
                    {t('insights.capital')}{' '}
                    <span className="tabular-nums">{formatDa(metrics.rasElMal)}</span>
                    {' · '}
                    {t('report.charges')}{' '}
                    <span className="tabular-nums">{formatDa(metrics.charges)}</span>
                    {' · '}
                    {t('insights.sortiesShort')}{' '}
                    <span className="tabular-nums">{formatDa(metrics.sorties)}</span>
                  </td>
                </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

function YearsTable({
  report,
  selectedYear,
  onSelect,
}: {
  report: RevenueReport
  selectedYear: number
  onSelect: (year: number) => void
}) {
  const { t } = useI18n()

  return (
    <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
      <SectionLabel trailing={<AmountUnit />}>{t('report.yearsTitle')}</SectionLabel>

      <div
        className={cn(
          'mt-2 grid items-center gap-1.5 px-1 pb-1.5 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-faint-foreground',
          YEAR_GRID,
        )}
        aria-hidden="true"
      >
        <span className="text-start">{t('report.yearColumn')}</span>
        <span className="text-end">{t('insights.sales')}</span>
        <span className="text-end">{t('insights.totalSold')}</span>
        <span className="text-end">{t('insights.caisse')}</span>
        <span className="text-end">{t('insights.legendRest')}</span>
      </div>

      <div className="flex flex-col">
        {report.years.map((entry) => {
          const metrics = entry.metrics
          const active = entry.year === selectedYear
          const label = [
            `${t('report.yearColumn')} ${entry.year}`,
            `${t('insights.sales')} ${formatNumber(metrics.nbVentes)}`,
            `${t('insights.totalSold')} ${formatDa(metrics.ca)}`,
            `${t('insights.caisse')} ${formatDa(metrics.encaisse)}`,
            `${t('insights.fayda')} ${formatDa(metrics.faydaNette)}`,
          ].join(' · ')
          return (
            <button
              key={entry.year}
              type="button"
              onClick={() => onSelect(entry.year)}
              aria-pressed={active}
              aria-label={label}
              className={cn(
                'grid min-h-11 items-center gap-1.5 rounded-xl border-t border-hairline/70 px-1 text-start first:border-t-0',
                YEAR_GRID,
                active ? 'bg-secondary' : 'bg-transparent',
              )}
            >
              <span className="text-[0.8125rem] font-semibold tabular-nums">
                {isolateMoney(String(entry.year))}
              </span>
              <span className="text-end text-[0.6875rem] tabular-nums text-muted-foreground">
                {isolateMoney(formatNumber(metrics.nbVentes))}
              </span>
              <span className="text-end text-[0.6875rem] font-semibold tabular-nums">
                {isolateMoney(formatNumber(metrics.ca))}
              </span>
              <span className="text-end text-[0.6875rem] tabular-nums text-muted-foreground">
                {isolateMoney(formatNumber(metrics.encaisse))}
              </span>
              <span
                className={cn(
                  'text-end text-[0.6875rem] font-semibold tabular-nums',
                  metrics.faydaNette < 0 && 'text-perte',
                )}
              >
                {isolateMoney(formatNumber(metrics.faydaNette))}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** Visually silent currency suffix so every amount is read with its unit. */
function MoneyUnit() {
  const { t } = useI18n()
  return <span className="sr-only"> {t('money.da')}</span>
}

/** Small "DA" caption on a section heading: the tables print bare numbers. */
function AmountUnit() {
  const { t } = useI18n()
  return (
    <span className="text-[0.625rem] font-semibold text-faint-foreground">{t('money.da')}</span>
  )
}
