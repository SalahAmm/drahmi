import { motion } from 'motion/react'
import { TrendingUpIcon } from 'lucide-react'
import { useMemo, useState } from 'react'

import { DeltaPill, FilterTabs, SectionLabel } from '@/components/controls'
import { EmptyState } from '@/components/brand'
import { computeDailySeries, variationPct, type DayPoint } from '@/domain/metrics'
import { formatDayLabel, formatDayShort, formatLongDay, todayKey } from '@/domain/dates'
import { formatDa, formatM, formatShortDa } from '@/domain/money'
import type { Period } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { usePeriodMetrics, useSaleViews, useTopEntries } from '@/state/hooks'
import { useAppStore } from '@/state/store'

export function InsightsScreen() {
  const { t, lang } = useI18n()
  const [period, setPeriod] = useState<Period>('7d')
  const { metrics, previous, range } = usePeriodMetrics(period)
  const views = useSaleViews()
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const settings = useAppStore((state) => state.settings)
  const topModels = useTopEntries(period, 'product')
  const topSizes = useTopEntries(period, 'size')

  const chartRange = useMemo(() => {
    if (period !== 'all') return range
    const earliest = views.reduce(
      (min, view) => (view.sale.businessDate < min ? view.sale.businessDate : min),
      todayKey(settings.dayStartHour),
    )
    return { from: earliest, to: todayKey(settings.dayStartHour) }
  }, [period, range, views, settings.dayStartHour])

  const chartFrom = useMemo(() => {
    const start = new Date(`${chartRange.from}T00:00:00`)
    const today = new Date(`${chartRange.to}T00:00:00`)
    const days = Math.round((today.getTime() - start.getTime()) / 86_400_000) + 1
    if (days <= 31) return chartRange.from
    const capped = new Date(today)
    capped.setDate(capped.getDate() - 30)
    return `${capped.getFullYear()}-${String(capped.getMonth() + 1).padStart(2, '0')}-${String(capped.getDate()).padStart(2, '0')}`
  }, [chartRange])

  const series = useMemo(
    () => computeDailySeries(views, payments, movements, chartFrom, chartRange.to),
    [views, payments, movements, chartFrom, chartRange.to],
  )

  const noData =
    metrics.ca === 0 && metrics.encaisse === 0 && series.every((point) => point.ca === 0)

  const faydaDelta = variationPct(metrics.faydaNette, previous.faydaNette)
  const caisseDelta = variationPct(metrics.encaisse, previous.encaisse)
  const basketDelta = variationPct(metrics.panierMoyen, previous.panierMoyen)

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-h1">{t('insights.title')}</h1>
        <span className="inline-flex items-center gap-1 text-[0.625rem] font-semibold text-muted-foreground">
          <TrendingUpIcon className="size-3.5" aria-hidden="true" />
          {formatLongDay(range.to, lang)}
        </span>
      </div>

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

      <div className="grid grid-cols-2 gap-3">
        <KpiCard
          label={t('insights.fayda')}
          value={formatDa(metrics.faydaNette)}
          secondary={formatM(metrics.faydaNette)}
          delta={faydaDelta}
          tone="fayda"
        />
        <KpiCard
          label={t('insights.caisse')}
          value={formatDa(metrics.encaisse)}
          secondary={formatM(metrics.encaisse)}
          delta={caisseDelta}
          tone="neutral"
        />
        <KpiCard
          label={t('insights.capital')}
          value={formatDa(metrics.rasElMal)}
          secondary={formatM(metrics.rasElMal)}
          tone="capital"
        />
        <KpiCard
          label={t('insights.basket')}
          value={formatDa(metrics.panierMoyen)}
          secondary={formatM(metrics.panierMoyen)}
          delta={basketDelta}
          tone="neutral"
        />
      </div>

      <div className="flex items-stretch gap-3">
        <div className="flex flex-1 flex-col rounded-2xl bg-card p-3.5 shadow-card">
          <span className="truncate text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {t('insights.sales')}
          </span>
          <span className="mt-1 whitespace-nowrap text-[1.0625rem] font-semibold leading-tight tabular-nums">
            {metrics.nbVentes}
          </span>
        </div>
        <div className="flex flex-1 flex-col rounded-2xl bg-card p-3.5 shadow-card">
          <span className="truncate text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {t('insights.sortiesShort')}
          </span>
          <span className="mt-1 whitespace-nowrap text-[1.0625rem] font-semibold leading-tight tabular-nums text-perte">
            {formatDa(metrics.sorties)}
          </span>
        </div>
        <div className="flex flex-1 flex-col rounded-2xl bg-card p-3.5 shadow-card">
          <span className="truncate text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {t('insights.marginShort')}
          </span>
          <span
            className={cn(
              'mt-1 whitespace-nowrap text-[1.0625rem] font-semibold leading-tight tabular-nums',
              metrics.marginPct >= 10 ? 'text-fayda' : 'text-capital',
            )}
          >
            {new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(metrics.marginPct)}{' '}
            %
          </span>
        </div>
      </div>

      <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-body font-semibold">{t('insights.chartTitle')}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-[0.625rem] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-fayda/35" />
              {t('insights.legendCaisse')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-fayda" />
              {t('insights.legendFayda')}
            </span>
          </div>
        </div>

        {noData ? (
          <EmptyState title={t('insights.emptyTitle')} body={t('insights.emptyBody')} />
        ) : (
          <DailyBars series={series} />
        )}
      </section>

      {!noData && (
        <>
          <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
            <SectionLabel>{t('insights.composition')}</SectionLabel>
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-capital-bright/85"
                style={{
                  width: `${Math.max(3, Math.min(100, metrics.rasElMal + Math.max(0, metrics.faydaNette) > 0 ? (metrics.rasElMal / (metrics.rasElMal + Math.max(0, metrics.faydaNette))) * 100 : 0))}%`,
                }}
              />
              <div
                className="h-full bg-fayda"
                style={{
                  width: `${Math.max(3, Math.min(100, metrics.rasElMal + Math.max(0, metrics.faydaNette) > 0 ? (Math.max(0, metrics.faydaNette) / (metrics.rasElMal + Math.max(0, metrics.faydaNette))) * 100 : 0))}%`,
                }}
              />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <p className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  {t('insights.capital')}
                </p>
                <p className="mt-0.5 text-h3 tabular-nums text-capital">
                  {formatDa(metrics.rasElMal)}
                </p>
              </div>
              <div className="text-end">
                <p className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  {t('insights.fayda')}
                </p>
                <p className="mt-0.5 text-h3 tabular-nums text-fayda">
                  {formatDa(metrics.faydaNette)}
                </p>
              </div>
            </div>
            {metrics.pendingCostCount > 0 && (
              <p className="mt-3 rounded-xl bg-capital-soft px-3 py-2 text-[0.6875rem] font-medium text-capital">
                {t('insights.pendingValue', { amount: formatDa(metrics.pendingCostValue) })}
              </p>
            )}
          </section>

          <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
            <SectionLabel>{t('insights.topModels')}</SectionLabel>
            <div className="mt-3 flex flex-col gap-3">
              {topModels.length === 0 ? (
                <p className="text-caption text-muted-foreground">{t('insights.noData')}</p>
              ) : (
                topModels.map((entry, index) => (
                  <div key={entry.key} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="w-4 text-[0.625rem] font-bold tabular-nums text-faint-foreground">
                          {index + 1}
                        </span>
                        <span className="truncate text-caption font-semibold">
                          {lang === 'ar' ? entry.labelAr : entry.labelFr}
                        </span>
                      </span>
                      <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
                        {formatDa(entry.revenueDa)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.max(4, entry.sharePct)}%` }}
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full rounded-full bg-fayda"
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
            <SectionLabel>{t('insights.topSizes')}</SectionLabel>
            <div className="mt-3 flex flex-col gap-2.5">
              {topSizes.length === 0 ? (
                <p className="text-caption text-muted-foreground">{t('insights.noData')}</p>
              ) : (
                topSizes.map((entry) => (
                  <div key={entry.key} className="flex items-center gap-3">
                    <span className="w-20 shrink-0 text-caption font-semibold tabular-nums">
                      {entry.labelFr || '—'}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.max(3, entry.sharePct)}%` }}
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full rounded-full bg-capital-bright"
                      />
                    </div>
                    <span className="w-20 shrink-0 text-end text-[0.6875rem] tabular-nums text-muted-foreground">
                      {entry.qty} · {formatDa(entry.revenueDa)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function KpiCard({
  label,
  value,
  secondary,
  delta,
  tone,
}: {
  label: string
  value: string
  secondary: string
  delta?: number | null
  tone: 'fayda' | 'capital' | 'neutral'
}) {
  return (
    <div className="flex flex-col rounded-2xl bg-card p-3.5 shadow-card">
      <span className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </span>
      <span
        className={cn(
          'mt-1.5 text-h3 tabular-nums',
          tone === 'fayda' ? 'text-fayda' : tone === 'capital' ? 'text-capital' : 'text-foreground',
        )}
      >
        {value}
      </span>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-[0.625rem] tabular-nums text-faint-foreground">{secondary}</span>
        {delta !== undefined && <DeltaPill value={delta ?? null} />}
      </div>
    </div>
  )
}

function DailyBars({ series }: { series: DayPoint[] }) {
  const { lang, t } = useI18n()
  const [selected, setSelected] = useState<number | null>(null)

  const max = Math.max(1, ...series.map((point) => Math.max(point.encaisse, point.ca, point.fayda)))
  const width = 340
  const height = 168
  const padding = { top: 10, right: 8, bottom: 24, left: 34 }
  const innerWidth = width - padding.left - padding.right
  const innerHeight = height - padding.top - padding.bottom
  const slot = innerWidth / Math.max(1, series.length)
  const barWidth = Math.max(2, Math.min(14, slot * 0.52))
  const gap = Math.max(1, Math.min(3, slot * 0.12))

  const gridLines = [0, 0.5, 1]
  const active = selected != null ? series[selected] : null
  const step = Math.max(1, Math.ceil(series.length / 6))

  return (
    <div className="mt-3">
      <div dir="ltr">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full"
          role="group"
          aria-label={t('insights.chartTitle')}
        >
          {gridLines.map((ratio) => {
            const y = padding.top + innerHeight * (1 - ratio)
            return (
              <g key={ratio}>
                <line
                  x1={padding.left}
                  x2={width - padding.right}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                  strokeWidth="1"
                  strokeDasharray={ratio === 0 ? undefined : '2 4'}
                />
                <text
                  x={padding.left - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="8"
                  fill="var(--faint-foreground)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatShortDa(Math.round(max * ratio))}
                </text>
              </g>
            )
          })}

          {series.map((point, index) => {
            const x = padding.left + index * slot + slot / 2
            const caisseH = (point.encaisse / max) * innerHeight
            const faydaH = (Math.max(0, point.fayda) / max) * innerHeight
            const isActive = selected === index
            const label = formatDayLabel(point.date, lang)
            return (
              <g
                key={point.date}
                role="button"
                tabIndex={0}
                aria-label={`${label}: ${t('insights.legendCaisse')} ${formatDa(point.encaisse)}, ${t('insights.legendFayda')} ${formatDa(point.fayda)}`}
                onClick={() => setSelected(isActive ? null : index)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setSelected(isActive ? null : index)
                  }
                }}
                className="cursor-pointer outline-none focus-visible:[&>rect]:opacity-80"
              >
                <rect
                  x={x - barWidth / 2 - gap}
                  y={padding.top + innerHeight - caisseH}
                  width={barWidth}
                  height={Math.max(1, caisseH)}
                  rx={Math.min(3, barWidth / 2)}
                  fill={isActive ? 'var(--fayda-bright)' : 'var(--fayda)'}
                  opacity={isActive ? 0.42 : 0.22}
                />
                <rect
                  x={x - barWidth / 2 + gap}
                  y={padding.top + innerHeight - faydaH}
                  width={barWidth}
                  height={Math.max(0, faydaH)}
                  rx={Math.min(3, barWidth / 2)}
                  fill={point.fayda < 0 ? 'var(--perte)' : 'var(--fayda)'}
                  opacity={isActive ? 1 : 0.92}
                />
              </g>
            )
          })}

          {series.map((point, index) => {
            if (index % step !== 0 && index !== series.length - 1) return null
            const x = padding.left + index * slot + slot / 2
            return (
              <text
                key={`label-${point.date}`}
                x={x}
                y={height - 8}
                textAnchor="middle"
                fontSize="7.5"
                fill="var(--faint-foreground)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {formatDayShort(point.date, lang)}
              </text>
            )
          })}
        </svg>
      </div>

      <div
        className={cn(
          'mt-2 flex min-h-12 items-center justify-between gap-3 rounded-xl px-3 py-2 transition-colors',
          active ? 'bg-secondary/70' : 'bg-transparent',
        )}
      >
        {active ? (
          <>
            <span className="text-caption font-semibold">{formatDayLabel(active.date, lang)}</span>
            <span className="flex items-center gap-3 text-[0.6875rem] tabular-nums">
              <span className="text-muted-foreground">
                {t('journal.encaisse')} {formatDa(active.encaisse)}
              </span>
              <span
                className={
                  active.fayda < 0 ? 'font-semibold text-perte' : 'font-semibold text-fayda'
                }
              >
                {t('insights.legendFayda')} {formatDa(active.fayda)}
              </span>
            </span>
          </>
        ) : (
          <span className="text-[0.625rem] text-faint-foreground">{t('insights.tapBar')}</span>
        )}
      </div>
    </div>
  )
}
