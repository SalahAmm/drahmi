import 'fake-indexeddb/auto'

import { cleanup, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { formatNumber, isolateMoney } from '@/domain/money'
import { optionSnapshotOf } from '@/domain/options'
import type { NewSaleInput, NewSaleLineInput, Product, Variant } from '@/domain/types'
import { I18nProvider, translate, type I18nKey } from '@/i18n'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { StockScreen } from './StockScreen'

/**
 * V4 regression: the whole colour/shade chain on the real repository.
 *
 * One model, several shades, one sale per shade (one physical, one bed), a
 * per-shade count, a cancellation, a mistake-restore and a delivery. The stock
 * screen must keep each shade on its own line: the same model's shades must
 * never share a quantity, a pending queue or a buyer, and the physical hero must
 * never absorb a bed. Everything runs through IndexedDB and the store actions —
 * no hand-patched store state — so a drift between repo, projection and UI is
 * caught here (SPEC §7.15).
 */

const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

// Base UI's drawer needs a real layout engine; the shelf is the subject.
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

const fr = (key: I18nKey, vars?: Record<string, string | number>): string =>
  translate('fr', key, vars)

/** Quantities carry bidi isolates; compare what a human sees. */
function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}

function quantity(value: number): string {
  return isolateMoney(formatNumber(value))
}

const PRODUCT: Product = {
  id: 'product-niva',
  nameFr: 'Lit Niva',
  nameAr: 'سرير نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function variant(
  id: string,
  sizeLabel: string,
  option: {
    availability: Variant['availability']
    family: string
    label: string
    hex: string
  },
  sortOrder: number,
): Variant {
  return {
    id,
    productId: PRODUCT.id,
    sizeLabel,
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability: option.availability,
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
    optionFamily: option.family,
    optionFamilyAr: null,
    optionLabel: option.label,
    optionLabelAr: null,
    optionHex: option.hex,
  }
}

// 160×200 — two physical shades. 180×200 — two made-to-order shades.
const SABLE = variant(
  'v-sable',
  '160×200',
  { availability: 'stock', family: 'Beige', label: 'Sable', hex: '#D8C3A5' },
  0,
)
const LIN = variant(
  'v-lin',
  '160×200',
  { availability: 'stock', family: 'Beige', label: 'Lin', hex: '#CBB79E' },
  1,
)
const NUIT = variant(
  'v-nuit',
  '180×200',
  { availability: 'commande', family: 'Bleu', label: 'Nuit', hex: '#1F3A5F' },
  2,
)
const CIEL = variant(
  'v-ciel',
  '180×200',
  { availability: 'commande', family: 'Bleu', label: 'Ciel', hex: '#9FC5E8' },
  3,
)

const VARIANTS = [SABLE, LIN, NUIT, CIEL]

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'outbox',
      'settings',
      'stockMovements',
      'linkedStock',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

async function seedCatalogue(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants'], 'readwrite')
  tx.objectStore('products').put(PRODUCT)
  for (const row of VARIANTS) tx.objectStore('variants').put(row)
  await tx.done
}

async function resetStores(): Promise<void> {
  const snapshot = await loadSnapshot()
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    ...snapshot,
    ready: true,
    loadError: null,
    adapterKind: 'local',
    unlocked: true,
    adminUntil: null,
    syncError: null,
    syncing: false,
    linkedStock: [],
    stockSyncedAt: null,
  })
  useLinkedShopStore.setState({
    link: null,
    snapshot: null,
    loading: false,
    stale: false,
    error: false,
    discovered: true,
  })
}

function saleLineInput(row: Variant): NewSaleLineInput {
  return {
    productId: PRODUCT.id,
    variantId: row.id,
    nameFr: PRODUCT.nameFr,
    nameAr: PRODUCT.nameAr,
    emblem: PRODUCT.emblem,
    sizeLabel: row.sizeLabel,
    unitPriceDa: row.sellPriceDa,
    discountDa: 0,
    costDa: row.costPriceDa,
    qty: 1,
    categoryId: 'lits',
    stockId: 'stock1',
    ...optionSnapshotOf(row),
  }
}

