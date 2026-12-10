import 'fake-indexeddb/auto'

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatDa } from '@/domain/money'
import type { Product, StockMovement, Variant } from '@/domain/types'
import { translate } from '@/i18n'
import { STOCK_SOURCE_KEY } from '@/lib/stock-source'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

// The toast is the undo entry point: capture it instead of rendering it.
const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

interface CapturedToast {
  title?: string
  type?: string
  actionProps?: { children?: unknown; onClick?: () => void }
}

/** The last toast shown, so a test can press its undo action. */
function lastToast(): CapturedToast {
  const calls = toastAdd.mock.calls
  return (calls[calls.length - 1]?.[0] ?? {}) as CapturedToast
}

// Base UI's drawer relies on a real layout engine. The free-sale sheet logic is
// what this suite covers, so the drawer becomes a pass-through container.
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

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

/**
 * Amount readouts are formatted with non-breaking spaces; Testing Library's
 * default normalizer collapses those to a plain space on the DOM side only, so
 * compare normalized strings instead of passing a raw string matcher.
 */
function exactDa(amountDa: number): (text: string) => boolean {
  const target = formatDa(amountDa).replace(/\s+/g, ' ')
  return (text) => text === target
}

type User = ReturnType<typeof userEvent.setup>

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

beforeEach(async () => {
  localStorage.clear()
  toastAdd.mockClear()
  await clearDatabase()
  resetStore()
})

afterEach(() => {
  cleanup()
})

function renderFreeSale() {
  const onClose = vi.fn()
  render(<SaleSheet open productId={null} custom onClose={onClose} lang="fr" />)
  return { onClose }
}

const STOCK_PRODUCT: Product = {
  id: 'product-stock',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const ORDER_PRODUCT: Product = {
  id: 'product-order',
  nameFr: 'Lit Niva',
  nameAr: 'سرير نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const STOCK_VARIANT: Variant = {
  id: 'variant-stock',
  productId: STOCK_PRODUCT.id,
  sizeLabel: '160×190',
  sellPriceDa: 38_000,
  costPriceDa: 28_000,
  availability: 'stock',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const ORDER_VARIANT: Variant = {
  id: 'variant-order',
  productId: ORDER_PRODUCT.id,
  sizeLabel: 'Sur mesure',
  sellPriceDa: 50_000,
  costPriceDa: 38_000,
  availability: 'commande',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** A second stocked model, used to build a two-line cart. */
const STOCK_PRODUCT_2: Product = {
  id: 'product-stock-2',
  nameFr: 'Matelas Vitality',
  nameAr: 'مرتبة فيتاليتي',
  family: 'matelas',
  emblem: 'springs',
  pinned: false,
  sortOrder: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const STOCK_VARIANT_2: Variant = {
  id: 'variant-stock-2',
  productId: STOCK_PRODUCT_2.id,
  sizeLabel: '140×190',
  sellPriceDa: 32_000,
  costPriceDa: 24_000,
  availability: 'stock',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** An inventory row that counts Stock 1 at 12 pieces for the stock variant. */
function countedStock(): StockMovement {
  return {
    id: 'movement-count',
    stockId: 'stock1',
    variantId: STOCK_VARIANT.id,
    deltaQty: 12,
    kind: 'inventaire',
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    businessDate: '2026-01-01',
  }
}

function renderStockProduct() {
  return render(
    <SaleSheet open productId={STOCK_PRODUCT.id} custom={false} onClose={vi.fn()} lang="fr" />,
  )
}

/** Visible text without the bidi isolates that wrap quantities. */
function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}

/**
 * Presses a numpad key, waiting for any other pad to finish its exit animation
 * so a key is never matched twice.
 */
async function pressKey(user: User, key: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: key })).toHaveLength(1)
  })
  await user.click(screen.getByRole('button', { name: key }))
}

/** Enters the 40 000 DA sale price on the pad that opens with the free sale. */
async function enterSalePrice(user: User): Promise<void> {
  await pressKey(user, '4')
  await pressKey(user, '000')
  await pressKey(user, '0')
}

async function confirmSale(user: User): Promise<void> {
  await user.click(screen.getByRole('button', { name: /VENDU/ }))
  await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))
}

