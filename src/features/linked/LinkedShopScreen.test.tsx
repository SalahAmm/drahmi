import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LinkedShop, LinkedSnapshot } from '@/data/linked-shop'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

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

import { LinkedShopScreen } from './LinkedShopScreen'

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

export interface MockState {
  link: LinkedShop | null
  snapshot: LinkedSnapshot | null
  loading: boolean
  stale: boolean
  error: boolean
  refresh: ReturnType<typeof vi.fn>
}

const store = vi.hoisted(() => ({ state: null as unknown as MockState }))

vi.mock('@/state/linked-shop', () => ({
  useLinkedShopStore: (selector: (state: MockState) => unknown) => selector(store.state),
}))

const LINK: LinkedShop = { id: 'shop-b', label: 'Boutique 2', shopName: 'Magasin 2' }

const SNAPSHOT: LinkedSnapshot = {
  from: '2026-02-01',
  to: '2026-02-01',
  fetchedAt: '2026-02-01T12:00:00.000Z',
  sales: [
    {
      id: 's1',
      createdAt: '2026-02-01T10:00:00.000Z',
      businessDate: '2026-02-01',
      clientName: 'Ali',
      clientPhone: null,
      note: null,
      orderState: null,
      deliveryDate: null,
      canceledAt: null,
      cancelReason: null,
      updatedAt: '2026-02-01T10:00:00.000Z',
    },
  ],
  lines: [
    {
      id: 'l1',
      saleId: 's1',
      productId: null,
      variantId: null,
      nameFr: 'Ortho',
      nameAr: 'أورتو',
      emblem: 'matelas',
      sizeLabel: '160×190',
      unitPriceDa: 38_000,
      discountDa: 0,
      costDa: null,
      qty: 1,
    },
  ],
  payments: [
    {
      id: 'p1',
      saleId: 's1',
      amountDa: 20_000,
      paidAt: '2026-02-01T10:00:00.000Z',
      businessDate: '2026-02-01',
      kind: 'avance',
      note: null,
    },
  ],
}

beforeEach(() => {
  useAppStore.setState({
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: [],
    variants: [],
    sales: [],
    lines: [],
    payments: [],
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
  store.state = {
    link: LINK,
    snapshot: SNAPSHOT,
    loading: false,
    stale: false,
    error: false,
    refresh: vi.fn().mockResolvedValue(undefined),
  }
})

afterEach(() => {
  cleanup()
})

function renderScreen() {
  render(
    <I18nProvider language="fr">
      <LinkedShopScreen />
    </I18nProvider>,
  )
}

describe('LinkedShopScreen', () => {
  it('shows the tickets and the two totals, never a Fayda or a purchase price', () => {
    renderScreen()

    expect(screen.getByText('Boutique 2')).toBeInTheDocument()
    expect(screen.getByText('Magasin 2')).toBeInTheDocument()
    expect(screen.getByText('Ortho')).toBeInTheDocument()
    expect(screen.getByText(/38\s*000/)).toBeInTheDocument()
    expect(screen.getByText(/20\s*000/)).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d’achat/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Caisse attendue/)).not.toBeInTheDocument()
  })

  it('refreshes the window on mount and states that the cash is separate', () => {
    renderScreen()

    expect(store.state.refresh).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/Caisse séparée/)).toBeInTheDocument()
  })

  it('shows an empty state instead of a blank list', () => {
    store.state.snapshot = { ...SNAPSHOT, sales: [], lines: [], payments: [] }
    renderScreen()

    expect(screen.getByText(/Aucune vente sur cette période/)).toBeInTheDocument()
  })

  it('opens the ticket fiche in read-only: no action, no cost, no Fayda', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: /Ortho/ }))

    // The fiche is shown with its lines, payments and totals…
    expect(screen.getByText(fr('journal.lines'))).toBeInTheDocument()
    expect(screen.getByText(fr('common.total'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.readOnlyHint'), { exact: false })).toBeInTheDocument()

    // …but nothing can be done from here.
    expect(screen.queryByText(fr('journal.deleteSale'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.refund'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.collectReste'), { exact: false })).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.margin'))).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('shows the linked shop bilans — turnover and cash, never a Fayda', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))

    expect(screen.getByText(fr('insights.totalSold'))).toBeInTheDocument()
    expect(screen.getAllByText(/38\s*000/).length).toBeGreaterThan(0)
    expect(screen.getByText(fr('insights.basket'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.topProducts'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.perDay'))).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('switches the yearly view to months, with a monthly breakdown', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('common.year') }))
    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))

    expect(screen.getByText(fr('linked.perMonth'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.monthlyTable'))).toBeInTheDocument()
    expect(screen.queryByText(fr('linked.perDay'))).not.toBeInTheDocument()
  })

  it('lists the sold products, each line opening its ticket', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewProducts') }))

    expect(screen.getByText(fr('linked.soldProducts'))).toBeInTheDocument()
    expect(screen.getAllByText('Ortho').length).toBeGreaterThan(0)
    expect(screen.getByText(/160×190/)).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })
})