function saleInput(row: Variant, clientName: string | null = null): NewSaleInput {
  const lines = [saleLineInput(row)]
  const total = lines.reduce((sum, line) => sum + line.unitPriceDa * line.qty, 0)
  return {
    lines,
    clientName,
    clientPhone: clientName ? '0550 11 22 33' : null,
    note: null,
    // A made-to-order line is a pending order from the moment it is sold.
    orderState: row.availability === 'commande' ? 'ordered' : null,
    deliveryDate: null,
    paymentDa: total,
    paymentKind: 'total',
  }
}

function renderStock() {
  return render(
    <I18nProvider language="fr">
      <StockScreen />
    </I18nProvider>,
  )
}

function stockRow(productId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-stock-row="${productId}"]`)
  if (!row) throw new Error(`Row ${productId} not rendered`)
  return row
}

function shadeRows(productId: string): HTMLElement[] {
  return Array.from(stockRow(productId).querySelectorAll<HTMLElement>('[data-stock-shade]'))
}

function shadeQuantities(productId: string): (string | null)[] {
  return shadeRows(productId).map((element) => element.getAttribute('data-stock-quantity'))
}

function shadeShades(productId: string): (string | null)[] {
  return shadeRows(productId).map((element) => element.getAttribute('data-stock-shade'))
}

function sizePill(productId: string, sizeLabel: string): HTMLElement {
  const pill = stockRow(productId).querySelector<HTMLElement>(`[data-stock-size="${sizeLabel}"]`)
  if (!pill) throw new Error(`Size pill ${sizeLabel} not rendered`)
  return pill
}

/** The reserve summary is the screen's only `section`. */
function summaryCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>('section')
  if (!card) throw new Error('Summary card not rendered')
  return card
}

function summaryText(): string {
  return plain(summaryCard().textContent ?? '')
}

type User = ReturnType<typeof userEvent.setup>

async function openShelf(user: User, sizeLabel: string): Promise<void> {
  const row = stockRow(PRODUCT.id)
  await user.click(within(row).getByRole('button', { name: PRODUCT.nameFr }))
  await user.click(sizePill(PRODUCT.id, sizeLabel))
}

beforeEach(async () => {
  toastAdd.mockClear()
  await clearDatabase()
  await seedCatalogue()
  await resetStores()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('V4 stock regression — a sale and a cancellation stay on their shade', () => {
  it('counts, sells, cancels and restores per shade, never per model', async () => {
    const store = useAppStore.getState()
    await store.countStock({ variantId: SABLE.id, stockId: 'stock1', countedQty: 3 })
    await store.countStock({ variantId: LIN.id, stockId: 'stock1', countedQty: 2 })

    const saleSable = await useAppStore.getState().createSale(saleInput(SABLE))
    const saleLin = await useAppStore.getState().createSale(saleInput(LIN))

    const user = userEvent.setup()
    renderStock()
    await openShelf(user, '160×200')

    // The two shades are two independent cells: 3 − 1 and 2 − 1.
    expect(shadeShades(PRODUCT.id)).toEqual(['Sable', 'Lin'])
    expect(shadeQuantities(PRODUCT.id)).toEqual(['2', '1'])
    expect(sizePill(PRODUCT.id, '160×200')).toHaveAttribute('data-stock-size-total', '3')
    // The physical hero sums the counted physical cells only.
    expect(summaryText()).toContain(formatNumber(3))

    // One refunded sale puts its own piece back, not the model's.
    await useAppStore.getState().cancelSale(saleLin, 0, 'Retour client')
    await waitFor(() => expect(shadeQuantities(PRODUCT.id)).toEqual(['2', '2']))
    expect(sizePill(PRODUCT.id, '160×200')).toHaveAttribute('data-stock-size-total', '4')

    // A mistaken sale is voided traceably, then restored: same shade, both ways.
    await useAppStore.getState().voidMistakenSale(saleSable)
    await waitFor(() => expect(shadeQuantities(PRODUCT.id)).toEqual(['3', '2']))
    await useAppStore.getState().restoreVoidedSale(saleSable)
    await waitFor(() => expect(shadeQuantities(PRODUCT.id)).toEqual(['2', '2']))

    // Nothing leaked from the shades to the model: 2 + 2 pieces, in stock only.
    expect(summaryText()).toContain(formatNumber(4))
    expect(plain(sizePill(PRODUCT.id, '160×200').textContent ?? '')).toContain(formatNumber(4))
  })
})

describe('V4 stock regression — pending beds per shade', () => {
  it('keeps each bed shade queue, count and delivery separate', async () => {
    // Two physical pieces elsewhere: the hero is theirs, not the beds'.
    await useAppStore
      .getState()
      .countStock({ variantId: SABLE.id, stockId: 'stock1', countedQty: 2 })
    // Two pending beds, two shades, two buyers.
    await useAppStore.getState().createSale(saleInput(NUIT, 'Ali'))
    await useAppStore.getState().createSale(saleInput(CIEL, 'Kenza'))

    const user = userEvent.setup()
    renderStock()

    // Both pending orders feed the neutral pill, never the physical hero.
    expect(summaryText()).toContain(plain(fr('stock.onOrderTotal', { n: quantity(2) })))
    // The hero reads 2 pieces — the beds never inflate it to 4. (A bare "4"
    // also appears in the progress line, so assert on the hero number+unit.)
    expect(summaryText()).toContain(formatNumber(2) + plain(fr('stock.pieces')))
    expect(summaryText()).not.toContain(formatNumber(4) + plain(fr('stock.pieces')))

    await openShelf(user, '180×200')
    expect(shadeShades(PRODUCT.id)).toEqual(['Nuit', 'Ciel'])
    // ADR 0013: a bed's order number is always shown (1 named order per shade),
    // counted or not — never the old numberless "En commande" placeholder.
    expect(shadeQuantities(PRODUCT.id)).toEqual(['1', '1'])
    expect(plain(stockRow(PRODUCT.id).textContent ?? '')).toContain(
      plain(fr('stock.onOrder', { n: quantity(1) })),
    )

    // Counting one bed shade counts that shade only.
    await useAppStore
      .getState()
      .countStock({ variantId: NUIT.id, stockId: 'stock1', countedQty: 1 })
    await waitFor(() => expect(shadeQuantities(PRODUCT.id)).toEqual(['1', '1']))
    expect(plain(stockRow(PRODUCT.id).textContent ?? '')).toContain(
      plain(fr('stock.onOrder', { n: quantity(1) })),
    )

    // Delivering one order releases that shade only: the other bed stays pending.
    const snapshot = await loadSnapshot()
    const cielSale = snapshot.sales.find((sale) => sale.clientName === 'Kenza')
    if (!cielSale) throw new Error('Vente du lit Ciel introuvable')
    await useAppStore.getState().markSaleDelivered(cielSale.id)
    await waitFor(() =>
      expect(summaryText()).toContain(plain(fr('stock.onOrderTotal', { n: quantity(1) }))),
    )
    // The delivered shade's queue is empty: an honest 0 (ADR 0013).
    expect(shadeQuantities(PRODUCT.id)).toEqual(['1', '0'])

    // Cancelling the other order empties the work queue; the physical hero is
    // untouched by either bed movement.
    const nuitSale = (await loadSnapshot()).sales.find((sale) => sale.clientName === 'Ali')
    if (!nuitSale) throw new Error('Vente du lit Nuit introuvable')
    await useAppStore.getState().cancelSale(nuitSale.id, 0, 'Annulation client')
    await waitFor(() => expect(shadeQuantities(PRODUCT.id)).toEqual(['0', '0']))
    expect(summaryText()).not.toContain(plain(fr('stock.onOrderTotal', { n: quantity(1) })))
    expect(summaryText()).toContain(formatNumber(2))
  })
})