describe('SaleSheet free sale', () => {
  it('saves a typed purchase price and the autre category snapshot', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFreeSale()

    await enterSalePrice(user)

    await user.click(screen.getByRole('button', { name: fr('sheet.otherAmount') }))
    await pressKey(user, '2')
    await pressKey(user, '7')
    await pressKey(user, '000')

    // The readout above the chips and the Fayda panel both follow the typed cost.
    expect(screen.getByText(exactDa(27_000))).toBeInTheDocument()
    expect(screen.getByText(/13\s*000/)).toBeInTheDocument()

    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(1)
    expect(snapshot.lines[0]?.costDa).toBe(27_000)
    expect(snapshot.lines[0]?.categoryId).toBe('autre')
    expect(snapshot.lines[0]?.unitPriceDa).toBe(40_000)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('saves a preset purchase price', async () => {
    const user = userEvent.setup()
    renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^20\s*000$/ }))

    expect(screen.getByText(exactDa(20_000))).toBeInTheDocument()

    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines[0]?.costDa).toBe(20_000)
    expect(snapshot.lines[0]?.categoryId).toBe('autre')
  })

  it('leaves the purchase price unknown with « Définir plus tard »', async () => {
    const user = userEvent.setup()
    renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^30\s*000$/ }))
    expect(screen.getByText(exactDa(30_000))).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: fr('sheet.costLater') }))

    // Once cleared, the readout says "À définir" and the Fayda panel keeps the
    // full pending-cost sentence.
    expect(screen.getByText(fr('settings.costToDefine'))).toBeInTheDocument()
    expect(screen.getAllByText(fr('sheet.costPending'))).toHaveLength(1)

    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines[0]?.costDa).toBeNull()
    expect(snapshot.lines[0]?.categoryId).toBe('autre')
  })
})

describe('SaleSheet undo after a sale', () => {
  it('voids a normal sale as a mistake, with no cash movement', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^20\s*000$/ }))
    await confirmSale(user)
    expect(onClose).toHaveBeenCalledTimes(1)

    const undo = lastToast().actionProps
    expect(undo).toBeDefined()
    await act(async () => {
      undo?.onClick?.()
    })

    await waitFor(async () => {
      const snapshot = await loadSnapshot()
      expect(snapshot.sales[0]?.cancelKind).toBe('mistake')
      // A data-entry correction, not a refund: the drawer keeps no movement.
      expect(snapshot.movements).toHaveLength(0)
    })
  })
})

describe('SaleSheet loss confirmation', () => {
  it('offers an explicit loss confirmation and ignores a simple CTA click', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFreeSale()

    await enterSalePrice(user)
    // 40 000 DA sold for a 50 000 DA purchase price: a loss.
    await user.click(screen.getByRole('button', { name: /^50\s*000$/ }))

    // First tap arms the loss and opens the motif panel.
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    expect(await screen.findByText(fr('sheet.motif'))).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: fr('motif.destockage') }))

    const lossConfirm = document.querySelector('[data-loss-confirm]')
    expect(lossConfirm).not.toBeNull()
    expect((lossConfirm as HTMLButtonElement).disabled).toBe(false)

    // The pointer CTA still requires the 700 ms hold: a simple click does not
    // validate the sale.
    await user.click(screen.getByRole('button', { name: fr('sheet.holdToConfirm') }))
    expect(onClose).not.toHaveBeenCalled()
    expect(useAppStore.getState().sales).toHaveLength(0)

    // The explicit button is the keyboard/screen-reader path.
    await user.click(lossConfirm as Element)
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.sales[0]?.note).toBe('destockage')
    // A loss cannot be deleted: no undo action is offered, and no fake refund
    // movement is ever written.
    expect(lastToast().actionProps).toBeUndefined()
  })
})

