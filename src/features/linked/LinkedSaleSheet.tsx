import { XIcon } from 'lucide-react'

import { ProductEmblem } from '@/components/brand'
import {
  Drawer,
  DrawerClose,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import { SectionLabel } from '@/components/controls'
import { formatTime } from '@/domain/dates'
import { formatDa } from '@/domain/money'
import { lineVariantLabel } from '@/domain/options'
import type { SaleView } from '@/domain/types'
import { useI18n } from '@/i18n'

/**
 * Read-only fiche of one linked-shop ticket.
 *
 * Deliberately independent from `SaleDetailSheet`, which reads the owner's own
 * IndexedDB: this sale lives in the other shop and only exists in the fetched
 * window. No action is offered — the owner looks, the salesman corrects.
 */
export function LinkedSaleSheet({
  open,
  view,
  onClose,
  lang,
}: {
  open: boolean
  view: SaleView | null
  onClose: () => void
  lang: 'fr' | 'ar'
}) {
  const { t } = useI18n()

  if (!view) {
    return (
      <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
        <DrawerPopup showBar>
          <DrawerHeader>
            <DrawerTitle>{t('journal.detail')}</DrawerTitle>
          </DrawerHeader>
        </DrawerPopup>
      </Drawer>
    )
  }

  const firstLine = view.lines[0]
  const title = firstLine
    ? lang === 'ar'
      ? firstLine.nameAr
      : firstLine.nameFr
    : t('journal.sale')

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary">
                <ProductEmblem emblem={firstLine?.emblem ?? 'custom'} className="size-8" />
              </span>
              <div className="min-w-0">
                <DrawerTitle className="truncate text-h3">{title}</DrawerTitle>
                <p className="text-caption text-muted-foreground">
                  {formatTime(view.sale.createdAt, lang)}
                  {view.sale.clientName ? ` · ${view.sale.clientName}` : ''}
                </p>
              </div>
            </div>
            <DrawerClose
              className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>

        <DrawerPanel className="flex flex-col gap-4 px-5 pb-6 pt-0">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-secondary px-2.5 py-1 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
              {t('linked.readOnly')}
            </span>
            {view.sale.orderState && (
              <span className="rounded-full bg-secondary px-2.5 py-1 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                {t(view.sale.orderState === 'delivered' ? 'journal.delivered' : 'journal.order')}
              </span>
            )}
            {view.canceled ? (
              // A canceled ticket is shown as a trace: its state replaces the
              // paid/reste chips, which no longer describe anything real.
              <>
                <span className="rounded-full bg-secondary px-2.5 py-1 text-[0.625rem] font-bold uppercase tracking-[0.04em] text-muted-foreground">
                  {t(view.cancelKind === 'mistake' ? 'journal.deletedMistake' : 'journal.canceled')}
                </span>
                <span className="rounded-full bg-secondary px-2.5 py-1 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-faint-foreground">
                  {t('linked.excludedTotals')}
                </span>
              </>
            ) : view.resteDa === 0 ? (
              <span className="rounded-full bg-fayda-soft px-2.5 py-1 text-[0.625rem] font-bold uppercase tracking-[0.04em] text-fayda">
                {t('journal.paid')}
              </span>
            ) : (
              <span className="rounded-full bg-capital-soft px-2.5 py-1 text-[0.625rem] font-bold uppercase tracking-[0.04em] text-capital">
                {t('journal.reste')} {formatDa(view.resteDa)}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <SectionLabel>{t('journal.lines')}</SectionLabel>
            {view.lines.map((line) => (
              <div
                key={line.id}
                className="flex items-start gap-3 rounded-xl bg-secondary/60 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-caption font-semibold">
                    {lang === 'ar' ? line.nameAr : line.nameFr}
                  </p>
                  {/* Same template as the owner's detail: the full variant label
                      gets its own line, never truncated (old tickets fall back
                      to the size alone). A free sale has no size: no empty line. */}
                  {lineVariantLabel(line, lang) ? (
                    <p className="break-words text-[0.625rem] leading-snug text-muted-foreground">
                      {lineVariantLabel(line, lang)}
                    </p>
                  ) : null}
                  <p className="text-[0.625rem] tabular-nums text-muted-foreground">
                    {line.qty} × {formatDa(line.unitPriceDa)}
                    {line.discountDa > 0 ? ` · −${formatDa(line.discountDa)}` : ''}
                  </p>
                </div>
                <span className="text-caption font-semibold tabular-nums">
                  {formatDa(line.unitPriceDa * line.qty - line.discountDa)}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-1 rounded-2xl bg-card p-4 shadow-card">
            <Row label={t('common.total')} value={formatDa(view.totalDa)} strong />
            <Row label={t('common.paid')} value={formatDa(view.paidDa)} />
            {!view.canceled && (
              <Row
                label={t('journal.reste')}
                value={formatDa(view.resteDa)}
                tone={view.resteDa > 0 ? 'warning' : 'default'}
              />
            )}
          </div>

          {view.payments.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <SectionLabel>{t('journal.payments')}</SectionLabel>
              {view.payments.map((payment) => (
                <div
                  key={payment.id}
                  className="flex items-center justify-between rounded-xl bg-secondary/60 px-3 py-2 text-caption"
                >
                  <span className="text-muted-foreground">
                    {formatTime(payment.paidAt, lang)} ·{' '}
                    {t(
                      payment.kind === 'avance'
                        ? 'journal.avance'
                        : payment.kind === 'reste'
                          ? 'journal.reste'
                          : 'journal.paid',
                    )}
                  </span>
                  <span className="font-semibold tabular-nums">{formatDa(payment.amountDa)}</span>
                </div>
              ))}
            </div>
          )}

          <p className="text-center text-[0.625rem] text-faint-foreground">
            {t('linked.readOnlyHint')}
          </p>
        </DrawerPanel>
      </DrawerPopup>
    </Drawer>
  )
}

function Row({
  label,
  value,
  tone = 'default',
  strong = false,
}: {
  label: string
  value: string
  tone?: 'default' | 'warning'
  strong?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-caption text-muted-foreground">{label}</span>
      <span
        className={
          strong
            ? 'text-h3 font-semibold tabular-nums'
            : tone === 'warning'
              ? 'text-caption font-semibold tabular-nums text-capital'
              : 'text-caption font-semibold tabular-nums'
        }
      >
        {value}
      </span>
    </div>
  )
}
