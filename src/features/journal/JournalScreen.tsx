import { motion } from 'motion/react'
import { ArrowDownLeftIcon, ArrowUpRightIcon, CopyIcon, LockIcon } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'

import { FilterTabs, SectionLabel } from '@/components/controls'
import { ProductEmblem } from '@/components/brand'
import { toastManager } from '@/components/ui/toast'
import { formatDateShort, formatLongDay, formatTime, todayKey } from '@/domain/dates'
import { expectedDrawer, mistakeVoidedSaleIds } from '@/domain/metrics'
import { formatDa, formatM } from '@/domain/money'
import { lineVariantLabel } from '@/domain/options'
import type { MovementCategory, SaleView } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useSaleViews } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { ClosingSheet, SaleDetailSheet, SortieSheet } from './JournalSheets'

type JournalFilter = 'today' | 'receivable' | 'out' | 'all'

const CATEGORY_KEYS: Record<MovementCategory, Parameters<ReturnType<typeof useI18n>['t']>[0]> = {
  masrouf: 'journal.masrouf',
  livraison: 'journal.livraison',
  fournisseur: 'journal.fournisseur',
  retrait: 'journal.retrait',
  atelier: 'journal.atelier',
  autre: 'journal.autre',
  remboursement: 'journal.remboursement',
}

