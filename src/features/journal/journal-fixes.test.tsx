import 'fake-indexeddb/auto'

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toastManager } from '@/components/ui/toast'
import { getDb } from '@/data/db'
import { createSale, loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatDa } from '@/domain/money'
import { optionSnapshotOf } from '@/domain/options'
import type { NewSaleInput, Product, SaleLine, Variant } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SaleDetailSheet } from './JournalSheets'

const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]): string =>
  translate('fr', key, vars)

// The toasts are asserted (success never announced on failure); the sheet
// behaviour is what this file tests.
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: vi.fn() },
}))

const ISO = '2026-01-01T00:00:00.000Z'

const product: Product = {
  id: 'product-fix',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: ISO,
  updatedAt: ISO,
}

const bedProduct: Product = {
  id: 'product-bed',
  nameFr: 'Lit Niva',
  nameAr: 'سرير نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 0,
  createdAt: ISO,
  updatedAt: ISO,
}

function variant(
  id: string,
  sizeLabel: string,
  sellPriceDa: number,
  sortOrder: number,
  options: {
    availability?: Variant['availability']
    costPriceDa?: number
    productId?: string
  } = {},
): Variant {
  return {
    id,
    productId: options.productId ?? product.id,
    sizeLabel,
    sellPriceDa,
    costPriceDa: options.costPriceDa ?? 28_000,
    availability: options.availability ?? 'stock',
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: ISO,
  }
}

function saleInput(overrides: Partial<NewSaleInput> = {}): NewSaleInput {
  return {
    lines: [],
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: 0,
    paymentKind: 'total',
    ...overrides,
  }
}

async function putCatalogue(products: Product[], variants: Variant[]): Promise<void> {
  const db = await getDb()
  for (const item of products) await db.put('products', item)
  for (const item of variants) await db.put('variants', item)
  // The sheet reads the catalogue from the store: a target variant written
  // straight to IndexedDB must be visible before rendering.
  await useAppStore.getState().refresh()
}

interface SeedSaleInput {
  productRow?: Product
  variantRow: Variant
  unitPriceDa?: number
  discountDa?: number
  qty?: number
  paidDa?: number
  stockId?: 'stock1' | 'stock2' | null
  orderState?: NewSaleInput['orderState']
  deliveryDate?: string | null
  note?: string | null
}

/**
 * Stores a real sale through the repository, so the exchange works on the same
 * rows the application writes (line, payments and stock impact).
 */
async function seedSale(input: SeedSaleInput): Promise<{ saleId: string; lineId: string }> {
  const productRow = input.productRow ?? product
  await putCatalogue([productRow], [input.variantRow])
  const unitPriceDa = input.unitPriceDa ?? input.variantRow.sellPriceDa
  const discountDa = input.discountDa ?? 0
  const qty = input.qty ?? 1
  const line = {
    productId: productRow.id,
    variantId: input.variantRow.id,
    nameFr: productRow.nameFr,
    nameAr: productRow.nameAr,
    emblem: productRow.emblem,
    sizeLabel: input.variantRow.sizeLabel,
    unitPriceDa,
    discountDa,
    costDa: input.variantRow.costPriceDa,
    qty,
    categoryId: productRow.family,
    stockId:
      input.stockId === undefined
        ? input.variantRow.availability === 'stock'
          ? 'stock1'
          : null
        : input.stockId,
    ...optionSnapshotOf(input.variantRow),
  }
  const saleId = await createSale(
    saleInput({
      lines: [line],
      paymentDa: input.paidDa ?? unitPriceDa * qty - discountDa,
      paymentKind: 'total',
      orderState: input.orderState ?? null,
      deliveryDate: input.deliveryDate ?? null,
      note: input.note ?? null,
    }),
    DEFAULT_SETTINGS,
  )
  await useAppStore.getState().refresh()
  const snapshot = await loadSnapshot()
  const storedLine = snapshot.lines.find((item) => item.saleId === saleId)
  if (!storedLine) throw new Error('Sale line missing')
  return { saleId, lineId: storedLine.id }
}

function renderSheet(saleId: string) {
  return render(
    <I18nProvider language="fr">
      <SaleDetailSheet open saleId={saleId} onClose={() => undefined} />
    </I18nProvider>,
  )
}

function exchangeConfirm(): HTMLButtonElement {
  const button = document.querySelector('[data-exchange-confirm]')
  if (!(button instanceof HTMLButtonElement)) throw new Error('Exchange confirm button missing')
  return button
}

async function clickHook(selector: string): Promise<void> {
  await waitFor(() => expect(document.querySelector(selector)).not.toBeNull())
  const target = document.querySelector(selector)
  if (!target) throw new Error(`Missing hook: ${selector}`)
  fireEvent.click(target)
}

