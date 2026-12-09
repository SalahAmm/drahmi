import { useRef, useState } from 'react'

import { toastManager } from '@/components/ui/toast'
import { useI18n } from '@/i18n'
import { useAppStore } from '@/state/store'

/**
 * Deletes a sale entered by mistake and offers the undo from the toast.
 *
 * Shared by the Bilans delete sheet and the Journal sale sheet so both flows
 * behave the same. The hook never closes a sheet: the caller decides. The
 * Journal keeps its sheet open so the sale turns into "Supprimée" and the
 * "Rétablir la vente" button appears.
 */
export function useVoidSale(): {
  voidSale: (saleId: string) => Promise<boolean>
  busy: boolean
} {
  const { t } = useI18n()
  const voidMistakenSale = useAppStore((state) => state.voidMistakenSale)
  const restoreVoidedSale = useAppStore((state) => state.restoreVoidedSale)
  const [busy, setBusy] = useState(false)
  // A state update is not synchronous: the ref stops a same-frame double tap.
  const pending = useRef(false)

  const voidSale = async (saleId: string): Promise<boolean> => {
    if (pending.current) return false
    pending.current = true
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
      return true
    } catch {
      toastManager.add({ title: t('toast.error'), type: 'error' })
      return false
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return { voidSale, busy }
}
