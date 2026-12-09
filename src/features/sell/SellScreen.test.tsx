import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import type { Product, Variant } from '@/domain/types'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SellScreen } from './SellScreen'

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
