import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatNumber, isolateMoney } from '@/domain/money'
import type { Product, Sale, SaleLine, StockMovement, Variant } from '@/domain/types'
import { I18nProvider, translate, type I18nKey } from '@/i18n'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { SaleSheet } from '@/features/sell/SaleSheet'

import { StockScreen } from './StockScreen'

/**
 * V3 adversarial regressions found by the bug-ui-logic audit.
 *
 * The contract (SPEC-V3) says a bed cell is a work queue: its count is the
 * unnamed starting count and it may be **negative** in the ledger (typed count
 * minus the named orders known at the time). The stock sheet must never read
 * that internal value back as an absolute « Inventaire −1 »: an operator who
 * typed 0 must see the « sans nom (comptage initial) » wording, shared with the
 * buyer list, or the two surfaces disagree.
 */

const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

// Base UI's drawer needs a real layout engine; the sheet logic is the target.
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

/** Amounts/quantities carry bidi isolates; compare what a human sees. */
function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}

function quantity(value: number): string {
  return isolateMoney(formatNumber(value))
}

function textIs(expected: string): (content: string) => boolean {
  const target = plain(expected)
  return (content) => plain(content) === target
}

const PRODUCT_MATELAS: Product = {
  id: 'product-matelas',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const PRODUCT_LITS: Product = {
  id: 'product-lits',
  nameFr: 'Lit Niva',
  nameAr: 'سرير نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function variant(
  id: string,
  productId: string,
  sizeLabel: string,
  availability: Variant['availability'],
): Variant {
  return {
    id,
    productId,
    sizeLabel,
    sellPriceDa: 87_000,
    costPriceDa: null,
    availability,
    isDefault: true,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const V_STOCK = variant('v-stock', PRODUCT_MATELAS.id, '160×190', 'stock')
const V_ORDER = variant('v-order', PRODUCT_LITS.id, '160×200', 'commande')
const PRODUCTS = [PRODUCT_MATELAS, PRODUCT_LITS]
const VARIANTS = [V_STOCK, V_ORDER]

const BED_SALE: Sale = {
  id: 'sale-bed',
  createdAt: '2026-01-02T09:00:00.000Z',
  businessDate: '2026-01-02',
  clientName: 'Ali',
  clientPhone: '0550 11 22 33',
  note: null,
  orderState: 'ordered',
  deliveryDate: null,
  canceledAt: null,
  cancelReason: null,
  updatedAt: '2026-01-02T09:00:00.000Z',
}

const BED_LINE: SaleLine = {
  id: 'line-bed',
  saleId: BED_SALE.id,
  productId: PRODUCT_LITS.id,
  variantId: V_ORDER.id,
  nameFr: PRODUCT_LITS.nameFr,
  nameAr: PRODUCT_LITS.nameAr,
  emblem: 'lit',
  sizeLabel: V_ORDER.sizeLabel,
  unitPriceDa: 87_000,
  discountDa: 0,
  costDa: null,
  qty: 1,
  categoryId: 'lits',
}

let sequence = 0

function movement(patch: Partial<StockMovement> & { variantId: string; deltaQty: number }) {
  sequence += 1
  return {
    id: `movement-${sequence}`,
    stockId: 'stock1' as const,
    kind: 'inventaire' as StockMovement['kind'],
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    createdAt: `2026-01-02T10:00:${String(sequence).padStart(2, '0')}.000Z`,
    businessDate: '2026-01-02',
    ...patch,
    variantId: patch.variantId,
    deltaQty: patch.deltaQty,
  } satisfies StockMovement
}

/** The live pending order the cell holds: a named bed sold to Ali. */
function bedOrderRow(): StockMovement {
  return movement({
    variantId: V_ORDER.id,
    kind: 'commande',
    deltaQty: 1,
    saleId: BED_SALE.id,
    saleLineId: BED_LINE.id,
    createdAt: '2026-01-02T09:00:00.000Z',
  })
}

function resetStores(
  stockMovements: StockMovement[] = [],
  sales: Sale[] = [],
  lines: SaleLine[] = [],
): void {
  const initial = useAppStore.getInitialState()
  useAppStore.setState({
    ...initial,
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: PRODUCTS,
    variants: VARIANTS,
    sales,
    lines,
    stockMovements,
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

/** Opens the item sheet of the model's only size, on its orders pill when it has one. */
async function openSheet(productId: string): Promise<User> {
  const user = userEvent.setup()
  const card = stockRow(productId)
  const pill =
    card.querySelector<HTMLElement>('[data-stock-pill="orders"]') ??
    card.querySelector<HTMLElement>('[data-stock-pill="shelf"]')
  if (!pill) throw new Error(`Size pill of ${productId} missing`)
  await user.click(pill)
  return user
}

type User = ReturnType<typeof userEvent.setup>

/** History lives in the collapsed Détails section (ADR 0015). */
async function openDetails(user: User): Promise<void> {
  await user.click(screen.getByRole('button', { name: new RegExp(fr('stock.details')) }))
}

beforeEach(() => {
  toastAdd.mockClear()
  sequence = 0
  localStorage.clear()
  resetStores()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetStores()
})

describe('bed cell: the count row is the unnamed share, never an absolute count', () => {
  it('renders a negative stored baseline as « 0 sans nom », never « Inventaire −1 »', async () => {
    // The operator typed 0 while one named order was already pending: the repo
    // stores `0 − 1 = −1` as the unnamed baseline. The sheet must not present
    // that internal value as a count.
    resetStores(
      [movement({ variantId: V_ORDER.id, deltaQty: -1 }), bedOrderRow()],
      [BED_SALE],
      [BED_LINE],
    )
    renderStock()
    const user = await openSheet(PRODUCT_LITS.id)
    await openDetails(user)

    // The history row explains what it stores, in the buyer list's own words,
    // and never prints the negative internal number.
    const inventoryLabel = screen.getByText(fr('stock.inventory'))
    const row = inventoryLabel.closest('li')
    if (!row) throw new Error('Inventory history row missing')
    const rowText = plain(row.textContent ?? '')
    expect(rowText).toContain(plain(fr('stock.orderBaseline', { n: quantity(0) })))
    expect(rowText).not.toContain('−1')
    // No duplicated reconciliation line: the buyer list shows none (0 unnamed).
    expect(screen.queryByText(textIs(fr('stock.orderBaseline', { n: quantity(0) })))).toBeNull()
    // The named order is still visible: the operator sees the contradiction.
    expect(screen.getByText('Ali')).toBeInTheDocument()
  })

  it('labels a positive stored baseline as the unnamed share, not as the typed count', async () => {
    // Typed 3 with one named order pending: the ledger holds 2. Reading it as
    // « Inventaire 2 » would look like the app lost a bed.
    resetStores(
      [movement({ variantId: V_ORDER.id, deltaQty: 2 }), bedOrderRow()],
      [BED_SALE],
      [BED_LINE],
    )
    renderStock()
    const user = await openSheet(PRODUCT_LITS.id)
    await openDetails(user)

    // Buyer list: the unique exact reconciliation line, still the unnamed share.
    expect(
      screen.getByText(textIs(fr('stock.orderBaseline', { n: quantity(2) }))),
    ).toBeInTheDocument()
    // The count row carries the same meaning in its sub-line, not an absolute 2.
    const inventoryLabel = screen.getByText(fr('stock.inventory'))
    const row = inventoryLabel.closest('li')
    if (!row) throw new Error('Inventory history row missing')
    expect(plain(row.textContent ?? '')).toContain(
      plain(fr('stock.orderBaseline', { n: quantity(2) })),
    )
  })

  it('keeps the absolute counted number in a mattress history row', async () => {
    resetStores([movement({ variantId: V_STOCK.id, deltaQty: 7 })])
    renderStock()
    const user = await openSheet(PRODUCT_MATELAS.id)
    await openDetails(user)

    const inventoryLabel = await screen.findByText(fr('stock.inventory'))
    const row = inventoryLabel.closest('li')
    if (!row) throw new Error('Inventory history row missing')
    expect(plain(row.textContent ?? '')).toContain(formatNumber(7))
  })
})

describe('sale sheet buyer card', () => {
  function renderBedSale(): void {
    render(
      <I18nProvider language="fr">
        <SaleSheet open productId={PRODUCT_LITS.id} custom={false} onClose={() => {}} lang="fr" />
      </I18nProvider>,
    )
  }

  it('shows the buyer fields once in Avance mode on a bed, never twice', async () => {
    const user = userEvent.setup()
    renderBedSale()

    // A bed already asks for the buyer in cash mode.
    expect(screen.getAllByLabelText(/Nom du client/)).toHaveLength(1)
    expect(screen.getAllByLabelText(/^Téléphone/)).toHaveLength(1)

    // Switching to Avance must not add a second card.
    await user.click(screen.getByRole('button', { name: fr('sheet.avance') }))
    await waitFor(() => expect(screen.getAllByLabelText(/Nom du client/)).toHaveLength(1))
    expect(screen.getAllByLabelText(/^Téléphone/)).toHaveLength(1)
  })

  it('shows no buyer card for a mattress sold in cash', () => {
    resetStores()
    render(
      <I18nProvider language="fr">
        <SaleSheet
          open
          productId={PRODUCT_MATELAS.id}
          custom={false}
          onClose={() => {}}
          lang="fr"
        />
      </I18nProvider>,
    )

    expect(screen.queryByLabelText(/Nom du client/)).toBeNull()
    expect(screen.queryByLabelText(/^Téléphone/)).toBeNull()
  })
})
