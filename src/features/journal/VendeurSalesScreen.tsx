import { ListFilterIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { ProductEmblem } from '@/components/brand'
import { FilterTabs, SectionLabel } from '@/components/controls'
import {
  Drawer,
  DrawerClose,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import { formatDateShort, formatTime, isInRange, rangeFor } from '@/domain/dates'
import { formatDa } from '@/domain/money'
import { lineVariantLabel } from '@/domain/options'
import type { SaleView } from '@/domain/types'
import { useI18n, type I18nKey } from '@/i18n'
import { cn } from '@/lib/utils'
import { useSaleViews } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { SaleDetailSheet } from './JournalSheets'

/** Two tabs only: the counter needs today, then the rolling week. */
type BaseFilter = 'today' | '7d'
/** The wider views live behind the options button, not on the tab bar. */
type ExtraFilter = 'month' | 'receivable' | 'all'
type SalesFilter = BaseFilter | ExtraFilter

const BASE_FILTERS: BaseFilter[] = ['today', '7d']
const EXTRA_FILTERS: ExtraFilter[] = ['month', 'receivable', 'all']

const FILTER_LABEL: Record<SalesFilter, I18nKey> = {
  today: 'common.today',
  '7d': 'common.7d',
  month: 'common.month',
  receivable: 'journal.filterReceivable',
  all: 'common.all',
}

/**
 * The linked shop's salesman sees his own tickets — never a total.
 *
 * There is deliberately no daily sum, no “encaissé”, no Fayda and no purchase
 * price: a ticket shows the price the customer paid and the reste still owed,
 * which is exactly what is needed to do the job at the counter. The owner
 * keeps the totals on his side.
 *
 * The tab bar keeps only Aujourd'hui and 7 jours. Ce mois, À encaisser and
 * Tout stay reachable from the options sheet — an order placed weeks ago must
 * still be collectable — but they never clutter the daily view.
 *
 * The period window is recomputed on every render and on foreground return:
 * a ticket sold before midnight must not stay in “Aujourd'hui” the next
 * morning, or the employee would think the sale is lost and key it twice.
 */
export function VendeurSalesScreen() {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const views = useSaleViews()
  const [baseFilter, setBaseFilter] = useState<BaseFilter>('today')
  const [extraFilter, setExtraFilter] = useState<ExtraFilter | null>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null)
  /** Only there to force a fresh render (and a fresh window) on foreground. */
  const [, refreshOnForeground] = useState(0)

  useEffect(() => {
    const onVisibilityChange = () => {
      // Coming back from the background is exactly when the phone may have
      // crossed midnight: re-render so `rangeFor` sees the new day.
      if (document.visibilityState === 'visible') refreshOnForeground((tick) => tick + 1)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  // Deliberately not memoised: the clock is not a dependency React can track.
  // Calling `rangeFor` per render is what makes the window roll over.
  const todayRange = rangeFor('today', settings.dayStartHour)
  const weekRange = rangeFor('7d', settings.dayStartHour)
  const monthRange = rangeFor('month', settings.dayStartHour)
  const inRange = (view: SaleView, range: { from: string; to: string }) =>
    isInRange(view.sale.businessDate, range.from, range.to)

  const sorted = [...views].sort((a, b) => b.sale.createdAt.localeCompare(a.sale.createdAt))
  // What is still owed, whatever the date: an order placed last month and
  // delivered later must stay reachable to collect its reste and mark it
  // delivered. A canceled sale never asks for money.
  const receivable = sorted.filter((view) => !view.canceled && view.resteDa > 0)

  const byFilter: Record<SalesFilter, SaleView[]> = {
    today: sorted.filter((view) => inRange(view, todayRange)),
    '7d': sorted.filter((view) => inRange(view, weekRange)),
    month: sorted.filter((view) => inRange(view, monthRange)),
    receivable,
    all: sorted,
  }

  /** An active extra view joins the tab bar so it stays visible and closable. */
  const activeFilter: SalesFilter = extraFilter ?? baseFilter
  const tabs: SalesFilter[] = extraFilter ? [...BASE_FILTERS, extraFilter] : BASE_FILTERS
  const tickets = byFilter[activeFilter]

  const changeTab = (next: SalesFilter) => {
    if (next === 'month' || next === 'receivable' || next === 'all') {
      setExtraFilter(next)
      return
    }
    setBaseFilter(next)
    setExtraFilter(null)
  }

  const chooseExtra = (next: ExtraFilter) => {
    setExtraFilter(next)
    setOptionsOpen(false)
  }

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-4">
      <header className="flex items-start justify-between gap-3 px-1">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-h1">{t('vendeur.salesTitle')}</h1>
          <p className="text-caption text-muted-foreground">{t('vendeur.salesHint')}</p>
        </div>
        <button
          type="button"
          onClick={() => setOptionsOpen(true)}
          aria-label={t('vendeur.viewsOptions')}
          aria-haspopup="dialog"
          className={cn(
            'grid size-11 shrink-0 place-items-center rounded-full transition-transform active:scale-95',
            extraFilter ? 'bg-fayda-soft text-fayda' : 'bg-secondary text-foreground',
          )}
        >
          <ListFilterIcon className="size-4.5" strokeWidth={1.9} aria-hidden="true" />
        </button>
      </header>

      <FilterTabs
        layoutId="vendeur-sales-period"
        options={tabs.map((value) => ({
          value,
          label: t(FILTER_LABEL[value]),
          count: byFilter[value].length,
        }))}
        value={activeFilter}
        onChange={changeTab}
      />

      <section className="flex flex-col gap-2.5">
        <SectionLabel>{t('journal.sales')}</SectionLabel>

        {tickets.length === 0 && (
          <p className="rounded-2xl bg-card p-5 text-center text-caption text-muted-foreground">
            {t(activeFilter === 'receivable' ? 'journal.noAvances' : 'vendeur.salesEmpty')}
          </p>
        )}

        <ul className="flex flex-col gap-2.5" role="list">
          {tickets.map((view) => (
            <li key={view.sale.id}>
              <SaleTile
                view={view}
                lang={lang}
                showDate={activeFilter !== 'today'}
                onOpen={() => setSelectedSaleId(view.sale.id)}
              />
            </li>
          ))}
        </ul>
      </section>

      <Drawer open={optionsOpen} onOpenChange={setOptionsOpen}>
        <DrawerPopup showBar>
          <DrawerHeader className="px-5 pb-2 pt-1">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <DrawerTitle className="text-h3">{t('vendeur.viewsTitle')}</DrawerTitle>
                <p className="text-caption text-muted-foreground">{t('vendeur.viewsHint')}</p>
              </div>
              <DrawerClose
                aria-label={t('common.close')}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"
              >
                <XIcon className="size-4.5" aria-hidden="true" />
              </DrawerClose>
            </div>
          </DrawerHeader>
          <DrawerPanel className="flex flex-col gap-2 px-5 pb-6 pt-0">
            {EXTRA_FILTERS.map((value) => {
              const selected = extraFilter === value
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => chooseExtra(value)}
                  aria-pressed={selected}
                  className={cn(
                    'flex min-h-12 items-center justify-between rounded-xl px-4 text-caption font-semibold transition-colors',
                    selected ? 'bg-foreground text-background' : 'bg-secondary text-foreground',
                  )}
                >
                  <span>{t(FILTER_LABEL[value])}</span>
                  <span
                    className={cn(
                      'tabular-nums',
                      selected ? 'text-background/70' : 'text-muted-foreground',
                    )}
                  >
                    {byFilter[value].length}
                  </span>
                </button>
              )
            })}
          </DrawerPanel>
        </DrawerPopup>
      </Drawer>

      <SaleDetailSheet
        open={selectedSaleId !== null}
        saleId={selectedSaleId}
        onClose={() => setSelectedSaleId(null)}
        mode="vendeur"
      />
    </div>
  )
}

function SaleTile({
  view,
  lang,
  showDate,
  onOpen,
}: {
  view: SaleView
  lang: 'fr' | 'ar'
  /** A list that spans days must say which day each ticket belongs to. */
  showDate: boolean
  onOpen: () => void
}) {
  const { t } = useI18n()
  const names = [...new Set(view.lines.map((line) => (lang === 'ar' ? line.nameAr : line.nameFr)))]
  // Full variant labels, distinct: `160×190 · Beige Sable`. No quantity is ever
  // shown here — the employee reads what he sold, never a stock count.
  const variants = [...new Set(view.lines.map((line) => lineVariantLabel(line, lang)))].filter(
    Boolean,
  )
  const when = showDate
    ? `${formatDateShort(view.sale.businessDate, lang)} · ${formatTime(view.sale.createdAt, lang)}`
    : formatTime(view.sale.createdAt, lang)

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full flex-col gap-2 rounded-2xl bg-card p-3.5 text-start shadow-card transition-transform active:scale-[0.99]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
            <ProductEmblem emblem={view.lines[0]?.emblem ?? 'custom'} className="size-8" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-body font-semibold">{names.join(' · ')}</p>
            <p className="truncate text-caption text-muted-foreground">
              {[variants.join(' · '), view.sale.clientName].filter(Boolean).join(' · ')}
            </p>
            <p className="mt-0.5 text-[0.625rem] tabular-nums text-faint-foreground">{when}</p>
          </div>
        </div>
        <span className="shrink-0 text-caption font-semibold tabular-nums">
          {formatDa(view.totalDa)}
        </span>
      </div>

      {(view.canceled || view.sale.orderState || view.resteDa > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {view.canceled && (
            <StatusChip
              label={t(
                view.cancelKind === 'mistake' ? 'journal.deletedMistake' : 'journal.canceled',
              )}
              tone="danger"
            />
          )}
          {!view.canceled && view.sale.orderState && (
            <StatusChip
              label={t(
                view.sale.orderState === 'delivered' ? 'journal.delivered' : 'journal.order',
              )}
              tone="neutral"
            />
          )}
          {!view.canceled && view.resteDa > 0 && (
            <StatusChip label={t('journal.reste')} tone="warning" />
          )}
          {!view.canceled && view.resteDa === 0 && (
            <StatusChip label={t('journal.paid')} tone="success" />
          )}
        </div>
      )}
    </button>
  )
}

function StatusChip({
  label,
  tone,
}: {
  label: string
  tone: 'neutral' | 'danger' | 'warning' | 'success'
}) {
  return (
    <span
      className={
        tone === 'danger'
          ? 'rounded-full bg-perte-soft px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.04em] text-perte'
          : tone === 'warning'
            ? 'rounded-full bg-capital-soft px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.04em] text-capital'
            : tone === 'success'
              ? 'rounded-full bg-fayda-soft px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.04em] text-fayda'
              : 'rounded-full bg-secondary px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground'
      }
    >
      {label}
    </span>
  )
}
