import 'fake-indexeddb/auto'

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatNumber, isolateMoney } from '@/domain/money'
import type { Product, Sale, SaleLine, StockMovement, Variant } from '@/domain/types'
import { I18nProvider, translate, type I18nKey } from '@/i18n'

import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { StockScreen } from './StockScreen'

/**
 * ADR 0016 navigation: ONE list, product first. A product appears once;
 * each size/shade row carries labelled pills for the chosen reserve
 * (`عندي` shelf / `طلبات` orders), the reserve switcher + search + mode
 * chips stay sticky, and type chips (Matelas / Lits) + search by
 * name/size/shade/buyer make finding a product a one-tap job.
 */

const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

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

function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}
function quantity(value: number): string {
  return isolateMoney(formatNumber(value))
}
const MATELAS: Product = {
  id: 'p-matelas',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: true,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const LIT: Product = {
  id: 'p-lit',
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
  size: string,
  av: Variant['availability'],
  sortOrder: number,
): Variant {
  return {
    id,
    productId,
    sizeLabel: size,
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability: av,
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}
const V_A = variant('v-a', MATELAS.id, '160×190', 'stock', 0)
const V_B = variant('v-b', MATELAS.id, '180×200', 'stock', 1)
const V_N = variant('v-n', LIT.id, '180×200', 'commande', 0)
const PRODUCTS = [MATELAS, LIT]
const VARIANTS = [V_A, V_B, V_N]

let sequence = 0
function movement(
  patch: Partial<StockMovement> & { variantId: string; deltaQty: number },
): StockMovement {
  sequence += 1
  return {
    id: `m-${sequence}`,
    stockId: 'stock1',
    kind: 'inventaire',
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
  }
}

function sale(id: string, name: string): Sale {
  return {
    id,
    createdAt: '2026-01-02T09:00:00.000Z',
    businessDate: '2026-01-02',
    clientName: name,
    clientPhone: '0550 11 22 33',
    note: null,
    orderState: 'ordered',
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: '2026-01-02T09:00:00.000Z',
  }
}
function line(id: string, saleId: string, qty: number): SaleLine {
  return {
    id,
    saleId,
    productId: LIT.id,
    variantId: V_N.id,
    nameFr: LIT.nameFr,
    nameAr: LIT.nameAr,
    emblem: 'lit',
    sizeLabel: V_N.sizeLabel,
    unitPriceDa: 50_000,
    discountDa: 0,
    costDa: null,
    qty,
  }
}

/** Neva: 1 finished piece + 1 order in Stock 1, 2 orders in Stock 2. */
function ledger(): StockMovement[] {
  return [
    movement({ variantId: V_A.id, stockId: 'stock1', deltaQty: 3 }),
    movement({ variantId: V_N.id, stockId: 'stock1', deltaQty: 2, countScope: 'shelf' }),
    movement({
      variantId: V_N.id,
      stockId: 'stock1',
      kind: 'vente',
      deltaQty: -1,
      saleId: 'sale-ali',
      saleLineId: 'line-vente',
    }),
    movement({
      variantId: V_N.id,
      stockId: 'stock1',
      kind: 'commande',
      deltaQty: 1,
      saleId: 'sale-ali',
      saleLineId: 'line-ali',
    }),
    movement({
      variantId: V_N.id,
      stockId: 'stock2',
      kind: 'commande',
      deltaQty: 2,
      saleId: 'sale-karim',
      saleLineId: 'line-karim',
    }),
  ]
}

function resetStores(movements: StockMovement[] = ledger()): void {
  const initial = useAppStore.getInitialState()
  useAppStore.setState({
    ...initial,
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: PRODUCTS,
    variants: VARIANTS,
    sales: [sale('sale-ali', 'Ali'), sale('sale-karim', 'Karim')],
    lines: [line('line-ali', 'sale-ali', 1), line('line-karim', 'sale-karim', 2)],
    stockMovements: movements,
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

function renderStock(language: 'fr' | 'ar' = 'fr') {
  return render(
    <I18nProvider language={language}>
      <StockScreen />
    </I18nProvider>,
  )
}

function productCard(productId: string): HTMLElement {
  const cards = document.querySelectorAll<HTMLElement>(`[data-stock-row="${productId}"]`)
  expect(cards).toHaveLength(1)
  return cards[0] as HTMLElement
}

function pill(productId: string, sizeLabel: string, scope: 'shelf' | 'orders'): HTMLElement {
  const rows = Array.from(
    productCard(productId).querySelectorAll<HTMLElement>('[data-stock-variant-row]'),
  )
  const row = rows.find((el) => plain(el.textContent ?? '').includes(sizeLabel))
  if (!row) throw new Error(`Row ${sizeLabel} not in ${productId}`)
  const found = row.querySelector<HTMLElement>(`[data-stock-pill="${scope}"]`)
  if (!found) throw new Error(`${scope} pill missing on ${sizeLabel}`)
  return found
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

describe('Stock navigation — product first (ADR 0016)', () => {
  it('shows each product once, with shelf and order pills side by side', () => {
    renderStock()

    expect(document.querySelector('[data-stock-tab]')?.getAttribute('data-stock-tab')).toBe(
      'stock1',
    )
    // Sticky bar present with reserve, search and mode chips.
    expect(document.querySelector('[data-stock-sticky-bar]')).not.toBeNull()
    expect(screen.getByRole('button', { name: fr('stock.tab1') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('stock.tab2') })).toBeInTheDocument()

    // Neva: both counters on the same row, labelled, one tap each.
    expect(plain(pill(LIT.id, '180×200', 'shelf').textContent ?? '')).toContain('1')
    expect(pill(LIT.id, '180×200', 'shelf').getAttribute('data-stock-quantity')).toBe('1')
    expect(plain(pill(LIT.id, '180×200', 'orders').textContent ?? '')).toContain('1')
    expect(pill(LIT.id, '180×200', 'orders').getAttribute('data-stock-quantity')).toBe('1')
    // Other reserve is named, never hidden: 2 orders in Stock 2.
    expect(plain(productCard(LIT.id).textContent ?? '')).toContain(fr('stock.tab2'))

    // Mattress: A counted (3), B never counted → À compter pill on its row.
    expect(pill(MATELAS.id, '160×190', 'shelf').getAttribute('data-stock-quantity')).toBe('3')
    expect(pill(MATELAS.id, '180×200', 'shelf').getAttribute('data-stock-quantity')).toBe(
      'uncounted',
    )
    expect(
      within(productCard(MATELAS.id)).queryByRole('button', {
        name: new RegExp(fr('stock.onOrderSection')),
      }),
    ).toBeNull()

    // Type group headings are landmarks in the list.
    expect(screen.getByRole('heading', { name: 'Matelas' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Lits & commandes' })).toBeInTheDocument()
  })

  it('type chips shorten the list; orders mode shows only order rows', async () => {
    const user = userEvent.setup()
    renderStock()

    await user.click(screen.getByRole('button', { name: 'Matelas' }))
    expect(document.querySelector(`[data-stock-row="${LIT.id}"]`)).toBeNull()
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).not.toBeNull()

    await user.click(screen.getByRole('button', { name: new RegExp(fr('stock.onOrderSection')) }))
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).toBeNull()
    expect(plain(pill(LIT.id, '180×200', 'orders').textContent ?? '')).toContain('1')

    await user.click(screen.getByRole('button', { name: fr('sell.allCategories') }))
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).not.toBeNull()
  })

  it('search by name + size, by buyer, and clear with one tap', async () => {
    const user = userEvent.setup()
    renderStock()
    const search = screen.getByPlaceholderText(fr('stock.searchPlaceholder'))

    await user.type(search, 'niva 180')
    expect(document.querySelector(`[data-stock-row="${LIT.id}"]`)).not.toBeNull()
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).toBeNull()

    await user.clear(search)
    await user.type(search, 'Ali')
    expect(document.querySelector(`[data-stock-row="${LIT.id}"]`)).not.toBeNull()
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).toBeNull()

    await user.click(screen.getByRole('button', { name: fr('stock.clearSearch') }))
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).not.toBeNull()
  })

  it('Stock 2: numbers change, inactive mattress still listed (ADR 0018)', async () => {
    const user = userEvent.setup()
    renderStock()

    await user.click(screen.getByRole('button', { name: fr('stock.tab2') }))
    expect(document.querySelector('[data-stock-tab]')?.getAttribute('data-stock-tab')).toBe(
      'stock2',
    )
    // Neva in Stock 2: shelf never counted, 2 orders.
    expect(pill(LIT.id, '180×200', 'shelf').getAttribute('data-stock-quantity')).toBe('uncounted')
    expect(pill(LIT.id, '180×200', 'orders').getAttribute('data-stock-quantity')).toBe('2')
    // Mattress has nothing active in Stock 2: still listed, À compter (ADR 0018)…
    expect(document.querySelector(`[data-stock-row="${MATELAS.id}"]`)).not.toBeNull()
    expect(pill(MATELAS.id, '160×190', 'shelf').getAttribute('data-stock-quantity')).toBe(
      'uncounted',
    )
    // …and search still narrows to it the same way.
    await user.type(screen.getByPlaceholderText(fr('stock.searchPlaceholder')), 'Matelas')
    expect(pill(MATELAS.id, '160×190', 'shelf').getAttribute('data-stock-quantity')).toBe(
      'uncounted',
    )
  })

  it('Arabic: type chips and pills keep plain words', () => {
    renderStock('ar')
    expect(screen.getByRole('button', { name: ar('stock.tab2') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /مراتب/ })).toBeInTheDocument()
    const stickyBar = document.querySelector('[data-stock-sticky-bar]') as HTMLElement
    expect(
      within(stickyBar).getByRole('button', { name: new RegExp(ar('stock.pendingOrders')) }),
    ).toBeInTheDocument()
    expect(plain(pill(LIT.id, '180×200', 'orders').textContent ?? '')).toContain(
      ar('stock.onOrderSection'),
    )
  })
})

describe('Stock navigation — reçu après comptage (ADR 0017)', () => {
  function lateLedger(): StockMovement[] {
    sequence = 0
    return [
      movement({
        variantId: V_A.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 5,
        countScope: 'shelf',
        createdAt: '2026-01-02T10:00:00.000Z',
        receivedAt: '2026-01-02T10:00:00.000Z',
      }),
      // Behind-clock sale: stamped 09:00, only received at 11:00.
      movement({
        variantId: V_A.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        saleId: 'sale-ali',
        saleLineId: 'line-ali',
        createdAt: '2026-01-02T09:00:00.000Z',
        receivedAt: '2026-01-02T11:00:00.000Z',
      }),
    ]
  }

  it('warns on the home row and in the sheet, shelf quantity unchanged', async () => {
    const user = userEvent.setup()
    resetStores(lateLedger())
    renderStock()

    const row = pill(MATELAS.id, '160×190', 'shelf')
    expect(row.getAttribute('data-stock-quantity')).toBe('5')
    expect(plain(productCard(MATELAS.id).textContent ?? '')).toContain(
      plain(fr('stock.lateAfterCount', { n: quantity(1) })),
    )

    await user.click(row)
    const warning = document.querySelector('[data-stock-late-warning]')
    expect(warning).not.toBeNull()
    expect(plain(warning?.textContent ?? '')).toContain(fr('stock.lateHint'))
    expect(
      screen.getByRole('button', {
        name: new RegExp(fr('stock.countShelfIn', { stock: fr('stock.tab1') })),
      }),
    ).toBeInTheDocument()
  })

  it('stays silent when the sale was received before the count', () => {
    sequence = 0
    resetStores([
      movement({
        variantId: V_A.id,
        stockId: 'stock1',
        kind: 'vente',
        deltaQty: -1,
        createdAt: '2026-01-02T09:00:00.000Z',
        receivedAt: '2026-01-02T09:30:00.000Z',
      }),
      movement({
        variantId: V_A.id,
        stockId: 'stock1',
        kind: 'inventaire',
        deltaQty: 5,
        countScope: 'shelf',
        createdAt: '2026-01-02T10:00:00.000Z',
        receivedAt: '2026-01-02T10:00:00.000Z',
      }),
    ])
    renderStock()
    expect(plain(productCard(MATELAS.id).textContent ?? '')).not.toContain(
      plain(fr('stock.lateAfterCount', { n: quantity(1) })),
    )
  })
})

describe('Stock navigation — sheet by pill', () => {
  it('shelf pill → shelf scope CTA, no buyer yet', async () => {
    const user = userEvent.setup()
    renderStock()

    await user.click(pill(LIT.id, '180×200', 'shelf'))

    expect(
      screen.getByRole('button', {
        name: new RegExp(fr('stock.countShelfIn', { stock: fr('stock.tab1') })),
      }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Ali')).not.toBeInTheDocument()
    expect(document.querySelector('[data-stock-scope-card="shelf"]')).not.toBeNull()
    expect(document.querySelector('[data-stock-scope-card="orders"]')).not.toBeNull()
  })

  it('orders pill → buyer card, Appeler and Livrée', async () => {
    const user = userEvent.setup()
    renderStock()

    await user.click(pill(LIT.id, '180×200', 'orders'))

    expect(screen.getByText('Ali')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: fr('stock.call') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('stock.deliverOrder') })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: new RegExp(fr('stock.countShelfIn', { stock: fr('stock.tab1') })),
      }),
    ).not.toBeInTheDocument()
  })

  it('first shelf count of a commande-default bed writes countScope shelf', async () => {
    const user = userEvent.setup()
    const countStock = vi.fn(async () => undefined as never)
    resetStores([])
    useAppStore.setState({ countStock })
    renderStock()

    // Nothing counted anywhere: search reveals the row, its pill counts pieces.
    await user.type(screen.getByPlaceholderText(fr('stock.searchPlaceholder')), 'Niva')
    await user.click(pill(LIT.id, '180×200', 'shelf'))
    await user.click(
      screen.getByRole('button', {
        name: new RegExp(fr('stock.countShelfIn', { stock: fr('stock.tab1') })),
      }),
    )
    await user.click(screen.getByRole('button', { name: '2' }))
    await user.click(screen.getByRole('button', { name: fr('stock.saveCount') }))

    await waitFor(() => expect(countStock).toHaveBeenCalledTimes(1))
    expect(countStock).toHaveBeenCalledWith({
      variantId: V_N.id,
      stockId: 'stock1',
      countedQty: 2,
      countScope: 'shelf',
    })
  })
})

describe('Stock navigation — buyer search after mirror growth', () => {
  it('refreshes the linked snapshot when the mirror grows, then finds the new sale', async () => {
    const user = userEvent.setup()
    const originalRefresh = useLinkedShopStore.getState().refresh
    const refresh = vi.fn(async () => {})
    resetStores([])
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      snapshot: {
        from: '2026-01-01',
        to: '2026-12-31',
        sales: [],
        lines: [],
        payments: [],
        fetchedAt: new Date().toISOString(),
      },
      refresh,
    })
    try {
      renderStock()
      // Snapshot already present at mount: no refresh yet.
      expect(refresh).not.toHaveBeenCalled()

      // A new Boutique 2 movement lands in the mirror after mount.
      act(() => {
        useAppStore.setState({
          linkedStock: [
            movement({
              variantId: V_N.id,
              stockId: 'stock1',
              kind: 'commande',
              deltaQty: 1,
              saleId: 'sale-karim',
              saleLineId: 'line-karim',
            }),
          ],
        })
      })
      await waitFor(() => expect(refresh).toHaveBeenCalled())

      // The refreshed snapshot now carries Karim's sale: buyer search finds it.
      act(() => {
        useLinkedShopStore.setState({
          snapshot: {
            from: '2026-01-01',
            to: '2026-12-31',
            sales: [sale('sale-karim', 'Karim')],
            lines: [line('line-karim', 'sale-karim', 1)],
            payments: [],
            fetchedAt: new Date().toISOString(),
          },
        })
      })
      await user.type(screen.getByPlaceholderText(fr('stock.searchPlaceholder')), 'Karim')
      expect(pill(LIT.id, '180×200', 'orders').getAttribute('data-stock-quantity')).toBe('1')
    } finally {
      useLinkedShopStore.setState({ refresh: originalRefresh })
    }
  })
})
