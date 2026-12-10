import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import type { Product, StockMovement, Variant } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SellScreen } from './SellScreen'

const role = vi.hoisted(() => ({ vendeur: false }))
const catalogue = vi.hoisted(() => ({ sync: vi.fn() }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

vi.mock('@/data/vendeur-catalogue', () => ({
  syncVendeurCatalogue: catalogue.sync,
}))

const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]): string =>
  translate('fr', key, vars)

const product: Product = {
  id: 'p-aut',
  nameFr: 'Table de chevet',
  nameAr: 'طاولة سرير',
  family: 'autre',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T08:00:00.000Z',
  updatedAt: '2026-01-01T08:00:00.000Z',
}

const variant: Variant = {
  id: 'v-aut',
  productId: 'p-aut',
  sizeLabel: '60×60',
  sellPriceDa: 18_000,
  costPriceDa: 12_000,
  availability: 'stock',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T08:00:00.000Z',
}

/** Size labels are wrapped in a left-to-right mark for RTL; ignore it here. */
function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}

function renderSellScreen() {
  return render(
    <I18nProvider language="fr">
      <SellScreen />
    </I18nProvider>,
  )
}

beforeEach(() => {
  role.vendeur = false
  catalogue.sync.mockReset()
  catalogue.sync.mockResolvedValue('offline')
  useAppStore.setState(useAppStore.getInitialState())
  useAppStore.setState({
    settings: DEFAULT_SETTINGS,
    products: [product],
    variants: [variant],
  })
})

// Vitest runs without globals, so Testing Library cannot clean up on its own.
afterEach(cleanup)

