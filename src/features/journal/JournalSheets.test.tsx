import 'fake-indexeddb/auto'

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { createSale, deliverSale, loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { addDays, todayKey } from '@/domain/dates'
import type { NewSaleInput, Payment, Product, Sale, SaleLine, Variant } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { STOCK_SOURCE_KEY } from '@/lib/stock-source'
import { useAppStore } from '@/state/store'

import { JournalScreen } from './JournalScreen'
import { ClosingSheet, SaleDetailSheet, SortieSheet } from './JournalSheets'

const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]): string =>
  translate('fr', key, vars)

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
  await db.clear('stockMovements')
  await db.clear('linkedStock')
  await db.clear('products')
  await db.clear('variants')
  localStorage.clear()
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

describe('SaleDetailSheet stock provenance and size exchange', () => {
  const product: Product = {
    id: 'product-1',
    nameFr: 'Matelas Ortho',
    nameAr: 'مرتبة أورثو',
    family: 'matelas',
    emblem: 'ortho',
    pinned: false,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }

  function variant(
    id: string,
    sizeLabel: string,
    availability: Variant['availability'],
    sortOrder: number,
  ): Variant {
    return {
      id,
      productId: product.id,
      sizeLabel,
      sellPriceDa: 38_000,
      costPriceDa: 28_000,
      availability,
      isDefault: sortOrder === 0,
      sortOrder,
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
  }

  const stockA = variant('variant-a', '160×190', 'stock', 0)
  const stockB = variant('variant-b', '180×200', 'stock', 1)
  const orderC = variant('variant-c', 'Sur mesure', 'commande', 2)

  /**
   * Stores a sale whose first line already points at a catalogue size, so the
   * sheet can offer an exchange. The reserve impact only exists for `stock`
   * sizes, exactly like a real sale.
   */
  async function seedSale(
    soldVariant: Variant,
    stockId: 'stock1' | 'stock2' | null,
  ): Promise<{ saleId: string; lineId: string }> {
    const db = await getDb()
    await db.put('products', product)
    for (const item of [stockA, stockB, orderC]) await db.put('variants', item)

    const saleId = await createSale(
      saleInput({
        lines: [
          {
            productId: product.id,
            variantId: soldVariant.id,
            nameFr: product.nameFr,
            nameAr: product.nameAr,
            emblem: 'ortho',
            sizeLabel: soldVariant.sizeLabel,
            unitPriceDa: 38_000,
            discountDa: 0,
            costDa: 28_000,
            qty: 1,
            categoryId: 'matelas',
            stockId,
          },
        ],
        paymentDa: 38_000,
        paymentKind: 'total',
      }),
      DEFAULT_SETTINGS,
    )
    await useAppStore.getState().refresh()
    const line = (await loadSnapshot()).lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')
    return { saleId, lineId: line.id }
  }

  async function openExchange(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: fr('journal.exchange') }))
    // Pick the other 180×200 size from the exchange panel.
    fireEvent.click(await screen.findByRole('button', { name: /180×200/ }))
  }

  it('shows which reserve the goods were taken from', async () => {
    const { saleId } = await seedSale(stockA, 'stock2')

    renderSheet(saleId)

    expect(
      await screen.findByText(new RegExp(fr('stock.saleFrom', { stock: fr('stock.tab2') }))),
    ).toBeInTheDocument()
  })

  it('shows no provenance caption for a sale with no stock impact', async () => {
    const { saleId } = await seedSale(orderC, null)

    renderSheet(saleId)

    // The header is rendered before the caption would be: wait for the sheet
    // itself, then assert the absence.
    expect(await screen.findByText(fr('journal.lines'))).toBeInTheDocument()
    expect(
      screen.queryByText(new RegExp(fr('stock.saleFrom', { stock: fr('stock.tab1') }))),
    ).not.toBeInTheDocument()
  })

  it('moves the stock impact to the exchanged size on the same reserve', async () => {
    const { saleId, lineId } = await seedSale(stockA, 'stock1')

    renderSheet(saleId)
    await openExchange()

    // The line already consumes stock: its reserve is kept, never re-asked.
    expect(screen.queryByText(fr('stock.source'))).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: fr('common.confirm') }))

    // The exchange ends with the note trace: wait for it, so the sheet's async
    // work is finished before the test ends.
    await waitFor(() => {
      const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
      expect(sale?.note ?? '').toContain('Échange')
    })
    const snapshot = await loadSnapshot()
    expect(snapshot.lines.find((item) => item.id === lineId)?.variantId).toBe(stockB.id)
    expect(snapshot.stockMovements.find((row) => row.id === lineId)).toMatchObject({
      variantId: stockB.id,
      stockId: 'stock1',
      deltaQty: -1,
      active: true,
    })
  })

  it('creates the impact of a commande line with the chosen reserve', async () => {
    const { saleId, lineId } = await seedSale(orderC, null)

    renderSheet(saleId)
    await openExchange()

    // The line had no impact at all: the new target needs a reserve, whatever
    // its nature (here a mattress size).
    expect(screen.getByText(fr('stock.source'))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Stock 2/ }))
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBe('stock2')

    fireEvent.click(screen.getByRole('button', { name: fr('common.confirm') }))

    await waitFor(() => {
      const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
      expect(sale?.note ?? '').toContain('Échange')
    })
    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements.find((row) => row.id === lineId)).toMatchObject({
      variantId: stockB.id,
      stockId: 'stock2',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
  })

  it('creates the pending order of a legacy line exchanged for a bed, then delivers it', async () => {
    // A line sold before the ledger has no impact: exchanging it for a bed must
    // still create the pending order (and ask for the reserve).
    const { saleId, lineId } = await seedSale(stockA, null)

    renderSheet(saleId)
    fireEvent.click(await screen.findByRole('button', { name: fr('journal.exchange') }))
    // Pick the made-to-order size from the exchange panel.
    fireEvent.click(await screen.findByRole('button', { name: /Sur mesure/ }))

    expect(screen.getByText(fr('stock.source'))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Stock 2/ }))
    fireEvent.click(screen.getByRole('button', { name: fr('common.confirm') }))

    await waitFor(() => {
      const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
      expect(sale?.note ?? '').toContain('Échange')
    })
    let snapshot = await loadSnapshot()
    expect(snapshot.stockMovements.find((row) => row.id === lineId)).toMatchObject({
      variantId: orderC.id,
      stockId: 'stock2',
      deltaQty: 1,
      kind: 'commande',
      active: true,
    })

    // The order really entered the queue: « Marquer livrée » is offered and
    // releases it.
    fireEvent.click(await screen.findByRole('button', { name: fr('journal.markDelivered') }))
    await waitFor(async () => {
      snapshot = await loadSnapshot()
      expect(snapshot.sales.find((sale) => sale.id === saleId)?.orderState).toBe('delivered')
    })
    expect(snapshot.stockMovements.find((row) => row.id === lineId)).toMatchObject({
      active: false,
      deactivatedBy: 'delivered',
    })
  })

  it('shows « En commande — Stock 2 » for a pending bed line', async () => {
    const { saleId } = await seedSale(orderC, 'stock2')

    renderSheet(saleId)

    expect(
      await screen.findByText(new RegExp(fr('stock.saleOrderFrom', { stock: fr('stock.tab2') }))),
    ).toBeInTheDocument()
  })

  it('hides the size exchange on a delivered sale', async () => {
    const { saleId } = await seedSale(stockA, 'stock1')
    await deliverSale(saleId)
    await useAppStore.getState().refresh()

    renderSheet(saleId)

    // A delivered ticket is closed: an exchange would create an order nobody
    // could ever mark delivered again.
    expect(await screen.findByText(fr('journal.lines'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: fr('journal.exchange') })).not.toBeInTheDocument()
  })
})

