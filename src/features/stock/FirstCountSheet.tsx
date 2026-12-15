import { XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Numpad } from '@/components/controls'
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
import { formatNumber, sizeText } from '@/domain/money'
import { hasOptions, shadeLabel } from '@/domain/options'
import { firstCountQueue, type FirstCountCell } from '@/domain/stock-view'
import type { StockId } from '@/domain/types'
import { useI18n } from '@/i18n'
import { useStockIndex } from '@/state/hooks'
import { useAppStore } from '@/state/store'

import { quantityText, stockLabelKey } from './stock-ui'

const MAX_QTY = 9999

function appendDigit(digits: string, digit: string): string {
  const next = `${digits}${digit}`.replace(/^0+(?=\d)/, '')
  return String(Math.min(MAX_QTY, Number(next)))
}

/**
 * The guided first count (ADR 0013): every shelf cell that was never counted,
 * one screen at a time — "Combien de [modèle] [taille] dans Stock 1 ?" — with
 * the numpad, the app's current sum when the ledger knows one, Passer to skip,
 * and a shrinking counter. It replaces the permanent "61 à compter" wall: the
 * number only ever goes down, and beds are never queued (their quantity is the
 * order cards, known without counting).
 */
export function FirstCountSheet({
  open,
  onClose,
  reserve,
}: {
  open: boolean
  onClose: () => void
  /** ADR 0015: the guided count walks ONE reserve — the one on screen. */
  reserve: StockId
}) {
  const { t, lang } = useI18n()
  const variants = useAppStore((state) => state.variants)
  const products = useAppStore((state) => state.products)
  const countStock = useAppStore((state) => state.countStock)
  const stockIndex = useStockIndex()

  const [steps, setSteps] = useState<FirstCountCell[]>([])
  const [index, setIndex] = useState(0)
  const [digits, setDigits] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  // Snapshot the queue when the sheet opens: counting a cell shrinks the live
  // queue, and the operator must walk the list he started, not a moving one.
  useEffect(() => {
    if (!open) return
    setSteps(firstCountQueue(variants, stockIndex, reserve))
    setIndex(0)
    setDigits('')
    // Snapshot semantics are deliberate: variants/index at open time only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reserve])

  const step = steps[index]
  const variant = step ? variants.find((item) => item.id === step.variantId) : undefined
  const product = variant ? products.find((item) => item.id === variant.productId) : undefined
  const qty = digits === '' ? null : Math.min(MAX_QTY, Number(digits))

  const advance = () => {
    setDigits('')
    if (index + 1 >= steps.length) {
      toastManager.add({ title: t('stock.firstCountDone'), type: 'success' })
      onClose()
    } else {
      setIndex(index + 1)
    }
  }

  const save = async () => {
    if (!step || qty === null || pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await countStock({ variantId: step.variantId, stockId: step.stockId, countedQty: qty })
      advance()
    } catch {
      toastManager.add({ title: t('stock.error'), type: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const productName = product ? (lang === 'ar' ? product.nameAr : product.nameFr) : ''
  const shade = variant && hasOptions(variant) ? shadeLabel(variant, lang) : ''

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DrawerPopup showBar className="max-h-[94svh]">
        <DrawerHeader className="gap-1 px-5 pb-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <DrawerTitle className="text-h3">{t('stock.firstCountTitle')}</DrawerTitle>
              <p className="mt-1 text-caption text-muted-foreground">{t('stock.firstCountBody')}</p>
              {steps.length > 0 && (
                <p className="mt-1 text-[0.6875rem] font-semibold tabular-nums text-muted-foreground">
                  {t('stock.firstCountProgress', {
                    done: quantityText(Math.min(index + 1, steps.length)),
                    total: quantityText(steps.length),
                  })}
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

        <DrawerPanel className="flex flex-col gap-4 px-5 pb-6 pt-0">
          {variant && step ? (
            <>
              <div className="rounded-2xl bg-secondary/60 px-4 py-3.5">
                <p className="text-h3 font-semibold leading-snug">
                  {productName}
                  {shade && (
                    <>
                      {' · '}
                      <bdi>{shade}</bdi>
                    </>
                  )}
                </p>
                <p className="mt-1 text-caption text-muted-foreground">
                  <span dir="ltr" className="tabular-nums">
                    {sizeText(variant.sizeLabel)}
                  </span>
                  {' · '}
                  {t(stockLabelKey(step.stockId as StockId))}
                </p>
                {step.expected !== null && (
                  <p className="mt-1.5 text-caption tabular-nums text-muted-foreground">
                    {t('stock.expected', { n: quantityText(step.expected) })}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl bg-secondary/60 px-4 py-3">
                <span className="text-caption font-medium text-muted-foreground">
                  {t('stock.entryTitle')}
                </span>
                <span dir="ltr" className="text-h2 font-semibold tabular-nums">
                  {qty === null ? '—' : formatNumber(qty)}
                </span>
              </div>
              <Numpad
                onDigit={(digit) => setDigits((current) => appendDigit(current, digit))}
                onBackspace={() => setDigits((current) => current.slice(0, -1))}
                disabled={busy}
              />
            </>
          ) : (
            <p className="py-6 text-center text-caption text-muted-foreground">
              {t('common.none')}
            </p>
          )}
        </DrawerPanel>

        {variant && (
          <DrawerFooter
            variant="bare"
            className="flex flex-col border-t border-hairline bg-card px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3"
          >
            <button
              type="button"
              disabled={qty === null || busy}
              aria-busy={busy}
              onClick={() => void save()}
              className="flex h-16 w-full items-center justify-center rounded-2xl bg-primary text-body-lg font-semibold text-primary-foreground shadow-card transition-transform active:scale-[0.99] disabled:opacity-50"
            >
              {t('stock.saveCount')}
            </button>
            <button
              type="button"
              onClick={advance}
              disabled={busy}
              className="mt-1 min-h-11 w-full rounded-xl text-caption font-semibold text-muted-foreground"
            >
              {t('stock.skip')}
            </button>
          </DrawerFooter>
        )}
      </DrawerPopup>
    </Drawer>
  )
}
