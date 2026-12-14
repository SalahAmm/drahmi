import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import type { Product, StockMovement, Variant } from '@/domain/types'
import { translate } from '@/i18n'
import { STOCK_SOURCE_KEY } from '@/lib/stock-source'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

const role = vi.hoisted(() => ({ vendeur: true }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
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

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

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

beforeEach(async () => {
  localStorage.clear()
  await clearDatabase()
  await seedCatalogueDb()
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
})

/**
 * The sheet reads the catalogue from the store, but the repository resolves a
 * line's nature (`stock` / `commande`) from IndexedDB: a submitting test needs
 * the real rows in the database too.
 */
async function seedCatalogueDb(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants'], 'readwrite')
  tx.objectStore('products').put(PRODUCT)
  for (const variant of [STOCK_VARIANT, STOCK_VARIANT_2]) {
    tx.objectStore('variants').put(variant)
  }
  await tx.done
}

afterEach(() => {
  cleanup()
})

async function pressKey(user: ReturnType<typeof userEvent.setup>, key: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: key })).toHaveLength(1)
  })
  await user.click(screen.getByRole('button', { name: key }))
}

async function enterSalePrice(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await pressKey(user, '4')
  await pressKey(user, '000')
  await pressKey(user, '0')
}

const PRODUCT: Product = {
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

const STOCK_VARIANT: Variant = {
  id: 'variant-stock',
  productId: PRODUCT.id,
  sizeLabel: '160×190',
  sellPriceDa: 38_000,
  // The linked catalogue carries no purchase cost.
  costPriceDa: null,
  availability: 'stock',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const STOCK_VARIANT_2: Variant = {
  ...STOCK_VARIANT,
  id: 'variant-stock-2',
  sizeLabel: '180×200',
  isDefault: false,
  sortOrder: 1,
}

/** A made-to-order size of the same linked catalogue: a bed, not a piece. */
const ORDER_VARIANT: Variant = {
  ...STOCK_VARIANT,
  id: 'variant-order',
  sizeLabel: 'Sur mesure',
  availability: 'commande',
}

async function seedVariant(variant: Variant): Promise<void> {
  const db = await getDb()
  await db.put('variants', variant)
}

function inventory(
  variantId: string,
  stockId: 'stock1' | 'stock2',
  deltaQty: number,
): StockMovement {
  return {
    id: `inventory-${stockId}-${variantId}`,
    stockId,
    variantId,
    deltaQty,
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
    <SaleSheet open productId={PRODUCT.id} custom={false} onClose={vi.fn()} lang="fr" />,
  )
}

/** The employee screen has the quantities in its store, but must not show them. */
function useEmployeeCatalogue(): void {
  useAppStore.setState({
    products: [PRODUCT],
    variants: [STOCK_VARIANT, STOCK_VARIANT_2],
    // Counted quantities from the owner's ledger, present in the shared store.
    stockMovements: [
      inventory(STOCK_VARIANT.id, 'stock1', 12),
      inventory(STOCK_VARIANT.id, 'stock2', 3),
    ],
    linkedStock: [],
  })
}

function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}

describe('SaleSheet for the linked shop', () => {
  it('shows no purchase price and no Fayda panel', async () => {
    const user = userEvent.setup()
    render(<SaleSheet open productId={null} custom onClose={vi.fn()} lang="fr" />)

    await enterSalePrice(user)

    expect(screen.queryByText(fr('sheet.margin'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.cost'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('settings.costPrice'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.costPending'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.costLater'))).not.toBeInTheDocument()
    // No preset cost chips either — the whole cost field is gone.
    expect(screen.queryByRole('button', { name: /^20\s*000$/ })).not.toBeInTheDocument()
  })

  it('saves the sale with no cost at all', async () => {
    const user = userEvent.setup()
    render(<SaleSheet open productId={null} custom onClose={vi.fn()} lang="fr" />)

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(1)
    expect(snapshot.lines[0]?.costDa).toBeNull()
    expect(snapshot.lines[0]?.unitPriceDa).toBe(40_000)
  })
})

describe('SaleSheet reserve selector for the linked shop', () => {
  it('names the two reserves without ever showing a quantity', () => {
    useEmployeeCatalogue()
    renderStockProduct()

    expect(screen.getByText(fr('stock.source'))).toBeInTheDocument()

    const stock1 = screen.getByRole('button', { name: /Stock 1/ })
    const stock2 = screen.getByRole('button', { name: /Stock 2/ })
    // The store really holds 12 and 3 pieces: they must not reach this screen.
    expect(plain(stock1.textContent ?? '').trim()).toBe(fr('stock.tab1'))
    expect(plain(stock2.textContent ?? '').trim()).toBe(fr('stock.tab2'))
  })

  it('starts on Stock 1 on a fresh device, like the owner', () => {
    useEmployeeCatalogue()
    renderStockProduct()

    // No role default any more: the reserve is always the seller's choice.
    expect(screen.getByRole('button', { name: /Stock 1/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Stock 2/ })).toHaveAttribute('aria-pressed', 'false')
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBeNull()
  })

  it('remembers and submits the reserve the employee chose', async () => {
    const user = userEvent.setup()
    useEmployeeCatalogue()
    renderStockProduct()

    await user.click(screen.getByRole('button', { name: /Stock 1/ }))
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBe('stock1')

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: STOCK_VARIANT.id,
      stockId: 'stock1',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
  })

  it('sells a bed from the chosen reserve as a pending order, with no quantity shown', async () => {
    // The employee sells a bed: the shared stock receives a pending order, and
    // not one piece count reaches his screen — the store holds five.
    await seedVariant(ORDER_VARIANT)
    useAppStore.setState({
      products: [PRODUCT],
      variants: [ORDER_VARIANT],
      stockMovements: [inventory(STOCK_VARIANT.id, 'stock2', 5)],
      linkedStock: [],
    })
    const user = userEvent.setup()
    renderStockProduct()

    expect(screen.getByText(fr('stock.source'))).toBeInTheDocument()
    // Even with the stock in the store, no option carries a number.
    for (const label of [fr('stock.tab1'), fr('stock.tab2')]) {
      const option = screen.getByRole('button', { name: new RegExp(label) })
      expect(plain(option.textContent ?? '').trim()).toBe(label)
    }
    // A bed cart asks for the buyer (both fields optional, never blocking) —
    // plus the ADR 0014 per-line note, identical in both shops.
    expect(screen.getAllByRole('textbox')).toHaveLength(3)

    await user.click(screen.getByRole('button', { name: /Stock 2/ }))
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBe('stock2')

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: ORDER_VARIANT.id,
      stockId: 'stock2',
      deltaQty: 1,
      kind: 'commande',
      active: true,
    })
    // The employee's own ledger carries the order: the owner reads it mirrored.
    expect(useAppStore.getState().stockMovements).toHaveLength(1)
  })
})
