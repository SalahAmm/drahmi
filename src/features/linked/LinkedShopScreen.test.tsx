import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import { rangeFor } from '@/domain/dates'
import type { LinkedShop, LinkedSnapshot } from '@/data/linked-shop'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { LinkedShopScreen } from './LinkedShopScreen'

export interface MockState {
  link: LinkedShop | null
  snapshot: LinkedSnapshot | null
  loading: boolean
  stale: boolean
  error: boolean
  refresh: ReturnType<typeof vi.fn>
  collect: ReturnType<typeof vi.fn>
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
    collect: vi.fn().mockResolvedValue(true),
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

  it('collects the reste through a confirm step', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: /Encaisser le reste/ }))
    expect(screen.getByRole('dialog', { name: /Encaisser le reste/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Confirmer' }))
    const today = rangeFor('today', DEFAULT_SETTINGS.dayStartHour)
    await waitFor(() =>
      expect(store.state.collect).toHaveBeenCalledWith('s1', 18_000, {
        from: today.from,
        to: today.to,
      }),
    )
  })
})