/** Opens the exchange panel and selects a size / shade through the QA hooks. */
async function chooseExchange(selector: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: fr('journal.exchange') }))
  await clickHook(selector)
}

async function waitForTrace(saleId: string): Promise<string> {
  await waitFor(() => {
    const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
    expect(sale?.note ?? '').toContain('Échange')
  })
  const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
  return sale?.note ?? ''
}

function movementsOf(items: Awaited<ReturnType<typeof loadSnapshot>>, saleId: string) {
  return items.movements.filter((movement) => movement.saleId === saleId)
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
    stockMovements: [],
    linkedStock: [],
    stockSyncedAt: null,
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

// The real store actions, restored after the failure tests replace them.
const storeActions = useAppStore.getState()

beforeEach(async () => {
  const db = await getDb()
  for (const store of [
    'sales',
    'lines',
    'payments',
    'movements',
    'closings',
    'outbox',
    'stockMovements',
    'linkedStock',
    'products',
    'variants',
  ] as const) {
    await db.clear(store)
  }
  localStorage.clear()
  resetStore()
  vi.mocked(toastManager.add).mockClear()
})

afterEach(() => {
  useAppStore.setState({
    updateLine: storeActions.updateLine,
    updateSale: storeActions.updateSale,
    addMovement: storeActions.addMovement,
    addPayment: storeActions.addPayment,
    cancelSale: storeActions.cancelSale,
  })
  cleanup()
})

describe('J1 — a refund never returns the exchange difference twice', () => {
  it('refunds only the cash still owed after a cheaper exchange, and announces it', async () => {
    const v160 = variant('v-160', '160×190', 45_000, 0)
    const v180 = variant('v-180', '180×200', 38_000, 1)
    const { saleId } = await seedSale({ variantRow: v160, paidDa: 45_000 })
    await putCatalogue([product], [v180])

    renderSheet(saleId)
    await chooseExchange('[data-exchange-size="180×200"]')
    fireEvent.click(exchangeConfirm())
    await waitForTrace(saleId)

    let snapshot = await loadSnapshot()
    const exchangeRefunds = movementsOf(snapshot, saleId)
    expect(exchangeRefunds).toHaveLength(1)
    expect(exchangeRefunds[0]).toMatchObject({ category: 'remboursement', amountDa: 7_000 })
    expect(snapshot.lines.find((line) => line.saleId === saleId)).toMatchObject({
      unitPriceDa: 38_000,
    })

    // The refund panel must announce what is still owed back (38 000), never
    // the original 45 000 the exchange already returned 7 000 of.
    fireEvent.click(await screen.findByRole('button', { name: fr('journal.refund') }))
    const hint = document.querySelector('[data-refund-hint]')
    expect(hint?.textContent).toContain(formatDa(38_000))
    expect(hint?.textContent).not.toContain(formatDa(45_000))

    fireEvent.click(screen.getByRole('button', { name: fr('journal.reasonDimension') }))
    fireEvent.click(screen.getByRole('button', { name: fr('journal.refundAndCancel') }))

    await waitFor(async () => {
      snapshot = await loadSnapshot()
      expect(snapshot.sales.find((sale) => sale.id === saleId)?.cancelKind).toBe('refund')
    })

    const refunds = movementsOf(snapshot, saleId)
    expect(refunds).toHaveLength(2)
    expect(refunds.reduce((sum, movement) => sum + movement.amountDa, 0)).toBe(45_000)
    expect(refunds.map((movement) => movement.amountDa).sort((a, b) => a - b)).toEqual([
      7_000, 38_000,
    ])
  })

  it('returns the new difference on a second cheaper exchange, not the paid amount again', async () => {
    const v160 = variant('v-160', '160×190', 45_000, 0)
    const v180 = variant('v-180', '180×200', 38_000, 1)
    const v150 = variant('v-150', '150×190', 35_000, 2)
    const { saleId } = await seedSale({ variantRow: v160, paidDa: 45_000 })
    await putCatalogue([product], [v180, v150])

    renderSheet(saleId)

    // First exchange: 45 000 → 38 000, 7 000 handed back.
    await chooseExchange('[data-exchange-size="180×200"]')
    fireEvent.click(exchangeConfirm())
    await waitForTrace(saleId)

    // Second exchange: 38 000 → 35 000, only 3 000 more is owed, not 10 000.
    await chooseExchange('[data-exchange-size="150×190"]')
    fireEvent.click(exchangeConfirm())
    await waitFor(async () => {
      const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
      expect(sale?.note?.match(/Échange/g)?.length).toBe(2)
    })

    const snapshot = await loadSnapshot()
    const refunds = movementsOf(snapshot, saleId)
    expect(refunds.map((movement) => movement.amountDa).sort((a, b) => a - b)).toEqual([
      3_000, 7_000,
    ])
    expect(snapshot.lines.find((line) => line.saleId === saleId)?.unitPriceDa).toBe(35_000)
  })
})

describe('J2 — an exchange never invents a payment for the erased discount', () => {
  it('leaves the paid amount untouched and lets the operator collect the reste', async () => {
    const v160 = variant('v-160', '160×190', 40_000, 0)
    const v180 = variant('v-180', '180×200', 40_000, 1)
    // 2 000 DA negotiated off, so the customer really paid 38 000.
    const { saleId } = await seedSale({
      variantRow: v160,
      unitPriceDa: 40_000,
      discountDa: 2_000,
      paidDa: 38_000,
    })
    await putCatalogue([product], [v180])

    renderSheet(saleId)
    await chooseExchange('[data-exchange-size="180×200"]')
    fireEvent.click(exchangeConfirm())
    await waitForTrace(saleId)

    const snapshot = await loadSnapshot()
    // The exchange erased the negotiated discount, so the list total is 40 000;
    // the drawer only ever received 38 000. No 2 000 "reste" payment is written.
    expect(snapshot.lines.find((line) => line.saleId === saleId)).toMatchObject({
      unitPriceDa: 40_000,
      discountDa: 0,
    })
    const salePayments = snapshot.payments.filter((payment) => payment.saleId === saleId)
    expect(salePayments).toHaveLength(1)
    expect(salePayments[0]).toMatchObject({ amountDa: 38_000, kind: 'total' })
    expect(movementsOf(snapshot, saleId)).toHaveLength(0)

    // A real reste appears, collected through the existing flow.
    expect(
      await screen.findByRole('button', { name: new RegExp(fr('journal.collectReste')) }),
    ).toBeInTheDocument()
  })
})

describe('J3 — the ticket stops being a Commande when no pending order remains', () => {
  it('clears orderState and deliveryDate on a commande → stock exchange', async () => {
    const orderVariant = variant('v-order', 'Sur mesure', 52_000, 0, {
      availability: 'commande',
      costPriceDa: 38_000,
      productId: bedProduct.id,
    })
    const stockVariant = variant('v-stock', '180×200', 48_000, 1, {
      availability: 'stock',
      costPriceDa: 35_000,
      productId: bedProduct.id,
    })
    const { saleId, lineId } = await seedSale({
      productRow: bedProduct,
      variantRow: orderVariant,
      stockId: 'stock1',
      orderState: 'ordered',
      deliveryDate: '2026-12-20',
      paidDa: 52_000,
    })
    await putCatalogue([bedProduct], [stockVariant])

    renderSheet(saleId)
    expect(await screen.findByText(fr('journal.order'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('journal.markDelivered') })).toBeInTheDocument()

    await chooseExchange('[data-exchange-size="180×200"]')
    fireEvent.click(exchangeConfirm())
    await waitForTrace(saleId)

    const snapshot = await loadSnapshot()
    const sale = snapshot.sales.find((item) => item.id === saleId)
    expect(sale?.orderState).toBeNull()
    expect(sale?.deliveryDate).toBeNull()
    expect(snapshot.stockMovements.find((movement) => movement.id === lineId)).toMatchObject({
      kind: 'vente',
      deltaQty: -1,
      active: true,
    })

    // No « Commande » chip and no delivery action on a plain sale.
    expect(screen.queryByText(fr('journal.order'))).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: fr('journal.markDelivered') }),
    ).not.toBeInTheDocument()
  })
})