describe('SaleSheet reserve selector', () => {
  function useStockCatalogue(stockMovements: StockMovement[] = [countedStock()]): void {
    useAppStore.setState({
      products: [STOCK_PRODUCT, ORDER_PRODUCT],
      variants: [STOCK_VARIANT, ORDER_VARIANT],
      stockMovements,
      linkedStock: [],
    })
  }

  it('shows the two reserves with the owner count for the sold stock size', () => {
    useStockCatalogue()
    renderStockProduct()

    expect(screen.getByText(fr('stock.source'))).toBeInTheDocument()

    const stock1 = screen.getByRole('button', { name: /Stock 1/ })
    expect(plain(stock1.textContent ?? '')).toContain('12')
    expect(stock1).toHaveAttribute('aria-pressed', 'true')

    // Stock 2 was never counted: no guessed zero is shown next to its name.
    const stock2 = screen.getByRole('button', { name: /Stock 2/ })
    expect(plain(stock2.textContent ?? '').trim()).toBe(fr('stock.tab2'))
  })

  it('hides every reserve count as soon as one cart line is still uncounted', async () => {
    const user = userEvent.setup()
    useAppStore.setState({
      products: [STOCK_PRODUCT, STOCK_PRODUCT_2],
      variants: [STOCK_VARIANT, STOCK_VARIANT_2],
      // Only the first line's size is counted anywhere.
      stockMovements: [countedStock()],
      linkedStock: [],
    })
    renderStockProduct()

    // Alone, the counted line displays its reserve count.
    expect(plain(screen.getByRole('button', { name: /Stock 1/ }).textContent ?? '')).toContain('12')

    await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
    await user.click(screen.getByRole('button', { name: /Matelas Vitality/ }))

    // A partial sum would look like it covers the unknown size: no number at all.
    const stock1 = screen.getByRole('button', { name: /Stock 1/ })
    const stock2 = screen.getByRole('button', { name: /Stock 2/ })
    expect(plain(stock1.textContent ?? '').trim()).toBe(fr('stock.tab1'))
    expect(plain(stock2.textContent ?? '').trim()).toBe(fr('stock.tab2'))
  })

  it('remembers the chosen reserve on the device, never in the cloud', async () => {
    const user = userEvent.setup()
    useStockCatalogue()
    renderStockProduct()

    await user.click(screen.getByRole('button', { name: /Stock 2/ }))
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBe('stock2')

    cleanup()
    renderStockProduct()

    expect(screen.getByRole('button', { name: /Stock 2/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Stock 1/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('submits the chosen reserve with the sale', async () => {
    const user = userEvent.setup()
    useStockCatalogue()
    renderStockProduct()

    await user.click(screen.getByRole('button', { name: /Stock 2/ }))
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: STOCK_VARIANT.id,
      stockId: 'stock2',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
  })

  it('never blocks a sale when the selected reserve holds zero pieces', async () => {
    useStockCatalogue([{ ...countedStock(), deltaQty: 0 }])
    const user = userEvent.setup()
    renderStockProduct()

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({ deltaQty: -1, active: true })
  })

  it('offers « Sur commande » plus both reserves on a made-to-order cart, and consumes none', async () => {
    useAppStore.setState({
      products: [ORDER_PRODUCT],
      variants: [ORDER_VARIANT],
      stockMovements: [],
    })
    const user = userEvent.setup()
    render(
      <SaleSheet open productId={ORDER_PRODUCT.id} custom={false} onClose={vi.fn()} lang="fr" />,
    )

    // A made-to-order size still asks where the goods come from: the default is
    // « Sur commande » and a reserve is a deliberate per-sale choice.
    expect(screen.getByText(fr('stock.source'))).toBeInTheDocument()
    expect(screen.getByText(fr('stock.sourceNoneHint'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('stock.sourceNone') })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: fr('stock.tab1') })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.getByRole('button', { name: fr('stock.tab2') })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    // No reserve chosen: the made-to-order line consumes no stock at all.
    expect((await loadSnapshot()).stockMovements).toHaveLength(0)
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBeNull()
  })

  it('uses a reserve for a made-to-order cart only when one is explicitly picked', async () => {
    useAppStore.setState({
      products: [ORDER_PRODUCT],
      variants: [ORDER_VARIANT],
      stockMovements: [],
    })
    const user = userEvent.setup()
    render(
      <SaleSheet open productId={ORDER_PRODUCT.id} custom={false} onClose={vi.fn()} lang="fr" />,
    )

    await user.click(screen.getByRole('button', { name: fr('stock.tab1') }))
    // Never memorised: a made-to-order cart must not change the next sale default.
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBeNull()

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: ORDER_VARIANT.id,
      stockId: 'stock1',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
  })

  it('gives a reserve only to the stock line of a mixed cart', async () => {
    const user = userEvent.setup()
    useAppStore.setState({
      products: [STOCK_PRODUCT, ORDER_PRODUCT],
      variants: [STOCK_VARIANT, ORDER_VARIANT],
      stockMovements: [countedStock()],
      linkedStock: [],
    })
    renderStockProduct()

    // Adding a made-to-order model keeps the cart on the two-reserve mode.
    await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
    await user.click(screen.getByRole('button', { name: /Lit Niva/ }))
    expect(screen.queryByRole('button', { name: fr('stock.sourceNone') })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Stock 2/ }))
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    // Only the stock line leaves a reserve; the made-to-order line consumes
    // nothing, so a mixed cart can never decrement stock twice by accident.
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: STOCK_VARIANT.id,
      stockId: 'stock2',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
    expect(snapshot.stockMovements.some((row) => row.variantId === ORDER_VARIANT.id)).toBe(false)
  })

  it('consumes no stock for a free sale', async () => {
    const user = userEvent.setup()
    renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^20\s*000$/ }))
    await confirmSale(user)

    expect((await loadSnapshot()).stockMovements).toHaveLength(0)
  })
})
