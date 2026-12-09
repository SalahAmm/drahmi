import 'fake-indexeddb/auto'

import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { addDays, todayKey } from '@/domain/dates'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { translate } from '@/i18n'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'
import type { Payment, Sale, SaleLine } from '@/domain/types'

import { VendeurSalesScreen } from './VendeurSalesScreen'

vi.mock('@/components/ui/drawer', () => {
  const PassThrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return {
    Drawer: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DrawerClose: PassThrough,
    DrawerFooter: PassThrough,
    DrawerHeader: PassThrough,
    DrawerPanel: PassThrough,
    DrawerPopup: PassThrough,
    DrawerTitle: PassThrough,
  }
})

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

const NOW = new Date().toISOString()
const TODAY = todayKey(0)

const SALE: Sale = {
  id: 'sale-1',
  createdAt: NOW,
  businessDate: TODAY,
  clientName: 'Ali',
  clientPhone: null,
  note: null,
  orderState: null,
  deliveryDate: null,
  canceledAt: null,
  cancelReason: null,
  updatedAt: NOW,
}

const LINE: SaleLine = {
  id: 'line-1',
  saleId: SALE.id,
  productId: null,
  variantId: null,
  nameFr: 'Ortho',
  nameAr: 'أورتو',
  emblem: 'matelas',
  sizeLabel: '160×190',
  unitPriceDa: 38_000,
  discountDa: 0,
  // The linked shop never stores a purchase price.
  costDa: null,
  qty: 1,
}

const PAYMENT: Payment = {
  id: 'payment-1',
  saleId: SALE.id,
  amountDa: 20_000,
  paidAt: NOW,
  businessDate: TODAY,
  kind: 'avance',
  note: null,
}

/**
 * A sale from two months ago, still owed: an order placed before the delivery
 * was ready. It must stay reachable outside any period window.
 */
const OLD_DAYS = 60
const OLD_DATE = addDays(TODAY, -OLD_DAYS)

const OLD_SALE: Sale = {
  ...SALE,
  id: 'sale-old',
  createdAt: new Date(Date.now() - OLD_DAYS * 86_400_000).toISOString(),
  businessDate: OLD_DATE,
}

const OLD_LINE: SaleLine = {
  ...LINE,
  id: 'line-old',
  saleId: OLD_SALE.id,
  nameFr: 'Matelas ancien',
  nameAr: 'مرتبة قديمة',
}

const OLD_PAYMENT: Payment = {
  ...PAYMENT,
  id: 'payment-old',
  saleId: OLD_SALE.id,
  businessDate: OLD_DATE,
}

/** Canceled sales keep their traces in the history but never ask for money. */
const CANCELED_SALE: Sale = {
  ...SALE,
  id: 'sale-canceled',
  canceledAt: NOW,
  cancelReason: 'Erreur de saisie',
}

const CANCELED_LINE: SaleLine = {
  ...LINE,
  id: 'line-canceled',
  saleId: CANCELED_SALE.id,
  nameFr: 'Vente annulée',
  nameAr: 'بيعة ملغاة',
}

