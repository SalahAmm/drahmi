import { Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { ProductEmblem } from '@/components/brand'
import { SectionLabel } from '@/components/controls'
import {
  Drawer,
  DrawerClose,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from '@/components/ui/drawer'
import { toastManager } from '@/components/ui/toast'
import { formatDayLabel, formatTime } from '@/domain/dates'
import { lineNet, voidSaleBlock } from '@/domain/metrics'
import { formatDa, sizeText } from '@/domain/money'
import type { SaleView } from '@/domain/types'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/state/store'

/**
 * Confirms the deletion of one mistaken sale. The deletion is a traceable
 * correction, never a hard delete: the sale leaves the totals and the drawer,
 * stays in the Journal as "Supprimée", and can be restored from there (or from
 * the toast that follows this sheet).
 */
export function DeleteSaleSheet({
  open,
  view,
  onClose,
}: {
  open: boolean
  view: SaleView | null
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const voidMistakenSale = useAppStore((state) => state.voidMistakenSale)
  const restoreVoidedSale = useAppStore((state) => state.restoreVoidedSale)
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap.
  const pending = useRef(false)

  // Keep the last snapshot so the sheet keeps its content during the closing
  // animation, even though the parent clears `view` immediately.
  const [lastView, setLastView] = useState<SaleView | null>(view)
  useEffect(() => {
    if (view) setLastView(view)
  }, [view])
  useEffect(() => {
    pending.current = false
    setBusy(false)
  }, [view?.sale.id])

  const shown = view ?? lastView
  const blocked = shown ? voidSaleBlock(shown) : 'canceled'

  const confirm = async () => {
    if (!shown || pending.current || blocked !== null) return
    pending.current = true
    const saleId = shown.sale.id
    setBusy(true)
    try {
      await voidMistakenSale(saleId)
      toastManager.add({
        title: t('insights.deleted'),
        type: 'info',
        timeout: 6000,
        actionProps: {
          children: t('insights.undoDelete'),
          onClick: () => {
            void restoreVoidedSale(saleId)
              .then(() => {
                toastManager.add({ title: t('insights.deletedUndone'), type: 'success' })
              })
              .catch(() => {
                // The sale may have been refunded meanwhile: nothing to restore.
                toastManager.add({ title: t('toast.error'), type: 'error' })
              })
          },
        },
      })
      onClose()
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && onClose()}>
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-0.5">
              <DrawerTitle className="text-h3">{t('insights.deleteSheetTitle')}</DrawerTitle>
              {shown && (
                <p className="truncate text-caption text-muted-foreground">
                  {formatDayLabel(shown.sale.businessDate, lang)} ·{' '}
                  {formatTime(shown.sale.createdAt, lang)}
                  {shown.sale.clientName ? ` · ${shown.sale.clientName}` : ''}
                </p>
              )}
            </div>
            <DrawerClose
              className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"
              aria-label={t('common.close')}
            >
              <XIcon className="size-4.5" aria-hidden="true" />
            </DrawerClose>
          </div>
        </DrawerHeader>

        <DrawerPanel className="flex flex-col gap-4 px-5 pb-2 pt-0">
          {shown && (
            <>
              <div className="flex flex-col gap-2">
                <SectionLabel>{t('journal.lines')}</SectionLabel>
                {shown.lines.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-start gap-3 rounded-xl bg-secondary/60 px-3 py-2.5"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-card">
                      <ProductEmblem emblem={line.emblem} className="size-7" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-caption font-semibold">
                        {lang === 'ar' ? line.nameAr : line.nameFr}
                      </span>
                      <span className="text-[0.625rem] text-muted-foreground">
                        {sizeText(line.sizeLabel)} · {line.qty} × {formatDa(line.unitPriceDa)}
                      </span>
                    </span>
                    <span className="shrink-0 text-caption font-semibold tabular-nums">
                      {formatDa(lineNet(line))}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-1 rounded-2xl bg-card p-4 shadow-card">
                <SummaryRow label={t('common.total')} value={formatDa(shown.totalDa)} strong />
                <SummaryRow label={t('common.paid')} value={formatDa(shown.paidDa)} />
                <SummaryRow label={t('journal.reste')} value={formatDa(shown.resteDa)} />
              </div>

              <p
                className={cn(
                  'rounded-xl px-3 py-2 text-[0.6875rem] font-medium leading-snug',
                  blocked === null ? 'bg-perte-soft text-perte' : 'bg-capital-soft text-capital',
                )}
              >
                {t(
                  blocked === null
                    ? 'insights.deleteSheetBody'
                    : blocked === 'line'
                      ? 'insights.deleteBlockedLine'
                      : 'insights.deleteBlocked',
                )}
              </p>
            </>
          )}
        </DrawerPanel>

        <DrawerFooter className="px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            disabled={busy || blocked !== null}
            onClick={() => void confirm()}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-perte text-body-lg font-semibold text-white transition-colors disabled:bg-secondary disabled:text-muted-foreground"
          >
            <Trash2Icon className="size-5" aria-hidden="true" />
            {t('insights.deleteConfirm')}
          </button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

function SummaryRow({
  label,
  value,
  strong = false,
}: {
  label: string
  value: string
  strong?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span
        className={cn(
          'text-caption',
          strong ? 'font-semibold text-foreground' : 'text-muted-foreground',
        )}
      >
        {label}
      </span>
      <span
        className={cn(
          'text-caption tabular-nums',
          strong ? 'font-bold text-foreground' : 'font-semibold text-muted-foreground',
        )}
      >
        {value}
      </span>
    </div>
  )
}
