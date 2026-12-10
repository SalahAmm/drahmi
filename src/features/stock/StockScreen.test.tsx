import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import { businessDateOf, formatDateShort, formatTime } from '@/domain/dates'
import { isolateMoney, formatNumber } from '@/domain/money'
import type {
  Product,
  Sale,
  SaleLine,
  StockMovement,
  StockMovementKind,
  Variant,
} from '@/domain/types'
import { I18nProvider, translate, type I18nKey } from '@/i18n'

import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { StockScreen } from './StockScreen'

/**
 * The Stock screen is where the owner reads the two reserves. Quantities are
 * not money, but a wrong number here makes him recount a shelf or, worse, think
 * a size is unavailable. The tests read the QA hooks the screen exposes
 * (`data-stock-tab`, `data-stock-row`, `data-stock-quantity`, `data-stock-empty`)
 * rather than DOM classes, and they drive the item sheet to its exact store
 * payloads.
 */

const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

// Base UI's drawer needs a real layout engine; the sheet logic is what this
// suite covers, so the drawer becomes a pass-through container.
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
const ar = (key: I18nKey, vars?: Record<string, string | number>): string =>
  translate('ar', key, vars)

/** Amount readouts carry bidi isolates; compare what a human sees. */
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
  pinned: true,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const PRODUCT_AUTRE: Product = {
  id: 'product-autre',
  nameFr: 'Table de chevet',
  nameAr: 'طاولة سرير',
  family: 'autre',
  emblem: 'chevet',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** A made-to-order model: its sizes never carry quantities. */
const PRODUCT_LITS: Product = {
  id: 'product-lits',
  nameFr: 'Lit Niva',
  nameAr: 'سرير نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function variant(
  id: string,
  productId: string,
  sizeLabel: string,
  availability: Variant['availability'],
  sortOrder: number,
): Variant {
  return {
    id,
    productId,
    sizeLabel,
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability,
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const V_A = variant('v-a', PRODUCT_MATELAS.id, '160×190', 'stock', 0)
const V_B = variant('v-b', PRODUCT_MATELAS.id, '180×200', 'stock', 1)
const V_ORDER = variant('v-order', PRODUCT_MATELAS.id, '200×200', 'commande', 2)
const V_ZERO = variant('v-zero', PRODUCT_MATELAS.id, '90×190', 'stock', 3)
const V_BOTH = variant('v-both', PRODUCT_MATELAS.id, '140×190', 'stock', 4)
const V_AUTRE = variant('v-autre', PRODUCT_AUTRE.id, '60×60', 'stock', 0)
const V_LITS = variant('v-lits', PRODUCT_LITS.id, '160×200', 'commande', 0)

const PRODUCTS = [PRODUCT_MATELAS, PRODUCT_AUTRE, PRODUCT_LITS]
const VARIANTS = [V_A, V_B, V_ORDER, V_ZERO, V_BOTH, V_AUTRE, V_LITS]

let sequence = 0

function movement(
  patch: Partial<StockMovement> & { variantId: string; deltaQty: number },
): StockMovement {
  sequence += 1
  return {
    id: `movement-${sequence}`,
    stockId: 'stock1',
    kind: 'inventaire' as StockMovementKind,
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    createdAt: `2026-01-02T10:00:${String(sequence).padStart(2, '0')}.000Z`,
    businessDate: '2026-01-02',
    ...patch,
    // Last, so the required keys cannot be overwritten by the caller's patch.
    variantId: patch.variantId,
    deltaQty: patch.deltaQty,
  }
}

/**
 * Stock 1: a=3 (5 counted, 1 sold), zero=0 after selling everything, both=4,
 * autre=2, b never counted.
 * Stock 2: b=2, both=3; the other three are still unknown.
 */
function ledger(): StockMovement[] {
  return [
    movement({ variantId: V_A.id, stockId: 'stock1', deltaQty: 5 }),
    movement({ variantId: V_A.id, stockId: 'stock1', deltaQty: -2, kind: 'vente' }),
    movement({ variantId: V_B.id, stockId: 'stock2', deltaQty: 2 }),
    movement({ variantId: V_ZERO.id, stockId: 'stock1', deltaQty: 3 }),
    movement({ variantId: V_ZERO.id, stockId: 'stock1', deltaQty: -3, kind: 'vente' }),
    movement({ variantId: V_BOTH.id, stockId: 'stock1', deltaQty: 4 }),
    movement({ variantId: V_BOTH.id, stockId: 'stock2', deltaQty: 3 }),
    movement({ variantId: V_AUTRE.id, stockId: 'stock1', deltaQty: 2 }),
  ]
}

function resetStores(
  stockMovements: StockMovement[] = ledger(),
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

/** A pending bed sale whose buyer the stock sheet must list. */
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

function bedLine(patch: Partial<SaleLine> = {}): SaleLine {
  return {
    id: 'line-bed',
    saleId: BED_SALE.id,
    productId: PRODUCT_MATELAS.id,
    variantId: V_ORDER.id,
    nameFr: PRODUCT_MATELAS.nameFr,
    nameAr: PRODUCT_MATELAS.nameAr,
    emblem: 'ortho',
    sizeLabel: V_ORDER.sizeLabel,
    unitPriceDa: 38_000,
    discountDa: 0,
    costDa: 28_000,
    qty: 1,
    categoryId: 'matelas',
    ...patch,
  }
}

function renderStock(language: 'fr' | 'ar' = 'fr') {
  return render(
    <I18nProvider language={language}>
      <StockScreen />
    </I18nProvider>,
  )
}

function stockRow(productId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-stock-row="${productId}"]`)
  if (!row) throw new Error(`Row ${productId} not rendered`)
  return row
}

/** The reserve summary is the screen's only `section`. */
function summaryCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>('section')
  if (!card) throw new Error('Summary card not rendered')
  return card
}

/** The quantities rendered by a model card, in catalogue order. */
function rowQuantities(productId: string): (string | null)[] {
  return Array.from(stockRow(productId).querySelectorAll('[data-stock-quantity]')).map((element) =>
    element.getAttribute('data-stock-quantity'),
  )
}

/** The `data-stock-quantity` of the chip whose size label matches. */
function chipQuantity(productId: string, sizeLabel: string): string | null {
  const chips = Array.from(stockRow(productId).querySelectorAll('[data-stock-quantity]'))
  const chip = chips.find((element) => plain(element.textContent ?? '').includes(sizeLabel))
  return chip?.getAttribute('data-stock-quantity') ?? null
}

type User = ReturnType<typeof userEvent.setup>

async function pressKey(user: User, key: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: key })).toHaveLength(1)
  })
  await user.click(screen.getByRole('button', { name: key }))
}

beforeEach(() => {
  toastAdd.mockClear()
  sequence = 0
  resetStores()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  // Restore the real store actions replaced by a test double.
  resetStores()
})

describe('StockScreen reserves', () => {
  it('shows Stock 1 first and its own quantities, then Stock 2 when asked', async () => {
    const user = userEvent.setup()
    renderStock()

    expect(document.querySelector('[data-stock-tab]')?.getAttribute('data-stock-tab')).toBe(
      'stock1',
    )
    // Five sizes now: the made-to-order 200×200 is listed too, with no count at
    // all (`commande`), never a piece quantity.
    expect(rowQuantities(PRODUCT_MATELAS.id)).toEqual(['3', 'uncounted', 'commande', '0', '4'])

    await user.click(screen.getByRole('button', { name: /Stock 2/ }))

    expect(document.querySelector('[data-stock-tab]')?.getAttribute('data-stock-tab')).toBe(
      'stock2',
    )
    // The same sizes read differently in the other reserve: a is unknown there,
    // b is counted, the made-to-order size still holds no known order, zero was
    // never counted and both still holds 3 pieces.
    expect(rowQuantities(PRODUCT_MATELAS.id)).toEqual([
      'uncounted',
      '2',
      'commande',
      'uncounted',
      '3',
    ])
  })

  it('sums the counted pieces of the selected reserve in the hero number', async () => {
    const user = userEvent.setup()
    renderStock()

    // Stock 1: 3 + 0 + 4 + 2; Stock 2: 2 + 3. Unknown cells never add up.
    expect(within(summaryCard()).getByText('9')).toBeInTheDocument()
    expect(within(summaryCard()).getByText(fr('stock.pieces'))).toBeInTheDocument()
    // Four of the five tracked sizes are counted, one was never counted.
    expect(
      within(summaryCard()).getByText(
        textIs(fr('stock.progress', { done: quantity(4), total: quantity(5) })),
      ),
    ).toBeInTheDocument()
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.toCount', { n: quantity(1) }))),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Stock 2/ }))

    expect(within(summaryCard()).getByText('5')).toBeInTheDocument()
    expect(
      within(summaryCard()).getByText(
        textIs(fr('stock.progress', { done: quantity(2), total: quantity(5) })),
      ),
    ).toBeInTheDocument()
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.toCount', { n: quantity(3) }))),
    ).toBeInTheDocument()
  })

  it('labels a counted zero « Rupture » and an untouched cell « Non compté »', () => {
    renderStock()

    const row = stockRow(PRODUCT_MATELAS.id)
    expect(within(row).getAllByText(fr('stock.rupture')).length).toBeGreaterThanOrEqual(1)
    expect(within(row).getAllByText(fr('stock.notCounted')).length).toBeGreaterThanOrEqual(1)
  })

  it('lists every catalogue size, and a made-to-order one says « En commande »', () => {
    renderStock()

    const row = stockRow(PRODUCT_MATELAS.id)
    // The availability label is a sales mode, not a stock gate: all five sizes
    // are listed, and a not-yet-counted made-to-order size says so plainly.
    expect(row.querySelectorAll('[data-stock-quantity]')).toHaveLength(5)
    expect(plain(row.textContent ?? '')).toContain('200×200')
    expect(within(row).getByText(fr('stock.onOrderShort'))).toBeInTheDocument()
    // A bed is never labelled like a sale mode on the stock screen.
    expect(within(row).queryByText(fr('sell.surCommande'))).not.toBeInTheDocument()
    // A model whose only size is made-to-order now gets a card too.
    expect(document.querySelector(`[data-stock-row="${PRODUCT_LITS.id}"]`)).not.toBeNull()
  })

  it('shows a counted bed as pending orders, never in the physical pieces hero', () => {
    // The operator counted a bed that normally has to be ordered: it is a queue
    // of orders, not a mattress on a shelf.
    resetStores([...ledger(), movement({ variantId: V_LITS.id, stockId: 'stock1', deltaQty: 2 })])
    renderStock()

    const bedRow = stockRow(PRODUCT_LITS.id)
    expect(bedRow.querySelector('[data-stock-quantity]')?.getAttribute('data-stock-quantity')).toBe(
      '2',
    )
    expect(
      within(bedRow).getByText(textIs(fr('stock.onOrder', { n: quantity(2) }))),
    ).toBeInTheDocument()
    // Hero: the physique pieces only, 9. The bed's 2 must never add up to 11.
    expect(within(summaryCard()).getByText('9')).toBeInTheDocument()
    expect(within(summaryCard()).queryByText('11')).not.toBeInTheDocument()
    // The reserve's pending total is its own neutral pill.
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.onOrderTotal', { n: quantity(2) }))),
    ).toBeInTheDocument()
    // « À compter » and the progress denominator stay on the stock assortment:
    // 5 stock sizes, 4 counted, 1 missing — the bed never inflates the obligation.
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.toCount', { n: quantity(1) }))),
    ).toBeInTheDocument()
    expect(
      within(summaryCard()).getByText(
        textIs(fr('stock.progress', { done: quantity(4), total: quantity(5) })),
      ),
    ).toBeInTheDocument()
  })

  it('never labels a bed « Rupture » and keeps the hero on physical pieces', () => {
    // One stock size counted, plus two counted beds: one with an order, one at
    // zero. The empty state closes, but the beds are a queue, not a shelf.
    resetStores([
      movement({ variantId: V_A.id, stockId: 'stock1', deltaQty: 3 }),
      movement({ variantId: V_LITS.id, stockId: 'stock1', deltaQty: 2 }),
      movement({ variantId: V_ORDER.id, stockId: 'stock1', deltaQty: 0 }),
    ])
    renderStock()

    expect(document.querySelector('[data-stock-empty]')).toBeNull()
    expect(rowQuantities(PRODUCT_LITS.id)).toEqual(['2'])
    // A counted bed at zero reads « 0 en commande », never a rupture, never a
    // negative number.
    const zeroChip = stockRow(PRODUCT_MATELAS.id).querySelector('[data-stock-quantity="0"]')
    if (!zeroChip) throw new Error('Zero-counted bed chip missing')
    expect(plain(zeroChip.textContent ?? '')).toContain(
      plain(fr('stock.onOrder', { n: quantity(0) })),
    )
    expect(
      within(stockRow(PRODUCT_LITS.id)).queryByText(fr('stock.rupture')),
    ).not.toBeInTheDocument()
    // Hero counts the shelves only: 3 physical pieces, not 3 + 2 + 0.
    expect(within(summaryCard()).getByText('3')).toBeInTheDocument()
    expect(within(summaryCard()).queryByText('5')).not.toBeInTheDocument()
  })

  it('shows the counted reserve pieces as the tab count', () => {
    renderStock()

    const stock2 = screen.getByRole('button', { name: /Stock 2/ })
    expect(plain(stock2.textContent ?? '')).toContain('5')
  })

  it('lowers a bed cell when a pre-count order is delivered', () => {
    // The order exists BEFORE the count: the old absolute-baseline rule would
    // freeze the queue for ever. The display must follow the delivery.
    const baseline = movement({
      id: 'count-bed',
      variantId: V_ORDER.id,
      stockId: 'stock1',
      kind: 'inventaire',
      deltaQty: 1,
      createdAt: '2026-01-02T10:00:00.000Z',
    })
    const order = movement({
      id: 'bed-order',
      variantId: V_ORDER.id,
      stockId: 'stock1',
      kind: 'commande',
      deltaQty: 1,
      saleId: BED_SALE.id,
      saleLineId: 'line-bed',
      createdAt: '2026-01-01T09:00:00.000Z',
    })
    resetStores([baseline, order], [BED_SALE], [bedLine()])
    const { rerender } = renderStock()

    expect(chipQuantity(PRODUCT_MATELAS.id, '200×200')).toBe('2')

    // The employee delivered the order: only `active` flips on the same row.
    resetStores(
      [baseline, { ...order, active: false, deactivatedBy: 'delivered' }],
      [BED_SALE],
      [bedLine()],
    )
    rerender(
      <I18nProvider language="fr">
        <StockScreen />
      </I18nProvider>,
    )

    expect(chipQuantity(PRODUCT_MATELAS.id, '200×200')).toBe('1')
  })

  it('never renders a negative pending quantity', () => {
    // A v1 legacy `vente` row on a size that became a bed: it cannot subtract
    // from a work queue, so the cell stays at its counted zero.
    resetStores([
      movement({ variantId: V_ORDER.id, stockId: 'stock1', kind: 'inventaire', deltaQty: 0 }),
      movement({ variantId: V_ORDER.id, stockId: 'stock1', deltaQty: -1, kind: 'vente' }),
    ])
    renderStock()

    expect(chipQuantity(PRODUCT_MATELAS.id, '200×200')).toBe('0')
    const row = plain(stockRow(PRODUCT_MATELAS.id).textContent ?? '')
    expect(row).not.toContain('−1')
    expect(row).not.toContain('-1')
  })

  it('clamps a reduced baseline to zero instead of showing a negative order', () => {
    // Counting 0 while named orders were active stores a negative unnamed
    // baseline: after the deliveries the raw queue is -2, the screen says 0.
    resetStores([
      movement({ variantId: V_ORDER.id, stockId: 'stock1', kind: 'inventaire', deltaQty: -2 }),
    ])
    renderStock()

    expect(chipQuantity(PRODUCT_MATELAS.id, '200×200')).toBe('0')
    expect(plain(stockRow(PRODUCT_MATELAS.id).textContent ?? '')).toContain(
      plain(fr('stock.onOrder', { n: quantity(0) })),
    )
    // The reserve pill sums clamped cells: no « −2 en commande » above the grid.
    expect(within(summaryCard()).queryByText((content) => plain(content).includes('−'))).toBeNull()
  })

  it('keeps the physical hero unknown when only beds are counted', () => {
    resetStores([movement({ variantId: V_ORDER.id, stockId: 'stock1', deltaQty: 2 })])
    renderStock()

    // No stock size is counted: the pieces number is unknown, not zero.
    expect(within(summaryCard()).getByText(fr('stock.notCounted'))).toBeInTheDocument()
    expect(within(summaryCard()).queryByText(fr('stock.rupture'))).not.toBeInTheDocument()
    // The pending beds get their own neutral pill.
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.onOrderTotal', { n: quantity(2) }))),
    ).toBeInTheDocument()
    // « À compter » stays on the five stock sizes: a bed is never an obligation.
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.toCount', { n: quantity(5) }))),
    ).toBeInTheDocument()
  })
})

describe('StockScreen filters and empty state', () => {
  it('offers the categories, filters the cards and resets to « Tout »', async () => {
    const user = userEvent.setup()
    renderStock()

    expect(document.querySelector(`[data-stock-row="${PRODUCT_MATELAS.id}"]`)).not.toBeNull()
    expect(document.querySelector(`[data-stock-row="${PRODUCT_AUTRE.id}"]`)).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Autres' }))
    // The card leaves through AnimatePresence: wait for its exit animation.
    await waitFor(() => {
      expect(document.querySelector(`[data-stock-row="${PRODUCT_MATELAS.id}"]`)).toBeNull()
    })
    expect(document.querySelector(`[data-stock-row="${PRODUCT_AUTRE.id}"]`)).not.toBeNull()

    // A category with only made-to-order models still shows its cards.
    await user.click(screen.getByRole('button', { name: 'Lits & commandes' }))
    await waitFor(() => {
      expect(document.querySelector(`[data-stock-row="${PRODUCT_MATELAS.id}"]`)).toBeNull()
    })
    expect(document.querySelector(`[data-stock-row="${PRODUCT_LITS.id}"]`)).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Tout' }))
    expect(document.querySelector(`[data-stock-row="${PRODUCT_MATELAS.id}"]`)).not.toBeNull()
  })

  it('explains that nothing is counted yet, and drops the notice after a count', async () => {
    resetStores([])
    const { rerender } = renderStock()

    expect(document.querySelector('[data-stock-empty]')).not.toBeNull()
    expect(screen.getByText(fr('stock.emptyTitle'))).toBeInTheDocument()

    resetStores(ledger())
    rerender(
      <I18nProvider language="fr">
        <StockScreen />
      </I18nProvider>,
    )

    expect(document.querySelector('[data-stock-empty]')).toBeNull()
  })

  it('hides the freshness caption without a linked shop, shows it with one', () => {
    renderStock()

    expect(screen.queryByText(fr('stock.lastSyncNone'))).not.toBeInTheDocument()

    cleanup()
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
    })
    renderStock()

    expect(screen.getByText(fr('stock.lastSyncNone'))).toBeInTheDocument()
  })

  it('shows when the linked shop fed the mirror, and that it is offline', () => {
    // Today's timestamp: the caption shows the hour. An older mirror shows its
    // date instead (see the next test), so the legend never looks fresh.
    const syncedAt = new Date().toISOString()
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
    })
    useAppStore.setState({ stockSyncedAt: syncedAt })

    renderStock()

    const time = formatTime(syncedAt, 'fr')
    expect(screen.getByText(textIs(fr('stock.linkedTime', { time })))).toBeInTheDocument()

    cleanup()
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    try {
      renderStock()
      expect(screen.getByText(textIs(fr('stock.offline', { time })))).toBeInTheDocument()
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    }
  })

  it('shows the day, not the hour, when the mirror is older than today', () => {
    // After a weekend offline, "updated at 09:12" would look fresh. An older
    // mirror must announce its date instead.
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString()
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
    })
    useAppStore.setState({ stockSyncedAt: threeDaysAgo })

    renderStock()

    const day = businessDateOf(new Date(threeDaysAgo), DEFAULT_SETTINGS.dayStartHour)
    const date = formatDateShort(day, 'fr')
    expect(screen.getByText(textIs(fr('stock.linkedTime', { time: date })))).toBeInTheDocument()
    // The hour format would hide which day the mirror actually came from.
    expect(
      screen.queryByText(textIs(fr('stock.linkedTime', { time: formatTime(threeDaysAgo, 'fr') }))),
    ).not.toBeInTheDocument()
  })
})

describe('StockItemSheet pending bed orders', () => {
  function baselineRow(): StockMovement {
    return movement({
      id: 'count-bed',
      variantId: V_ORDER.id,
      stockId: 'stock1',
      kind: 'inventaire',
      deltaQty: 3,
      createdAt: '2026-01-02T10:00:00.000Z',
    })
  }

  function orderRow(patch: Partial<StockMovement> = {}): StockMovement {
    return movement({
      id: 'bed-order',
      variantId: V_ORDER.id,
      stockId: 'stock1',
      kind: 'commande',
      deltaQty: 1,
      saleId: BED_SALE.id,
      saleLineId: 'line-bed',
      createdAt: '2026-01-01T09:00:00.000Z',
      ...patch,
    })
  }

  async function openBedSheet(user: User): Promise<void> {
    await user.click(within(stockRow(PRODUCT_MATELAS.id)).getByRole('button', { name: /200×200/ }))
  }

  it('offers only « Compter », lists the buyers and never shows money', async () => {
    resetStores([baselineRow(), orderRow()], [BED_SALE], [bedLine()])
    const user = userEvent.setup()
    renderStock()
    await openBedSheet(user)

    expect(screen.getByText(fr('stock.orderSheetHint'))).toBeInTheDocument()
    expect(screen.getByText(fr('stock.ordersTitle'))).toBeInTheDocument()
    // The buyer comes from the sale, never from the quantity row.
    expect(screen.getByText('Ali')).toBeInTheDocument()
    expect(screen.getByText('0550 11 22 33')).toBeInTheDocument()
    expect(screen.getByText(fr('stock.orderStateOrdered'))).toBeInTheDocument()
    // 3 unnamed + 1 named: the baseline line only counts the operator's part.
    expect(
      screen.getByText(textIs(fr('stock.orderBaseline', { n: quantity(3) }))),
    ).toBeInTheDocument()

    // A bed is counted, never received into a reserve nor moved between them.
    expect(screen.getByRole('button', { name: fr('stock.count') })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: fr('common.add') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: fr('stock.move') })).not.toBeInTheDocument()
    // Read-only: the stock is not money and has no free-text field.
    expect(screen.queryByText(/\d[\s\u00a0]*DA/)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('shows a linked order as « Boutique 2 », never as the initial count', async () => {
    // The employee's ledger is mirrored; his tickets may or may not be in the
    // read-only snapshot. Neither case may read as the owner's baseline.
    resetStores([baselineRow()], [], [])
    useAppStore.setState({
      linkedStock: [
        orderRow({
          id: 'remote-known',
          saleId: 'remote-sale',
          saleLineId: 'remote-line',
        }),
        orderRow({
          id: 'remote-anon',
          saleId: 'remote-sale-2',
          saleLineId: 'remote-line-2',
        }),
      ],
    })
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      snapshot: {
        from: '2026-01-01',
        to: '2026-01-02',
        fetchedAt: '2026-01-02T10:00:00.000Z',
        sales: [{ ...BED_SALE, id: 'remote-sale', clientName: 'Karim' }],
        lines: [bedLine({ id: 'remote-line', saleId: 'remote-sale' })],
        payments: [],
      },
      loading: false,
      stale: false,
      error: false,
      discovered: true,
    })

    const user = userEvent.setup()
    renderStock()
    await openBedSheet(user)

    // The resolved linked buyer is shown…
    expect(screen.getByText('Karim')).toBeInTheDocument()
    // …and the unresolved one is named after the shop, never « Sans nom ».
    expect(screen.getByText(fr('stock.orderLinkedShop'))).toBeInTheDocument()
    expect(screen.queryByText(fr('stock.orderNoName'))).not.toBeInTheDocument()
    // The owner's nameless remainder is 3, not the whole 5-bed queue.
    expect(
      screen.getByText(textIs(fr('stock.orderBaseline', { n: quantity(3) }))),
    ).toBeInTheDocument()
    expect(screen.getByText(fr('stock.orderLinkedHint'))).toBeInTheDocument()
  })

  it('shows an own order with no resolvable sale as « Sans nom »', async () => {
    // The impact exists but the sale does not (a restored ledger without its
    // tickets): the owner's label is « Sans nom », never the linked-shop one.
    resetStores([baselineRow(), orderRow({ saleId: null, saleLineId: 'missing-line' })], [], [])
    const user = userEvent.setup()
    renderStock()
    await openBedSheet(user)

    expect(screen.getByText(fr('stock.orderNoName'))).toBeInTheDocument()
    expect(screen.queryByText(fr('stock.orderLinkedShop'))).not.toBeInTheDocument()
    // The 3-bed baseline is still only the owner's remainder.
    expect(
      screen.getByText(textIs(fr('stock.orderBaseline', { n: quantity(3) }))),
    ).toBeInTheDocument()
  })

  it('removes a delivered order from the buyers list', async () => {
    resetStores([baselineRow(), orderRow()], [BED_SALE], [bedLine()])
    const user = userEvent.setup()
    const { rerender } = renderStock()
    await openBedSheet(user)
    expect(screen.getByText('Ali')).toBeInTheDocument()

    resetStores(
      [baselineRow(), orderRow({ active: false, deactivatedBy: 'delivered' })],
      [BED_SALE],
      [bedLine()],
    )
    rerender(
      <I18nProvider language="fr">
        <StockScreen />
      </I18nProvider>,
    )

    expect(screen.queryByText('Ali')).not.toBeInTheDocument()
  })

  it('labels a delivered order « Commande » + « Livrée », never a cancelled sale', async () => {
    resetStores(
      [baselineRow(), orderRow({ active: false, deactivatedBy: 'delivered' })],
      [BED_SALE],
      [bedLine()],
    )
    const user = userEvent.setup()
    renderStock()
    await openBedSheet(user)

    const deliveredTag = screen.getByText(fr('stock.deliveredTag'))
    const entry = deliveredTag.closest('li')
    if (!entry) throw new Error('History entry missing')
    expect(plain(entry.textContent ?? '')).toContain(fr('stock.commande'))
    expect(plain(entry.textContent ?? '')).not.toContain(fr('stock.canceledSale'))
  })
})

describe('StockItemSheet operations', () => {
  /** Opens the sheet for one size chip of a model card. */
  async function openSheet(user: User, sizeLabel: string): Promise<void> {
    await user.click(
      within(stockRow(PRODUCT_MATELAS.id)).getByRole('button', {
        name: new RegExp(sizeLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      }),
    )
  }

  it('counts what is on the shelf and shows the expected quantity and gap', async () => {
    const user = userEvent.setup()
    const countStock = vi.fn(async () => movement({ variantId: V_A.id, deltaQty: 5 }))
    useAppStore.setState({ countStock })
    renderStock()

    await openSheet(user, '160×190')
    await user.click(screen.getByRole('button', { name: fr('stock.count') }))

    // The application's own number is visible before the operator types.
    expect(screen.getByText(textIs(fr('stock.expected', { n: quantity(3) })))).toBeInTheDocument()

    await pressKey(user, '8')

    expect(screen.getByText(textIs(fr('stock.difference', { n: '+5' })))).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: fr('stock.saveCount') }))

    await waitFor(() =>
      expect(countStock).toHaveBeenCalledWith({
        variantId: V_A.id,
        stockId: 'stock1',
        countedQty: 8,
      }),
    )
    expect(toastAdd).toHaveBeenCalledWith({ title: fr('stock.saved'), type: 'success' })
  })

  it('shows an unknown baseline, never a zero gap, on a never-counted cell', async () => {
    const user = userEvent.setup()
    renderStock()

    // b exists in Stock 2 only: in Stock 1 the application has no number at all.
    await openSheet(user, '180×200')
    await user.click(screen.getByRole('button', { name: fr('stock.count') }))

    const panel = screen.getByRole('group', { name: fr('stock.count') })
    expect(within(panel).getByText(fr('stock.notCounted'))).toBeInTheDocument()
    // « D'après l'application : 0 » would invent a gap against an unknown shelf.
    expect(within(panel).queryByText((content) => plain(content).includes('D’après'))).toBeNull()
    expect(within(panel).queryByText((content) => plain(content).includes('Écart'))).toBeNull()
  })

  it('reads an inventory as an absolute quantity and a transfer as « Depuis Stock 2 »', async () => {
    const user = userEvent.setup()
    const inventoryRow = movement({
      id: 'inventory-1',
      variantId: V_A.id,
      stockId: 'stock1',
      deltaQty: 5,
      createdAt: '2026-01-02T09:00:00.000Z',
    })
    const incoming = movement({
      id: 'incoming-transfer',
      variantId: V_A.id,
      stockId: 'stock2',
      toStockId: 'stock1',
      kind: 'transfert',
      deltaQty: -2,
      createdAt: '2026-01-02T10:00:00.000Z',
    })
    resetStores([inventoryRow, incoming])
    renderStock()

    await openSheet(user, '160×190')

    // A count is an absolute fact: 5, never "+5".
    const inventoryEntry = screen.getByText(fr('stock.inventory')).closest('li')
    if (!inventoryEntry) throw new Error('Inventory history row missing')
    const inventoryText = plain(inventoryEntry.textContent ?? '')
    expect(inventoryText).toContain('5')
    expect(inventoryText).not.toContain('+5')
    expect(inventoryText).not.toContain('−5')

    // A transfer seen from its destination says where the pieces came from.
    const transferEntry = screen.getByText(fr('stock.transfer')).closest('li')
    if (!transferEntry) throw new Error('Transfer history row missing')
    expect(plain(transferEntry.textContent ?? '')).toContain(
      fr('stock.moveFrom', { stock: fr('stock.tab2') }),
    )
  })

  it('never shows the other reserve’s inventory in the history', async () => {
    const user = userEvent.setup()
    const stock1Count = movement({
      id: 'inventory-stock1',
      variantId: V_BOTH.id,
      stockId: 'stock1',
      deltaQty: 4,
      createdAt: '2026-01-02T09:00:00.000Z',
    })
    const stock2Count = movement({
      id: 'inventory-stock2',
      variantId: V_BOTH.id,
      stockId: 'stock2',
      deltaQty: 3,
      createdAt: '2026-01-02T09:01:00.000Z',
    })
    resetStores([stock1Count, stock2Count])
    renderStock()

    await openSheet(user, '140×190')

    // The sheet shows Stock 1: one inventory row, its own. The Stock 2 count
    // contributes nothing to this reserve and is not "how this shelf got here".
    const entries = screen.getAllByText(fr('stock.inventory'))
    expect(entries).toHaveLength(1)
    const row = entries[0]?.closest('li')
    if (!row) throw new Error('Inventory history row missing')
    expect(plain(row.textContent ?? '')).toContain('4')
    expect(plain(row.textContent ?? '')).not.toContain('3')
  })

  it('adds a reception with a positive quantity only', async () => {
    const user = userEvent.setup()
    const receiveStock = vi.fn(async () => movement({ variantId: V_A.id, deltaQty: 4 }))
    useAppStore.setState({ receiveStock })
    renderStock()

    await openSheet(user, '160×190')
    await user.click(screen.getByRole('button', { name: fr('common.add') }))

    // No quantity yet: the only way to write the ledger is disabled.
    const addCta = screen.getByRole('button', { name: fr('stock.add') })
    expect(addCta).toBeDisabled()

    await pressKey(user, '4')
    expect(addCta).toBeEnabled()
    await user.click(addCta)

    await waitFor(() =>
      expect(receiveStock).toHaveBeenCalledWith({ variantId: V_A.id, stockId: 'stock1', qty: 4 }),
    )
  })

  it('refuses to move pieces while one reserve is not counted', async () => {
    const user = userEvent.setup()
    const moveStock = vi.fn()
    useAppStore.setState({ moveStock })
    renderStock()

    // b is counted in Stock 2 only: moving from Stock 1 has no baseline.
    await openSheet(user, '180×200')
    await user.click(screen.getByRole('button', { name: fr('stock.move') }))

    expect(screen.getByText(fr('stock.moveNeedsCount'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('stock.move') })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument()
    expect(moveStock).not.toHaveBeenCalled()
  })

  it('moves pieces from the shown reserve to the other one', async () => {
    const user = userEvent.setup()
    const moveStock = vi.fn(async () =>
      movement({
        variantId: V_BOTH.id,
        stockId: 'stock1',
        toStockId: 'stock2',
        deltaQty: -2,
        kind: 'transfert',
      }),
    )
    useAppStore.setState({ moveStock })
    renderStock()

    await openSheet(user, '140×190')
    await user.click(screen.getByRole('button', { name: fr('stock.move') }))
    await pressKey(user, '2')
    await user.click(screen.getByRole('button', { name: fr('stock.move') }))

    await waitFor(() =>
      expect(moveStock).toHaveBeenCalledWith({
        variantId: V_BOTH.id,
        fromStockId: 'stock1',
        toStockId: 'stock2',
        qty: 2,
      }),
    )
  })

  it('reports a failed write instead of closing the panel', async () => {
    const user = userEvent.setup()
    const countStock = vi.fn(async () => {
      throw new Error('offline')
    })
    useAppStore.setState({ countStock })
    renderStock()

    await openSheet(user, '160×190')
    await user.click(screen.getByRole('button', { name: fr('stock.count') }))
    await pressKey(user, '5')
    await user.click(screen.getByRole('button', { name: fr('stock.saveCount') }))

    await waitFor(() =>
      expect(toastAdd).toHaveBeenCalledWith({ title: fr('stock.error'), type: 'error' }),
    )
    // The panel stays open so the operator can retry.
    expect(screen.getByRole('button', { name: fr('stock.saveCount') })).toBeInTheDocument()
  })
})

describe('StockScreen Arabic rendering', () => {
  it('renders the whole screen in Arabic with the same quantities', () => {
    renderStock('ar')

    expect(screen.getByText(ar('stock.title'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /المخزن 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /المخزن 2/ })).toBeInTheDocument()
    expect(within(summaryCard()).getByText('9')).toBeInTheDocument()
    expect(within(summaryCard()).getByText(ar('stock.pieces'))).toBeInTheDocument()
    expect(
      within(stockRow(PRODUCT_MATELAS.id)).getAllByText(ar('stock.notCounted')).length,
    ).toBeGreaterThanOrEqual(1)
    // No French stock vocabulary leaks into the Arabic interface.
    expect(screen.queryByText(fr('stock.title'))).not.toBeInTheDocument()
  })
})