describe('SaleDetailSheet delivery', () => {
  const product: Product = {
    id: 'product-bed',
    nameFr: 'Lit Niva',
    nameAr: 'سرير نيفا',
    family: 'lits',
    emblem: 'lit',
    pinned: false,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }

  const bedVariant: Variant = {
    id: 'variant-bed',
    productId: product.id,
    sizeLabel: '160×200',
    sellPriceDa: 52_000,
    costPriceDa: 38_000,
    availability: 'commande',
    isDefault: true,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }

  /** A bed sold as a pending order, from `stock2`. */
  async function seedBedSale(): Promise<string> {
    const db = await getDb()
    await db.put('products', product)
    await db.put('variants', bedVariant)
    const saleId = await createSale(
      saleInput({
        lines: [
          {
            productId: product.id,
            variantId: bedVariant.id,
            nameFr: product.nameFr,
            nameAr: product.nameAr,
            emblem: 'lit',
            sizeLabel: bedVariant.sizeLabel,
            unitPriceDa: 52_000,
            discountDa: 0,
            costDa: 38_000,
            qty: 1,
            categoryId: 'lits',
            stockId: 'stock2',
          },
        ],
        orderState: 'ordered',
        paymentDa: 52_000,
        paymentKind: 'total',
      }),
      DEFAULT_SETTINGS,
    )
    await useAppStore.getState().refresh()
    return saleId
  }

  it('marks the bed delivered from the owner Journal and releases its order', async () => {
    const saleId = await seedBedSale()
    renderSheet(saleId)

    fireEvent.click(await screen.findByRole('button', { name: fr('journal.markDelivered') }))

    await waitFor(async () => {
      const snapshot = await loadSnapshot()
      expect(snapshot.sales.find((sale) => sale.id === saleId)?.orderState).toBe('delivered')
      expect(snapshot.stockMovements.find((row) => row.saleId === saleId)).toMatchObject({
        kind: 'commande',
        active: false,
        deactivatedBy: 'delivered',
      })
    })
  })

  it('marks the bed delivered from the vendeur ticket too', async () => {
    const saleId = await seedBedSale()
    render(
      <I18nProvider language="fr">
        <SaleDetailSheet open saleId={saleId} onClose={() => undefined} mode="vendeur" />
      </I18nProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: fr('journal.markDelivered') }))

    await waitFor(async () => {
      const snapshot = await loadSnapshot()
      expect(snapshot.sales.find((sale) => sale.id === saleId)?.orderState).toBe('delivered')
      expect(snapshot.stockMovements.find((row) => row.saleId === saleId)).toMatchObject({
        active: false,
        deactivatedBy: 'delivered',
      })
    })
  })

  it('keeps the action visible on a cash bed sale that carries no order state', async () => {
    const saleId = await seedBedSale()
    // A cash bed sale has `orderState: null` on legacy rows: the live pending
    // order is what enables the delivery action.
    await useAppStore.getState().updateSale(saleId, { orderState: null })
    renderSheet(saleId)

    expect(
      await screen.findByRole('button', { name: fr('journal.markDelivered') }),
    ).toBeInTheDocument()
  })
})