describe('J5/J6 — exchange money is a line net, labelled Écart', () => {
  it('multiplies the new unit price by the quantity and refunds the real difference', async () => {
    const v160 = variant('v-160', '160×190', 38_000, 0)
    const v180 = variant('v-180', '180×200', 30_000, 1)
    // A legacy/imported row with two units: the exchange moves the whole line.
    const { saleId, lineId } = await seedSale({
      variantRow: v160,
      qty: 2,
      paidDa: 76_000,
    })
    await putCatalogue([product], [v180])

    renderSheet(saleId)
    await chooseExchange('[data-exchange-size="180×200"]')

    const delta = document.querySelector('[data-exchange-delta]')
    expect(delta?.textContent).toContain(fr('journal.ecart'))
    expect(delta?.textContent).not.toContain(fr('journal.reste'))
    expect(delta?.textContent).toContain(formatDa(16_000))

    fireEvent.click(exchangeConfirm())
    await waitForTrace(saleId)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines.find((line) => line.id === lineId)).toMatchObject({
      unitPriceDa: 30_000,
      qty: 2,
    })
    // 2 × 38 000 paid for 2 × 30 000: the real refund is 16 000, not 46 000.
    const refunds = movementsOf(snapshot, saleId)
    expect(refunds).toHaveLength(1)
    expect(refunds[0]).toMatchObject({ category: 'remboursement', amountDa: 16_000 })
    expect(snapshot.stockMovements.find((movement) => movement.id === lineId)).toMatchObject({
      deltaQty: -2,
      active: true,
    })
  })
})