beforeEach(() => {
  useAppStore.setState({
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: [],
    variants: [],
    sales: [SALE],
    lines: [LINE],
    payments: [PAYMENT],
    movements: [],
    closings: [],
    outboxPending: 0,
    lastSyncedAt: null,
    syncError: null,
    unlocked: true,
    lock: { attempts: 0, until: 0 },
    adminUntil: null,
    adapterKind: 'local',
    syncing: false,
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderScreen() {
  render(
    <I18nProvider language="fr">
      <VendeurSalesScreen />
    </I18nProvider>,
  )
}

describe('VendeurSalesScreen', () => {
  it('lists his tickets with the price and the reste, and no total', () => {
    renderScreen()

    expect(screen.getByText('Ortho')).toBeInTheDocument()
    expect(screen.getAllByText(/38\s*000/).length).toBeGreaterThan(0)
    expect(screen.getByText(fr('journal.reste'))).toBeInTheDocument()

    // The brother's rule: no takings, no profit, no cash drawer.
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Caisse/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Total vendu/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Encaissé/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Bilans/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Clôture/)).not.toBeInTheDocument()
  })

  it('opens a ticket with the salesman actions and none of the owner panels', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: /Ortho/ }))

    expect(screen.getByText(fr('journal.collectReste'), { exact: false })).toBeInTheDocument()
    expect(screen.getByText(fr('journal.deleteSale'))).toBeInTheDocument()
    expect(screen.getByText(fr('common.total'))).toBeInTheDocument()

    // No purchase price, no Fayda, no refund on his side.
    expect(screen.queryByText(fr('sheet.margin'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.resolveCost'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.refund'))).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('shows the empty state for a quiet period', () => {
    useAppStore.setState({ sales: [], lines: [], payments: [] })
    renderScreen()

    expect(screen.getByText(fr('vendeur.salesEmpty'))).toBeInTheDocument()
  })

  it('keeps a two-month-old ticket with a reste inside À encaisser', async () => {
    const user = userEvent.setup()
    useAppStore.setState({
      sales: [SALE, OLD_SALE],
      lines: [LINE, OLD_LINE],
      payments: [PAYMENT, OLD_PAYMENT],
    })
    renderScreen()

    // The tab bar itself only offers today and the rolling week.
    expect(screen.queryByRole('button', { name: /Ce mois/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Tout/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('vendeur.viewsOptions') })).toBeInTheDocument()

    // Not in "Aujourd'hui"…
    expect(screen.queryByText('Matelas ancien')).not.toBeInTheDocument()

    // "À encaisser" has no date limit, so the reste can still be collected. It
    // lives behind the options sheet and joins the tabs once chosen.
    await user.click(screen.getByRole('button', { name: fr('vendeur.viewsOptions') }))
    await user.click(screen.getByRole('button', { name: /À encaisser/ }))
    expect(screen.getByText('Matelas ancien')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /À encaisser/ })).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /Matelas ancien/ }))
    expect(screen.getByText(fr('journal.collectReste'), { exact: false })).toBeInTheDocument()
  })

  it('goes back to Aujourd’hui and drops the extra tab', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('vendeur.viewsOptions') }))
    await user.click(screen.getByRole('button', { name: /^Tout/ }))
    expect(screen.getAllByRole('button', { name: /^Tout/ })).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /Aujourd/ }))
    expect(screen.queryByRole('button', { name: /^Tout/ })).not.toBeInTheDocument()
  })

  it('offers the wide views in the options sheet, without any money term', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('vendeur.viewsOptions') }))

    expect(screen.getByText(fr('vendeur.viewsTitle'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ce mois/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /À encaisser/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Tout/ })).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Caisse/)).not.toBeInTheDocument()
  })

  it('shows the whole history in Tout and only live debts in À encaisser', async () => {
    const user = userEvent.setup()
    useAppStore.setState({
      sales: [SALE, OLD_SALE, CANCELED_SALE],
      lines: [LINE, OLD_LINE, CANCELED_LINE],
      payments: [PAYMENT, OLD_PAYMENT],
    })
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('vendeur.viewsOptions') }))
    await user.click(screen.getByRole('button', { name: /^Tout/ }))

    expect(screen.getByText('Ortho')).toBeInTheDocument()
    expect(screen.getByText('Matelas ancien')).toBeInTheDocument()
    expect(screen.getByText('Vente annulée')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: fr('vendeur.viewsOptions') }))
    await user.click(screen.getByRole('button', { name: /À encaisser/ }))

    expect(screen.getByText('Ortho')).toBeInTheDocument()
    expect(screen.getByText('Matelas ancien')).toBeInTheDocument()
    // A canceled sale is history, not money owed.
    expect(screen.queryByText('Vente annulée')).not.toBeInTheDocument()
    expect(
      within(screen.getByRole('button', { name: /À encaisser/ })).getByText('2'),
    ).toBeInTheDocument()
  })

  it('explains an empty À encaisser filter instead of a period message', async () => {
    const user = userEvent.setup()
    useAppStore.setState({ payments: [{ ...PAYMENT, amountDa: 38_000 }] })
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('vendeur.viewsOptions') }))
    await user.click(screen.getByRole('button', { name: /À encaisser/ }))

    expect(screen.getByText(fr('journal.noAvances'))).toBeInTheDocument()
  })

  it('rolls the day window over when the phone comes back after midnight', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 9, 22, 30))
      const businessDate = todayKey(0)
      useAppStore.setState({
        sales: [
          {
            ...SALE,
            id: 'sale-late',
            businessDate,
            createdAt: new Date(2026, 11, 9, 21, 0).toISOString(),
          },
        ],
        lines: [{ ...LINE, id: 'line-late', saleId: 'sale-late' }],
        payments: [{ ...PAYMENT, id: 'payment-late', saleId: 'sale-late', businessDate }],
      })
      renderScreen()

      expect(screen.getByText('Ortho')).toBeInTheDocument()

      // The employee opens the app the next morning: the phone was not asked
      // to re-render, only to become visible again.
      vi.setSystemTime(new Date(2026, 11, 10, 9, 0))
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })

      expect(screen.queryByText('Ortho')).not.toBeInTheDocument()
      expect(screen.getByText(fr('vendeur.salesEmpty'))).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
