import 'fake-indexeddb/auto'

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { todayKey } from '@/domain/dates'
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

const SALE: Sale = {
  id: 'sale-1',
  createdAt: NOW,
  businessDate: todayKey(0),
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
  businessDate: todayKey(0),
  kind: 'avance',
  note: null,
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
})