describe('SellScreen categories', () => {
  it('offers Tout plus every category from the settings', () => {
    renderSellScreen()

    expect(screen.getByRole('button', { name: 'Tout' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Matelas' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Autres' })).toBeInTheDocument()
  })

  it('labels an Autre product with its category on the card', async () => {
    const user = userEvent.setup()
    renderSellScreen()

    await user.click(screen.getByRole('button', { name: 'Autres' }))

    const card = screen.getByRole('button', { name: /Table de chevet/ })
    const subtitle = within(card).getByText(/Autres · Taille/)
    expect(plain(subtitle.textContent ?? '')).toContain('Autres · Taille 60×60')
  })

  it('keeps an Autre product out of the Matelas filter', async () => {
    const user = userEvent.setup()
    renderSellScreen()

    expect(screen.getByText('Table de chevet')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Matelas' }))

    // The card leaves through AnimatePresence, so wait for the exit animation.
    await waitFor(() => {
      expect(screen.queryByText('Table de chevet')).not.toBeInTheDocument()
    })
  })
})

describe('SellScreen vendeur catalogue', () => {
  beforeEach(() => {
    role.vendeur = true
  })

  it('reports a failed first sync instead of charging forever', async () => {
    useAppStore.setState({ products: [], variants: [] })
    catalogue.sync.mockResolvedValue('offline')
    renderSellScreen()

    expect(await screen.findByText(fr('vendeur.catalogOffline'))).toBeInTheDocument()
    expect(screen.getByText(fr('vendeur.catalogPendingHint'))).toBeInTheDocument()
    expect(screen.queryByText(fr('vendeur.catalogPending'))).not.toBeInTheDocument()

    // Nothing the owner keeps on his side leaks into the employee screen.
    expect(screen.queryByText(/Fayda|Prix d.achat|Caisse|Bilans|Clôture/)).not.toBeInTheDocument()

    expect(catalogue.sync).toHaveBeenCalledTimes(1)
    expect(catalogue.sync).toHaveBeenCalledWith({ force: true })

    // Retrying answers: the offline message stays put, never a dead button.
    await userEvent.setup().click(screen.getByRole('button', { name: /Réessayer/ }))
    expect(await screen.findByText(fr('vendeur.catalogOffline'))).toBeInTheDocument()
    expect(catalogue.sync).toHaveBeenCalledTimes(2)
  })

  it('tells the employee the owner has no product yet', async () => {
    useAppStore.setState({ products: [], variants: [] })
    catalogue.sync.mockResolvedValue('empty')
    renderSellScreen()

    expect(await screen.findByText(fr('vendeur.catalogEmptyOwner'))).toBeInTheDocument()
    expect(screen.queryByText(fr('vendeur.catalogPending'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('vendeur.catalogOffline'))).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Réessayer/ })).not.toBeInTheDocument()
  })

  it('warns that a non-empty mirror may be outdated after a failed refresh', async () => {
    catalogue.sync.mockResolvedValue('offline')
    renderSellScreen()

    // With products on screen there is no forced mount sync: the banner can
    // only appear once a real refresh attempt has failed.
    expect(screen.queryByText(fr('vendeur.staleCatalogue'))).not.toBeInTheDocument()
    expect(catalogue.sync).not.toHaveBeenCalled()

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    expect(await screen.findByText(fr('vendeur.staleCatalogue'))).toBeInTheDocument()
    // Silent refresh: non-forced, so the 5 min TTL of the mirror still applies.
    expect(catalogue.sync).toHaveBeenCalledTimes(1)
    expect(catalogue.sync).toHaveBeenCalledWith()
  })

  it('disables Réessayer while the sync is in flight', async () => {
    useAppStore.setState({ products: [], variants: [] })
    catalogue.sync.mockResolvedValue('offline')
    renderSellScreen()

    await screen.findByText(fr('vendeur.catalogOffline'))

    let resolveSync: (value: string) => void = () => undefined
    catalogue.sync.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveSync = resolve
      }),
    )

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Réessayer/ }))

    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeDisabled()
    expect(screen.getByText(fr('vendeur.catalogPending'))).toBeInTheDocument()

    await act(async () => {
      resolveSync('offline')
    })

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Réessayer/ })).toBeEnabled()
    })
  })

  it('refreshes the mirror every five minutes while the app stays open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      renderSellScreen()
      catalogue.sync.mockClear()

      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000)
      })

      expect(catalogue.sync).toHaveBeenCalledTimes(1)
      expect(catalogue.sync).toHaveBeenCalledWith()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('SellScreen stock badge', () => {
  function inventory(stockId: 'stock1' | 'stock2', deltaQty: number): StockMovement {
    return {
      id: `inventory-${stockId}`,
      stockId,
      variantId: variant.id,
      deltaQty,
      kind: 'inventaire',
      active: true,
      saleId: null,
      saleLineId: null,
      toStockId: null,
      note: null,
      createdAt: '2026-01-01T10:00:00.000Z',
      businessDate: '2026-01-01',
    }
  }

  it('sums both reserves into the badge the owner reads on the card', () => {
    useAppStore.setState({
      stockMovements: [inventory('stock1', 4), inventory('stock2', 3)],
      linkedStock: [],
    })
    renderSellScreen()

    const card = screen.getByRole('button', { name: /Table de chevet/ })
    expect(within(card).getByText(fr('sell.inStock', { n: 7 }))).toBeInTheDocument()
  })

  it('never counts a made-to-order size as real shelf stock', () => {
    // A bed is a pending order, not a piece: its count lives in the Stock tab.
    // A card badge reading « 3 en stock » would send the operator to a shelf
    // that holds no mattress.
    const orderVariant: Variant = {
      ...variant,
      id: 'v-order',
      sizeLabel: '200×200',
      availability: 'commande',
    }
    useAppStore.setState({
      variants: [orderVariant],
      stockMovements: [
        {
          ...inventory('stock1', 3),
          id: 'inventory-order',
          variantId: orderVariant.id,
        },
      ],
      linkedStock: [],
    })
    renderSellScreen()

    const card = screen.getByRole('button', { name: /Table de chevet/ })
    expect(within(card).queryByText(fr('sell.inStock', { n: 3 }))).not.toBeInTheDocument()
    expect(within(card).queryByText(fr('sell.inStockOne'))).not.toBeInTheDocument()
    expect(within(card).queryByText(fr('stock.rupture'))).not.toBeInTheDocument()
    // The availability label stays: the model is sold as an order.
    expect(within(card).getByText(fr('sell.surCommande'))).toBeInTheDocument()
  })

  it('sums the stock sizes only when a model has both natures', () => {
    // One mattress size counted 3, one bed counted 5: the badge says 3. Mixing
    // a shelf with a work queue is the trap this model exists to prevent.
    const orderVariant: Variant = {
      ...variant,
      id: 'v-order',
      sizeLabel: '200×200',
      availability: 'commande',
      isDefault: false,
      sortOrder: 1,
    }
    useAppStore.setState({
      variants: [variant, orderVariant],
      stockMovements: [
        inventory('stock1', 3),
        { ...inventory('stock1', 5), id: 'inventory-order', variantId: orderVariant.id },
      ],
      linkedStock: [],
    })
    renderSellScreen()

    const card = screen.getByRole('button', { name: /Table de chevet/ })
    expect(within(card).getByText(fr('sell.inStock', { n: 3 }))).toBeInTheDocument()
    expect(within(card).queryByText(fr('sell.inStock', { n: 8 }))).not.toBeInTheDocument()
  })

  it('keeps the card silent until something is counted', () => {
    useAppStore.setState({ stockMovements: [], linkedStock: [] })
    renderSellScreen()

    expect(screen.queryByText(fr('sell.inStock', { n: 0 }))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sell.inStockOne'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('stock.rupture'))).not.toBeInTheDocument()
  })

  it('flags a counted zero as a rupture', () => {
    useAppStore.setState({ stockMovements: [inventory('stock1', 0)], linkedStock: [] })
    renderSellScreen()

    const card = screen.getByRole('button', { name: /Table de chevet/ })
    expect(within(card).getByText(fr('stock.rupture'))).toBeInTheDocument()
  })

  it('never shows a quantity to the linked shop employee', () => {
    role.vendeur = true
    useAppStore.setState({
      stockMovements: [inventory('stock1', 4), inventory('stock2', 3)],
      linkedStock: [],
    })
    renderSellScreen()

    expect(screen.queryByText(fr('sell.inStock', { n: 7 }))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('stock.rupture'))).not.toBeInTheDocument()
    const card = screen.getByRole('button', { name: /Table de chevet/ })
    expect(within(card).queryByText(/en stock/)).not.toBeInTheDocument()
  })
})
