import { CloudOffIcon, RefreshCwIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { FilterTabs, MoneyDual, SectionLabel } from '@/components/controls'
import { toastManager } from '@/components/ui/toast'
import { formatTime, rangeFor } from '@/domain/dates'
import { buildSaleViews } from '@/domain/metrics'
import { formatDa } from '@/domain/money'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

type LinkedPeriod = 'today' | '7d' | 'month'

const PERIODS: LinkedPeriod[] = ['today', '7d', 'month']
const PERIOD_LABEL: Record<LinkedPeriod, 'common.today' | 'common.7d' | 'common.month'> = {
  today: 'common.today',
  '7d': 'common.7d',
  month: 'common.month',
}

/**
 * Read-only view of the linked shop.
 *
 * Nothing here writes: no IndexedDB, no outbox, no cloud mutation. The tickets
 * are read window by window and cached for offline display, so the owner's own
 * numbers can never be affected by this screen.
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
  const collect = useLinkedShopStore((state) => state.collect)

  const [period, setPeriod] = useState<LinkedPeriod>('today')
  const [collecting, setCollecting] = useState<{ id: string; resteDa: number } | null>(null)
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
            (view) => !view.canceled,
          )
        : [],
    [snapshot],
  )

  const totals = useMemo(
    () =>
      views.reduce(
        (sum, view) => ({
          collected: sum.collected + view.paidDa,
          remaining: sum.remaining + view.resteDa,
        }),
        { collected: 0, remaining: 0 },
      ),
    [views],
  )

  const tickets = useMemo(
    () =>
      [...views].sort(
        (a, b) =>
          b.sale.createdAt.localeCompare(a.sale.createdAt) || b.sale.id.localeCompare(a.sale.id),
      ),
    [views],
  )

  const pending = loading && snapshot === null
  const failed = error && snapshot === null
  const showContent = !failed && (snapshot !== null || pending)

  const confirmCollect = async () => {
    if (!collecting) return
    const target = collecting
    setCollecting(null)
    const collected = await collect(target.id, target.resteDa, { from, to })
    toastManager.add({
      title: collected ? t('linked.collectedOk') : t('toast.error'),
      type: collected ? 'success' : 'error',
    })
  }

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

      {showContent && (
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

          {snapshot?.truncated && (
            <p className="rounded-xl bg-capital-soft px-3 py-2 text-caption font-medium text-capital">
              {t('linked.truncated')}
            </p>
          )}

          <section className="flex flex-col gap-2.5" aria-label={t('linked.title')}>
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

            {!pending && tickets.length === 0 && (
              <p className="rounded-2xl bg-card p-5 text-center text-caption text-muted-foreground">
                {t('linked.empty')}
              </p>
            )}

            <ul className="flex flex-col gap-2.5" role="list">
              {tickets.map((view) => {
                const line = view.lines[0]
                const models = [...new Set(view.lines.map((item) => item.nameFr))]
                const title =
                  lang === 'ar'
                    ? [...new Set(view.lines.map((item) => item.nameAr))].join(' · ')
                    : models.join(' · ')
                const sizes = [...new Set(view.lines.map((item) => item.sizeLabel))]
                  .filter(Boolean)
                  .join(' · ')

                return (
                  <li key={view.sale.id} className="rounded-2xl bg-card p-3.5 shadow-card">
                    <div className="flex items-start justify-between gap-3">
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
                      <MoneyDual amountDa={view.totalDa} align="end" />
                    </div>

                    {view.resteDa > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-capital-soft px-2.5 py-1 text-[0.625rem] font-semibold tabular-nums text-capital">
                          {t('linked.remaining')} {formatDa(view.resteDa)}
                        </span>
                        {/* Never collect from a stale window: the employee may
                            already have taken the cash while we were offline. */}
                        {!stale && (
                          <button
                            type="button"
                            onClick={() =>
                              setCollecting({ id: view.sale.id, resteDa: view.resteDa })
                            }
                            className="min-h-10 rounded-full bg-fayda-soft px-3 text-[0.625rem] font-semibold text-fayda"
                          >
                            {t('linked.collect')}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>

            {collecting && (
              <div
                role="dialog"
                aria-label={t('linked.collect')}
                className="rounded-2xl bg-card p-4 shadow-card"
              >
                <p className="text-body font-semibold">{t('linked.collect')}</p>
                <p className="mt-1 text-caption text-muted-foreground">
                  {t('linked.remaining')} · {formatDa(collecting.resteDa)}
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCollecting(null)}
                    className="min-h-11 flex-1 rounded-xl bg-secondary text-caption font-semibold"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmCollect()}
                    className="min-h-11 flex-1 rounded-xl bg-primary text-caption font-semibold text-primary-foreground"
                  >
                    {t('common.confirm')}
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