export function JournalScreen() {
  const { t, lang } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const closings = useAppStore((state) => state.closings)
  const views = useSaleViews()

  const [filter, setFilter] = useState<JournalFilter>('today')
  const [selectedSale, setSelectedSale] = useState<string | null>(null)
  const [sheet, setSheet] = useState<'sortie' | 'closing' | null>(null)

  const today = todayKey(settings.dayStartHour)
  // A sale deleted as a data-entry mistake was never cash: its payments must
  // not appear in the drawer nor in the copied closing.
  const notCash = useMemo(() => mistakeVoidedSaleIds(views), [views])
  const todayPayments = payments.filter(
    (payment) => payment.businessDate === today && !notCash.has(payment.saleId),
  )
  const todayMovements = movements.filter((movement) => movement.businessDate === today)
  const encaisse = todayPayments.reduce((sum, payment) => sum + payment.amountDa, 0)
  const sorties = todayMovements
    .filter((movement) => movement.category !== 'remboursement')
    .reduce((sum, movement) => sum + movement.amountDa, 0)
  const refunds = todayMovements
    .filter((movement) => movement.category === 'remboursement')
    .reduce((sum, movement) => sum + movement.amountDa, 0)
  const expected = expectedDrawer(views, payments, movements, settings, today)
  const closing = closings
    .filter((item) => item.businessDate === today)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]

  const receivable = useMemo(
    () =>
      views
        .filter((view) => !view.canceled && view.resteDa > 0)
        .sort((a, b) => a.sale.createdAt.localeCompare(b.sale.createdAt)),
    [views],
  )

  const visibleSales = useMemo(() => {
    const sorted = [...views].sort((a, b) => b.sale.createdAt.localeCompare(a.sale.createdAt))
    if (filter === 'today') return sorted.filter((view) => view.sale.businessDate === today)
    if (filter === 'all') return sorted
    return sorted
  }, [views, filter, today])

  const sortedMovements = useMemo(
    () => [...movements].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [movements],
  )

  // The closing text is the day's cash, not what the screen currently shows:
  // the count never follows the filter and never counts a deleted mistake.
  const soldToday = views.filter(
    (view) => !view.canceled && view.sale.businessDate === today,
  ).length

  const copyClosing = async () => {
    const lines = [
      `${settings.shopName} — ${formatLongDay(today, lang)}`,
      `${t('journal.encaisse')}: ${formatDa(encaisse)}`,
      `${t('journal.sorties')}: ${formatDa(sorties)}`,
      `${t('journal.caisseAttendue')}: ${formatDa(expected)}`,
      `${t('journal.sales')} : ${soldToday}`,
    ]
    if (refunds > 0) lines.push(`${t('journal.remboursement')}: ${formatDa(refunds)}`)
    if (closing) {
      lines.push(
        `${t('journal.counted')}: ${formatDa(closing.countedDa)}`,
        `${t('journal.ecart')}: ${formatDa(closing.ecartDa)}`,
      )
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      toastManager.add({ title: t('journal.closingCopied'), type: 'success' })
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
    }
  }

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-4">
      <div className="flex items-end justify-between gap-3 px-1">
        <h1 className="text-h1">{t('journal.title')}</h1>
        <span className="pb-1 text-caption font-medium text-muted-foreground">
          {formatLongDay(today, lang)}
        </span>
      </div>

      <section className="rounded-[1.5rem] bg-card p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <SectionLabel>{t('journal.caisseAttendue')}</SectionLabel>
          <button
            type="button"
            onClick={() => void copyClosing()}
            className="flex min-h-9 items-center gap-1.5 rounded-full bg-secondary px-3 text-[0.6875rem] font-semibold text-muted-foreground"
          >
            <CopyIcon className="size-3.5" aria-hidden="true" />
            {t('journal.copyClosing')}
          </button>
        </div>

        <p className="mt-2 text-[2.125rem] font-bold leading-none tracking-[-0.04em] tabular-nums">
          {formatDa(expected)}
        </p>
        <p className="mt-1 text-caption tabular-nums text-muted-foreground">{formatM(expected)}</p>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-fayda-soft/70 px-3 py-2.5">
            <p className="flex items-center gap-1 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-fayda">
              <ArrowDownLeftIcon className="size-3" aria-hidden="true" />
              {t('journal.encaisse')}
            </p>
            <p className="mt-0.5 text-h3 tabular-nums text-fayda">{formatDa(encaisse)}</p>
          </div>
          <div className="rounded-xl bg-perte-soft/70 px-3 py-2.5">
            <p className="flex items-center gap-1 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-perte">
              <ArrowUpRightIcon className="size-3" aria-hidden="true" />
              {t('journal.sorties')}
            </p>
            <p className="mt-0.5 text-h3 tabular-nums text-perte">{formatDa(sorties)}</p>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          {refunds > 0 && (
            <span className="rounded-full bg-perte-soft px-3 py-1.5 text-[0.6875rem] font-semibold tabular-nums text-perte">
              {t('journal.remboursement')} {formatDa(refunds)}
            </span>
          )}
          {closing ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-fayda-soft px-3 py-1.5 text-[0.6875rem] font-semibold text-fayda">
              <LockIcon className="size-3.5" aria-hidden="true" />
              {t('journal.closedAt', { time: formatTime(closing.createdAt, lang) })}
              {closing.ecartDa !== 0 && (
                <span className="text-perte">
                  · {t('journal.ecart')} {formatDa(closing.ecartDa)}
                </span>
              )}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setSheet('closing')}
              className="min-h-11 flex-1 rounded-xl bg-foreground text-caption font-semibold text-background"
            >
              {t('journal.closeDay')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSheet('sortie')}
            className="min-h-11 flex-1 rounded-xl bg-secondary text-caption font-semibold text-foreground"
          >
            − {t('journal.sortie')}
          </button>
        </div>
      </section>

      <FilterTabs
        layoutId="journal-filter"
        options={[
          { value: 'today', label: t('journal.filterToday') },
          {
            value: 'receivable',
            label: t('journal.filterReceivable'),
            count: receivable.length,
          },
          { value: 'out', label: t('journal.filterOut') },
          { value: 'all', label: t('journal.filterAll') },
        ]}
        value={filter}
        onChange={(next) => setFilter(next as JournalFilter)}
      />

      {filter === 'receivable' ? (
        <div className="flex flex-col gap-2.5">
          {receivable.length === 0 ? (
            <p className="py-10 text-center text-caption text-muted-foreground">
              {t('journal.noAvances')}
            </p>
          ) : (
            receivable.map((view) => (
              <ReceivableCard
                key={view.sale.id}
                view={view}
                onOpen={() => setSelectedSale(view.sale.id)}
              />
            ))
          )}
        </div>
      ) : filter === 'out' ? (
        <div className="flex flex-col gap-2">
          {sortedMovements.length === 0 ? (
            <p className="py-10 text-center text-caption text-muted-foreground">
              {t('journal.noOut')}
            </p>
          ) : (
            sortedMovements.map((movement) => (
              <div
                key={movement.id}
                className="flex items-center gap-3 rounded-2xl bg-card px-3.5 py-3 shadow-card"
              >
                <span className="grid size-9 place-items-center rounded-xl bg-perte-soft/80 text-perte">
                  <ArrowUpRightIcon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-caption font-semibold">
                    {t(CATEGORY_KEYS[movement.category])}
                  </p>
                  <p className="text-[0.625rem] text-muted-foreground">
                    {movement.businessDate === today
                      ? formatTime(movement.createdAt, lang)
                      : formatDateShort(movement.businessDate, lang)}
                    {movement.note ? ` · ${movement.note}` : ''}
                  </p>
                </div>
                <span className="text-caption font-semibold tabular-nums text-perte">
                  −{formatDa(movement.amountDa)}
                </span>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {visibleSales.length === 0 ? (
            <p className="py-10 text-center text-caption text-muted-foreground">
              {t('journal.noSales')}
            </p>
          ) : (
            visibleSales.map((view, index) => (
              <SaleCard
                key={view.sale.id}
                view={view}
                index={index}
                onOpen={() => setSelectedSale(view.sale.id)}
              />
            ))
          )}
        </div>
      )}

      <SortieSheet open={sheet === 'sortie'} onClose={() => setSheet(null)} />
      <ClosingSheet
        open={sheet === 'closing'}
        expectedDa={expected}
        businessDate={today}
        onClose={() => setSheet(null)}
      />
      <SaleDetailSheet
        open={selectedSale !== null}
        saleId={selectedSale}
        onClose={() => setSelectedSale(null)}
      />
    </div>
  )
}

function SaleCard({ view, index, onOpen }: { view: SaleView; index: number; onOpen: () => void }) {
  const { t, lang } = useI18n()
  const firstLine = view.lines[0]
  const title = firstLine
    ? lang === 'ar'
      ? firstLine.nameAr
      : firstLine.nameFr
    : t('journal.sale')
  const more = view.lines.length > 1 ? ` +${view.lines.length - 1}` : ''
  const status = getSaleStatus(view, t)
  // One label everywhere: `160×190 · Beige Sable`, or the size alone for a
  // ticket written before colours existed (no invented shade).
  const variantLabel = firstLine ? lineVariantLabel(firstLine, lang) : ''
  const color =
    status.tone === 'paid'
      ? 'bg-fayda-soft text-fayda'
      : status.tone === 'pending'
        ? 'bg-capital-soft text-capital'
        : 'bg-secondary text-muted-foreground'

  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: Math.min(index * 0.025, 0.15) }}
      whileTap={{ scale: 0.99 }}
      onClick={onOpen}
      className={cn(
        'flex w-full flex-col gap-2 rounded-2xl bg-card p-3.5 text-start shadow-card',
        view.canceled && 'opacity-55',
      )}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
          <ProductEmblem emblem={firstLine?.emblem ?? 'custom'} className="size-8" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-semibold">
            {title}
            {more && <span className="text-caption font-medium text-muted-foreground">{more}</span>}
          </p>
          <p className="mt-0.5 truncate text-[0.6875rem] text-muted-foreground">
            {formatTime(view.sale.createdAt, lang)}
            {variantLabel ? ` · ${variantLabel}` : ''}
            {view.sale.clientName ? ` · ${view.sale.clientName}` : ''}
          </p>
        </div>
        <div className="flex flex-col items-end gap-0.5">
          <span className="text-body font-semibold tabular-nums">{formatDa(view.totalDa)}</span>
          <span className="text-[0.5625rem] font-medium tabular-nums text-faint-foreground">
            {formatM(view.totalDa)}
          </span>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.04em]',
              color,
            )}
          >
            {status.label}
          </span>
        </div>
      </div>
      {view.resteDa > 0 && !view.canceled && (
        <div className="flex items-center justify-between rounded-xl bg-capital-soft/60 px-3 py-2">
          <span className="text-[0.625rem] font-semibold text-capital">{t('journal.reste')}</span>
          <span className="text-caption font-semibold tabular-nums text-capital">
            {formatDa(view.resteDa)}
          </span>
        </div>
      )}
    </motion.button>
  )
}

