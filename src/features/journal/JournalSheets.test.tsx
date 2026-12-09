import 'fake-indexeddb/auto'

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { createSale, loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { addDays, todayKey } from '@/domain/dates'
import type { NewSaleInput, Payment, Sale, SaleLine } from '@/domain/types'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { JournalScreen } from './JournalScreen'
import { ClosingSheet, SaleDetailSheet, SortieSheet } from './JournalSheets'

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

function resetStore(): void {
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
}

function storedSale(id: string, businessDate: string): Sale {
  const iso = `${businessDate}T09:00:00.000Z`
  return {
    id,
    createdAt: iso,
    businessDate,
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    cancelKind: null,
    updatedAt: iso,
  }
}

function storedLine(saleId: string, id: string): SaleLine {
  return {
    id,
    saleId,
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
}

function storedPayment(saleId: string, id: string, businessDate: string): Payment {
  return {
    id,
    saleId,
    amountDa: 38_000,
    paidAt: `${businessDate}T09:00:00.000Z`,
    businessDate,
    kind: 'total',
    note: null,
  }
}

// The real store actions, restored after the double-tap tests replace them.
const storeActions = useAppStore.getState()

beforeEach(async () => {
  const db = await getDb()
  await db.clear('sales')
  await db.clear('lines')
  await db.clear('payments')
  await db.clear('outbox')
  resetStore()
})

afterEach(() => {
  useAppStore.setState({
    addMovement: storeActions.addMovement,
    addPayment: storeActions.addPayment,
    closeDay: storeActions.closeDay,
  })
  cleanup()
})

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

describe('Journal closing copy', () => {
  it("counts today's live sales whatever the screen filter shows", async () => {
    const settings = { ...DEFAULT_SETTINGS }
    const today = todayKey(settings.dayStartHour)
    const yesterday = addDays(today, -1)

    // One live sale today, one live sale yesterday: the "Sorties" filter shows
    // every movement and every sale, which used to leak into the copied count.
    useAppStore.setState({
      settings,
      sales: [storedSale('today', today), storedSale('yesterday', yesterday)],
      lines: [storedLine('today', 'line-today'), storedLine('yesterday', 'line-yesterday')],
      payments: [
        storedPayment('today', 'payment-today', today),
        storedPayment('yesterday', 'payment-yesterday', yesterday),
      ],
      movements: [],
      closings: [],
    })

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    render(
      <I18nProvider language="fr">
        <JournalScreen />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Sorties' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copier la clôture' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const copied = writeText.mock.calls[0]?.[0] as string
    expect(copied.split('\n')).toContain('Ventes : 1')
  })
})

describe('Journal sheet double-tap guard', () => {
  it('writes a single movement when the sortie button is tapped twice', async () => {
    const addMovement = vi.fn(() => new Promise<void>(() => {}))
    useAppStore.setState({ addMovement })

    render(
      <I18nProvider language="fr">
        <SortieSheet open onClose={() => undefined} />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '5' }))
    fireEvent.click(screen.getByRole('button', { name: '000' }))
    const submit = screen.getByRole('button', { name: /Sortie caisse/ })
    fireEvent.click(submit)
    fireEvent.click(submit)

    await waitFor(() => expect(addMovement).toHaveBeenCalledTimes(1))
  })

  it('closes the day once when the close button is tapped twice', async () => {
    const closeDay = vi.fn(() => new Promise<void>(() => {}))
    useAppStore.setState({ closeDay })

    render(
      <I18nProvider language="fr">
        <ClosingSheet open expectedDa={5_000} businessDate="2026-12-09" onClose={() => undefined} />
      </I18nProvider>,
    )

    const submit = screen.getByRole('button', { name: 'Clôturer' })
    fireEvent.click(submit)
    fireEvent.click(submit)

    await waitFor(() => expect(closeDay).toHaveBeenCalledTimes(1))
  })
})
