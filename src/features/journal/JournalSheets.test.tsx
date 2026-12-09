import 'fake-indexeddb/auto'

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { createSale, loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import type { NewSaleInput } from '@/domain/types'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SaleDetailSheet } from './JournalSheets'

// The toasts are visual only here; the sheet behaviour is what this file tests.
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: vi.fn() },
}))

const baseLine: NewSaleInput['lines'][number] = {
  productId: null,
  variantId: null,
  nameFr: 'Matelas Ortho Confort',
  nameAr: 'مرتبة طبية مريحة',
  emblem: 'ortho',
  sizeLabel: '160×190',
  unitPriceDa: 38_000,
  discountDa: 0,
  costDa: 28_000,
  qty: 1,
  categoryId: 'matelas',
}

function saleInput(overrides: Partial<NewSaleInput> = {}): NewSaleInput {
  return {
    lines: [baseLine],
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: 0,
    paymentKind: 'avance',
    ...overrides,
  }
}

async function createStoredSale(input: NewSaleInput): Promise<string> {
  const saleId = await createSale(input, DEFAULT_SETTINGS)
  await useAppStore.getState().refresh()
  return saleId
}

function renderSheet(saleId: string) {
  return render(
    <I18nProvider language="fr">
      <SaleDetailSheet open saleId={saleId} onClose={() => undefined} />
    </I18nProvider>,
  )
}

beforeEach(async () => {
  const db = await getDb()
  await db.clear('sales')
  await db.clear('lines')
  await db.clear('payments')
  await db.clear('outbox')
})

afterEach(cleanup)

describe('SaleDetailSheet deletion', () => {
  it('deletes a mistaken sale from the Journal and keeps the restore action', async () => {
    const saleId = await createStoredSale(saleInput())

    renderSheet(saleId)

    fireEvent.click(await screen.findByText('Supprimer la vente'))
    expect(screen.getByText(/Elle disparaîtra des bilans et de la caisse/)).toBeInTheDocument()

    const confirm = document.querySelector('[data-delete-confirm]')
    expect(confirm).not.toBeNull()
    fireEvent.click(confirm as Element)

    await waitFor(async () => {
      const snapshot = await loadSnapshot()
      expect(snapshot.sales[0]?.cancelKind).toBe('mistake')
    })

    // The sheet stays open: it becomes "Supprimée" and offers the way back.
    expect(await screen.findByRole('button', { name: 'Rétablir la vente' })).toBeInTheDocument()
  })

  it('blocks the deletion of a loss sale instead of offering the button', async () => {
    const saleId = await createStoredSale(
      saleInput({
        lines: [{ ...baseLine, unitPriceDa: 30_000, costDa: 45_000 }],
      }),
    )

    renderSheet(saleId)

    expect(await screen.findByText(/Vente à perte : suppression impossible/)).toBeInTheDocument()
    expect(document.querySelector('[data-delete-sale]')).toBeNull()
    expect(document.querySelector('[data-delete-confirm]')).toBeNull()
  })
})
