import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import { todayKey } from '@/domain/dates'
import type { Payment, Sale, SaleLine } from '@/domain/types'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { InsightsScreen } from './InsightsScreen'

const businessDate = todayKey(DEFAULT_SETTINGS.dayStartHour)
const createdAt = new Date().toISOString()

const sale: Sale = {
  id: 's-1',
  createdAt,
  businessDate,
  clientName: null,
  clientPhone: null,
  note: null,
  orderState: null,
  deliveryDate: null,
  canceledAt: null,
  cancelReason: null,
  updatedAt: createdAt,
}

const lines: SaleLine[] = [
  {
    id: 'l-matelas',
    saleId: 's-1',
    productId: null,
    variantId: null,
    nameFr: 'Matelas Royal',
    nameAr: 'مرتبة ملكية',
    emblem: 'springs',
    sizeLabel: '160×190',
    unitPriceDa: 30_000,
    discountDa: 0,
    costDa: 20_000,
    qty: 1,
    categoryId: 'matelas',
  },
  {
    // The snapshot says Autres while the emblem would say Matelas: the
    // snapshotted category must win, exactly like the metrics module does.
    id: 'l-autre',
    saleId: 's-1',
    productId: null,
    variantId: null,
    nameFr: 'Table de chevet',
    nameAr: 'طاولة سرير',
    emblem: 'ortho',
    sizeLabel: '60×60',
    unitPriceDa: 15_000,
    discountDa: 0,
    costDa: 10_000,
    qty: 1,
    categoryId: 'autre',
  },
]

const payment: Payment = {
  id: 'pay-1',
  saleId: 's-1',
  amountDa: 45_000,
  paidAt: createdAt,
  businessDate,
  kind: 'total',
  note: null,
}

function renderInsightsScreen() {
  return render(
    <I18nProvider language="fr">
      <InsightsScreen />
    </I18nProvider>,
  )
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState())
  useAppStore.setState({
    settings: DEFAULT_SETTINGS,
    sales: [sale],
    lines,
    payments: [payment],
  })
})

// Vitest runs without globals, so Testing Library cannot clean up on its own.
afterEach(cleanup)

describe('InsightsScreen feed filter', () => {
  it('lists the operator categories next to the special filters', () => {
    renderInsightsScreen()

    expect(screen.getByRole('button', { name: 'Matelas' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Autres' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'À vérifier' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pertes' })).toBeInTheDocument()
  })

  it('never shows an Autre line under Matelas, and vice versa', async () => {
    const user = userEvent.setup()
    renderInsightsScreen()

    expect(screen.getByText('Matelas Royal')).toBeInTheDocument()
    expect(screen.getByText('Table de chevet')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Autres' }))
    expect(screen.getByText('Table de chevet')).toBeInTheDocument()
    expect(screen.queryByText('Matelas Royal')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Matelas' }))
    expect(screen.getByText('Matelas Royal')).toBeInTheDocument()
    expect(screen.queryByText('Table de chevet')).not.toBeInTheDocument()
  })
})