function ReceivableCard({ view, onOpen }: { view: SaleView; onOpen: () => void }) {
  const { t, lang } = useI18n()
  const firstLine = view.lines[0]
  const collect = useAppStore((state) => state.addPayment)
  const variantLabel = firstLine ? lineVariantLabel(firstLine, lang) : ''
  const [collecting, setCollecting] = useState(false)
  const [value, setValue] = useState(view.resteDa)
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap
  // from recording the same payment twice.
  const pending = useRef(false)

  const submitCollect = async () => {
    const amount = Math.min(value, view.resteDa)
    if (pending.current || amount <= 0) return
    pending.current = true
    setBusy(true)
    try {
      await collect(view.sale.id, amount, 'reste')
      toastManager.add({ title: t('toast.paymentSaved'), type: 'success' })
      setCollecting(false)
    } catch {
      // The panel stays open and its button usable: the operator can retry.
      toastManager.add({ title: t('toast.error'), type: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <div className="rounded-2xl bg-capital-soft/60 p-3.5 shadow-card">
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 text-start">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-card">
          <ProductEmblem emblem={firstLine?.emblem ?? 'custom'} className="size-8" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold">
            {firstLine ? (lang === 'ar' ? firstLine.nameAr : firstLine.nameFr) : t('journal.sale')}
          </span>
          <span className="mt-0.5 block text-[0.6875rem] text-capital">
            {variantLabel ? `${variantLabel} · ` : ''}
            {view.sale.clientName ?? '—'}
            {view.sale.clientPhone ? ` · ${view.sale.clientPhone}` : ''}
          </span>
          <span className="mt-1.5 flex items-center gap-2 text-[0.6875rem] font-medium">
            <span className="text-capital">
              {t('journal.avance')} {formatDa(view.paidDa)}
            </span>
            <span className="text-capital">·</span>
            <span className="font-semibold text-capital">
              {t('journal.reste')} {formatDa(view.resteDa)}
            </span>
          </span>
        </span>
      </button>

      {collecting ? (
        <div className="mt-3 flex flex-col gap-2 rounded-xl bg-card p-3">
          <input
            value={value}
            onChange={(event) => setValue(Number.parseInt(event.target.value || '0', 10) || 0)}
            inputMode="numeric"
            className="h-11 rounded-lg bg-secondary px-3 text-body font-semibold tabular-nums outline-none"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCollecting(false)}
              disabled={busy}
              className="h-11 flex-1 rounded-lg bg-secondary text-caption font-semibold disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={busy || value <= 0}
              onClick={() => void submitCollect()}
              className="h-11 flex-1 rounded-lg bg-primary text-caption font-semibold text-primary-foreground disabled:opacity-50"
            >
              {t('journal.collect')}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setValue(view.resteDa)
            setCollecting(true)
          }}
          className="mt-2 h-11 w-full rounded-xl bg-capital text-caption font-semibold text-white"
        >
          {t('journal.collect')} {formatDa(view.resteDa)}
        </button>
      )}
    </div>
  )
}

function getSaleStatus(
  view: SaleView,
  t: ReturnType<typeof useI18n>['t'],
): { label: string; tone: 'paid' | 'pending' | 'neutral' } {
  if (view.canceled) {
    return {
      label: t(view.cancelKind === 'mistake' ? 'journal.deletedMistake' : 'journal.canceled'),
      tone: 'neutral',
    }
  }
  if (view.costPending) return { label: t('sheet.costPending'), tone: 'pending' }
  if (view.sale.orderState === 'ordered' || view.sale.orderState === 'workshop') {
    return { label: t('journal.order'), tone: 'pending' }
  }
  if (view.resteDa > 0) return { label: t('journal.reste'), tone: 'pending' }
  return { label: t('journal.paid'), tone: 'paid' }
}