describe('J7 — the exchange trace is displayed once, muted', () => {
  it('renders the sale note and skips an empty one', async () => {
    const v160 = variant('v-160', '160×190', 38_000, 0)
    const withNote = await seedSale({ variantRow: v160, note: 'Note du comptoir' })
    const { unmount } = renderSheet(withNote.saleId)
    const block = await waitFor(() => {
      const node = document.querySelector('[data-sale-note]')
      expect(node).not.toBeNull()
      return node
    })
    expect(block?.textContent).toBe('Note du comptoir')
    expect(document.querySelectorAll('[data-sale-note]')).toHaveLength(1)
    unmount()

    const withoutNote = await seedSale({ variantRow: v160 })
    renderSheet(withoutNote.saleId)
    await screen.findByText(fr('journal.lines'))
    expect(document.querySelector('[data-sale-note]')).toBeNull()
  })
})

describe('J8 — a free sale shows no empty variant line', () => {
  it('does not render the variant label for a custom line', async () => {
    const saleId = await createSale(
      saleInput({
        lines: [
          {
            productId: null,
            variantId: null,
            nameFr: 'Vente libre',
            nameAr: 'بيع حر',
            emblem: 'custom',
            sizeLabel: '',
            unitPriceDa: 5_000,
            discountDa: 0,
            costDa: null,
            qty: 1,
            categoryId: 'autre',
          },
        ],
        paymentDa: 5_000,
        paymentKind: 'total',
      }),
      DEFAULT_SETTINGS,
    )
    await useAppStore.getState().refresh()

    renderSheet(saleId)

    // The name appears twice (sheet title and line): the point is that the
    // variant label paragraph is not rendered at all.
    expect((await screen.findAllByText('Vente libre')).length).toBeGreaterThan(0)
    expect(document.querySelector('[data-line-variant]')).toBeNull()
  })

  it('still shows the label of a sized ticket', async () => {
    const v160 = variant('v-160', '160×190', 38_000, 0)
    const { saleId } = await seedSale({ variantRow: v160 })

    renderSheet(saleId)

    const label = await waitFor(() => {
      const node = document.querySelector('[data-line-variant]')
      expect(node).not.toBeNull()
      return node
    })
    expect(label?.textContent).toContain('160×190')
  })
})

describe('J9 — a failed exchange never leaves the sheet dead or falsely successful', () => {
  it('resets busy, shows an error toast and blocks no write when the first write fails', async () => {
    const v160 = variant('v-160', '160×190', 38_000, 0)
    const v180 = variant('v-180', '180×200', 40_000, 1)
    const { saleId } = await seedSale({ variantRow: v160 })
    await putCatalogue([product], [v180])
    const failingUpdateLine = vi.fn(() => Promise.reject(new Error('quota')))
    useAppStore.setState({ updateLine: failingUpdateLine })

    renderSheet(saleId)
    await chooseExchange('[data-exchange-size="180×200"]')
    fireEvent.click(exchangeConfirm())

    await waitFor(() =>
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({ title: fr('toast.error'), type: 'error' }),
      ),
    )
    expect(toastManager.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: fr('journal.exchangeDone') }),
    )
    expect(exchangeConfirm()).toBeEnabled()

    const snapshot = await loadSnapshot()
    expect(snapshot.sales.find((sale) => sale.id === saleId)?.note).toBeNull()
    expect(movementsOf(snapshot, saleId)).toHaveLength(0)
    const line: SaleLine | undefined = snapshot.lines.find((item) => item.saleId === saleId)
    expect(line?.variantId).toBe(v160.id)
  })

  it('announces no success when a later write fails, and keeps the panel open', async () => {
    const v160 = variant('v-160', '160×190', 38_000, 0)
    const v180 = variant('v-180', '180×200', 40_000, 1)
    const { saleId } = await seedSale({ variantRow: v160 })
    await putCatalogue([product], [v180])
    const failingUpdateSale = vi.fn(() => Promise.reject(new Error('quota')))
    useAppStore.setState({ updateSale: failingUpdateSale })

    renderSheet(saleId)
    await chooseExchange('[data-exchange-size="180×200"]')
    fireEvent.click(exchangeConfirm())

    await waitFor(() =>
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({ title: fr('toast.error'), type: 'error' }),
      ),
    )
    expect(toastManager.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: fr('journal.exchangeDone') }),
    )
    // No trace claims the exchange succeeded.
    const snapshot = await loadSnapshot()
    expect(snapshot.sales.find((sale) => sale.id === saleId)?.note).toBeNull()
    expect(document.querySelector('[data-exchange-confirm]')).not.toBeNull()
  })
})
