import 'fake-indexeddb/auto'

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatDa } from '@/domain/money'
import type { Product, StockMovement, Variant } from '@/domain/types'
import { translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

// Regression suite for `.scratch/quality/sale.md` (P1-1, P1-2, P2-1, P2-3,
// P2-4, P2-6) and the negotiated-total round trip (P2-2). One test per bug, with
// the persisted sale asserted wherever money reaches the database.

const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

// Base UI's drawer needs a real layout engine; this suite is about the sheet's
// logic, so the drawer becomes a pass-through container.
vi.mock('@/components/ui/drawer', () => {
  const PassThrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  const Header = ({ children }: { children?: ReactNode }) => <header>{children}</header>
  return {
    Drawer: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DrawerClose: PassThrough,
    DrawerFooter: PassThrough,
    DrawerHeader: Header,
    DrawerPanel: PassThrough,
    DrawerPopup: PassThrough,
    DrawerTitle: PassThrough,
  }
})

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

/** Visible text: bidi isolates stripped, every exotic space folded. */
function plain(text: string): string {
  return text
    .replace(/[\u200e\u2068\u2069]/g, '')
    .replace(/[\u00a0\u202f\u2007\u2009]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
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
    stockMovements: [],
    linkedStock: [],
    stockSyncedAt: null,
  })
}

/**
 * The sheet reads the catalogue from the store, but the repository resolves a
 * line's nature from IndexedDB: a submitting test needs the real rows too.
 */
async function seedCatalogueDb(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants'], 'readwrite')
  for (const product of [ORTHO, VITALITY]) tx.objectStore('products').put(product)
  for (const variant of [ORTHO_160, ORTHO_180, VITALITY_140, VITALITY_90]) {
    tx.objectStore('variants').put(variant)
  }
  await tx.done
}

function useCatalogue(): void {
  useAppStore.setState({
    products: [ORTHO, VITALITY],
    variants: [ORTHO_160, ORTHO_180, VITALITY_140, VITALITY_90],
    stockMovements: [],
    linkedStock: [],
  })
}

/** Drops a model from both the sheet's store and the database (mirror refresh). */
async function deleteModel(product: Product, variants: readonly Variant[]): Promise<void> {
  const db = await getDb()
  for (const variant of variants) {
    await db.delete('variants', variant.id)
  }
  await db.delete('products', product.id)
  await act(async () => {
    useAppStore.setState({
      products: useAppStore.getState().products.filter((item) => item.id !== product.id),
      variants: useAppStore
        .getState()
        .variants.filter((variant) => variant.productId !== product.id),
    })
  })
}

beforeEach(async () => {
  localStorage.clear()
  toastAdd.mockClear()
  await clearDatabase()
  await seedCatalogueDb()
  resetStore()
  useCatalogue()
})

afterEach(() => {
  cleanup()
})

const ORTHO: Product = {
  id: 'product-ortho',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const VITALITY: Product = {
  id: 'product-vitality',
  nameFr: 'Matelas Vitality',
  nameAr: 'مرتبة فيتاليتي',
  family: 'matelas',
  emblem: 'springs',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const ORTHO_160: Variant = {
  id: 'variant-ortho-160',
  productId: ORTHO.id,
  sizeLabel: '160×190',
  sellPriceDa: 38_000,
  costPriceDa: 28_000,
  availability: 'stock',
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const ORTHO_180: Variant = {
  ...ORTHO_160,
  id: 'variant-ortho-180',
  sizeLabel: '180×200',
  sellPriceDa: 45_000,
  costPriceDa: 34_000,
  isDefault: false,
  sortOrder: 1,
}

const VITALITY_140: Variant = {
  ...ORTHO_160,
  id: 'variant-vitality-140',
  productId: VITALITY.id,
  sizeLabel: '140×190',
  sellPriceDa: 32_000,
  costPriceDa: 24_000,
}

const VITALITY_90: Variant = {
  ...VITALITY_140,
  id: 'variant-vitality-90',
  sizeLabel: '90×190',
  sellPriceDa: 26_000,
  costPriceDa: 19_000,
  isDefault: false,
  sortOrder: 1,
}

function countedStock(variantId: string, qty: number): StockMovement {
  return {
    id: `inventory-${variantId}`,
    stockId: 'stock1',
    variantId,
    deltaQty: qty,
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

function renderSheet(productId: string) {
  return render(<SaleSheet open productId={productId} custom={false} onClose={vi.fn()} lang="fr" />)
}

function renderFreeSale() {
  return render(<SaleSheet open productId={null} custom onClose={vi.fn()} lang="fr" />)
}

function cta(): HTMLButtonElement {
  return screen.getByRole('button', { name: /VENDU/ }) as HTMLButtonElement
}

/** The amount shown on the VENDU button: the sale's real total. */
function expectSaleTotal(amountDa: number): void {
  expect(plain(cta().textContent ?? '')).toContain(plain(formatDa(amountDa)))
}

/** The tappable amount card that opens the sale-price numpad. */
function totalCard(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[class*="2.5rem"]')
  const button = node?.closest('button')
  if (!button) throw new Error('Total card missing')
  return button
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

/** Types digits on an already open pad, in thousands-friendly chunks. */
async function pressDigits(user: User, digits: string): Promise<void> {
  for (const chunk of digits.match(/000|./g) ?? []) {
    await pressKey(user, chunk)
  }
}

/**
 * Opens the total pad, keys an amount, then leaves it open by default — the very
 * state in which the stale-buffer bug appeared.
 */
async function typeTotal(user: User, digits: string, close = false): Promise<void> {
  await user.click(totalCard())
  await pressDigits(user, digits)
  if (close) await user.click(totalCard())
}

function clickSize(user: User, sizeLabel: string): Promise<void> {
  const chip = document.querySelector<HTMLElement>(`[data-sale-size="${sizeLabel}"]`)
  if (!chip) throw new Error(`Size chip ${sizeLabel} missing`)
  return user.click(chip)
}

async function addProduct(user: User, model: Product): Promise<void> {
  await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
  const row = document.querySelector<HTMLElement>(`[data-picker-row="${model.id}"]`)
  if (!row) throw new Error(`Picker row for ${model.nameFr} missing`)
  await user.click(row)
}

function lineRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-line-key]'))
}

/** Owner's reserve chip: its text without the label, so the number can be read. */
function stockChipCount(stock: 1 | 2): string {
  const label = fr(stock === 1 ? 'stock.tab1' : 'stock.tab2')
  const button = screen.getByRole('button', { name: new RegExp(label) })
  return plain(button.textContent ?? '')
    .replace(label, '')
    .trim()
}

async function confirmSale(user: User): Promise<void> {
  await user.click(cta())
  await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))
}

// ===========================================================================
// P1-1 — the numpad buffer must not survive a cart change
// ===========================================================================
describe('SaleSheet numpad buffer', () => {
  it('starts a fresh entry after a size change, never a concatenation', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    // 3 000 keyed with the pad left open, then 180×200 (+7 000).
    await typeTotal(user, '3000')
    expectSaleTotal(3_000)
    await clickSize(user, '180×200')
    expectSaleTotal(10_000)

    // The next digit opens a new amount, exactly like the ± stepper does.
    await pressKey(user, '5')
    expectSaleTotal(5)
    expect(plain(cta().textContent ?? '')).not.toContain('30 005')
  })

  it('backspace acts on the visible total after a size change', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    await typeTotal(user, '3000')
    await clickSize(user, '180×200')
    expectSaleTotal(10_000)

    await pressKey(user, fr('common.backspace'))
    // A backspace on 10 000 gives 1 000, not « 300 » from the stale buffer.
    expectSaleTotal(1_000)
  })

  it('persists the amount keyed after the size change', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    await typeTotal(user, '90000')
    await clickSize(user, '180×200')
    expectSaleTotal(97_000)

    // The operator re-enters 50 000 from scratch.
    await pressDigits(user, '50000')
    expectSaleTotal(50_000)
    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.payments.reduce((sum, payment) => sum + payment.amountDa, 0)).toBe(50_000)
    expect(snapshot.lines[0]).toMatchObject({ variantId: ORTHO_180.id, sizeLabel: '180×200' })
  })

  it('starts a fresh entry after adding a product', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    await typeTotal(user, '3000')
    await addProduct(user, VITALITY)
    // 38 000 + 32 000 catalogue, minus the 35 000 negotiated difference.
    expectSaleTotal(35_000)

    await pressKey(user, '5')
    expectSaleTotal(5)
    expect(plain(cta().textContent ?? '')).not.toContain('30 005')
  })

  it('starts a fresh entry after removing a line', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    await addProduct(user, VITALITY)
    expectSaleTotal(70_000)

    await typeTotal(user, '3000')
    expectSaleTotal(3_000)

    const removes = screen.getAllByRole('button', { name: fr('sheet.remove') })
    const removeActive = removes[1]
    if (!removeActive) throw new Error('Second row remove button missing')
    await user.click(removeActive)

    await pressKey(user, '5')
    expectSaleTotal(5)
    expect(plain(cta().textContent ?? '')).not.toContain('30 005')
  })
})

// ===========================================================================
// P1-2 — a line whose variant left the catalogue is never sold
// ===========================================================================
describe('SaleSheet ghost catalogue line', () => {
  it('shows the empty state and disables the CTA when every variant is gone', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    // The owner deletes the model (or the vendeur mirror refreshes) mid-sale.
    await deleteModel(ORTHO, [ORTHO_160, ORTHO_180])

    const empty = document.querySelector('[data-sale-empty]')
    expect(empty).not.toBeNull()
    expect(plain(empty?.textContent ?? '')).toContain(plain(fr('sheet.noSize')))
    expect(cta()).toBeDisabled()

    // A disabled CTA cannot write a sale: no ghost ticket, no silent stock hole.
    await user.click(cta())
    expect(useAppStore.getState().sales).toHaveLength(0)
    expect(await loadSnapshot()).toMatchObject({ sales: [], lines: [], stockMovements: [] })
  })

  it('re-resolves on the default size when only the selected variant disappears', async () => {
    renderSheet(ORTHO.id)
    expectSaleTotal(38_000)

    await act(async () => {
      useAppStore.setState({ variants: [ORTHO_180] })
    })

    await waitFor(() => expectSaleTotal(45_000))
    expect(document.querySelector('[data-sale-empty]')).toBeNull()
    expect(cta()).not.toBeDisabled()
  })

  it('blocks the cart, then lets the operator remove the dead line and sell the rest', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    await addProduct(user, VITALITY)
    expect(lineRows()).toHaveLength(2)

    await deleteModel(VITALITY, [VITALITY_140, VITALITY_90])

    // The active line's model is gone: empty state, CTA off, nothing is written.
    expect(document.querySelector('[data-sale-empty]')).not.toBeNull()
    expect(cta()).toBeDisabled()
    await user.click(cta())
    expect(useAppStore.getState().sales).toHaveLength(0)

    // Removing the dead row leaves a sellable cart that takes its stock impact.
    await user.click(screen.getAllByRole('button', { name: fr('sheet.remove') })[1] as Element)
    expect(cta()).not.toBeDisabled()
    expectSaleTotal(38_000)
    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(1)
    expect(snapshot.lines[0]).toMatchObject({ variantId: ORTHO_160.id, sizeLabel: '160×190' })
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: ORTHO_160.id,
      stockId: 'stock1',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
  })

  it('refuses a ghost line when a loss hold was started before the deletion', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    // A loss sale: 20 000 against a 28 000 purchase price, armed with a motif.
    await typeTotal(user, '20000', true)
    expectSaleTotal(20_000)
    await user.click(cta())
    await user.click(screen.getByRole('button', { name: fr('motif.destockage') }))

    // The hold timer is the one path that can fire long after this render.
    const hold = screen.getByRole('button', { name: fr('sheet.holdToConfirm') })
    fireEvent.pointerDown(hold)
    await deleteModel(ORTHO, [ORTHO_160, ORTHO_180])

    // The timer fires on the stale render; `submit` re-reads the live catalogue
    // and refuses instead of writing a ticket with a dead variantId.
    await waitFor(() => expect(toastAdd).toHaveBeenCalled(), { timeout: 2500 })
    expect(toastAdd).toHaveBeenCalledWith({ title: fr('toast.error'), type: 'error' })
    expect(useAppStore.getState().sales).toHaveLength(0)
    const snapshot = await loadSnapshot()
    expect(snapshot.sales).toHaveLength(0)
    expect(snapshot.lines).toHaveLength(0)
    expect(snapshot.stockMovements).toHaveLength(0)
  })
})

// ===========================================================================
// P2-3 — removing a line must never raise the amount due
// ===========================================================================
describe('SaleSheet remove-line total', () => {
  it('keeps the negotiated discount instead of resetting to the catalogue', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    await addProduct(user, VITALITY)
    expectSaleTotal(70_000)

    // 70 000 negotiated to 50 000: a 20 000 discount.
    await typeTotal(user, '50000', true)
    expectSaleTotal(50_000)

    const removes = screen.getAllByRole('button', { name: fr('sheet.remove') })
    const removeActive = removes[1]
    if (!removeActive) throw new Error('Second row remove button missing')
    await user.click(removeActive)

    // 38 000 catalogue + the −20 000 negotiation (the old code charged 38 000).
    expectSaleTotal(18_000)
    expect(plain(cta().textContent ?? '')).not.toContain(plain(formatDa(38_000)))
  })

  it('never raises the amount due: the residual negotiation is floored, not reset', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    await addProduct(user, VITALITY)

    // 70 000 negotiated to 30 000; the removed line is worth 32 000 catalogue.
    await typeTotal(user, '30000', true)
    const removes = screen.getAllByRole('button', { name: fr('sheet.remove') })
    await user.click(removes[1] as Element)

    // max(0, 30 000 − 32 000) = 0, never 38 000. The loss panel and its hold
    // guard watch the write, so nothing is taken silently.
    expectSaleTotal(0)
    expect(plain(cta().textContent ?? '')).not.toContain(plain(formatDa(38_000)))
  })
})

// ===========================================================================
// P2-4 — one shelf is counted once, however many lines sell it
// ===========================================================================
describe('SaleSheet reserve count', () => {
  it('does not double the shelf count when the same size is on two lines', async () => {
    useAppStore.setState({
      stockMovements: [countedStock(ORTHO_160.id, 12)],
      linkedStock: [],
    })
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    expect(stockChipCount(1)).toBe('12')

    // The same model twice: two real pieces out of the same 12-piece shelf.
    await addProduct(user, ORTHO)
    expect(lineRows()).toHaveLength(2)
    expect(stockChipCount(1)).toBe('12')
  })

  it('sums distinct sizes once each', async () => {
    useAppStore.setState({
      stockMovements: [countedStock(ORTHO_160.id, 12), countedStock(ORTHO_180.id, 3)],
      linkedStock: [],
    })
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    await addProduct(user, ORTHO)
    await clickSize(user, '180×200')
    expect(stockChipCount(1)).toBe('15')
  })
})

// ===========================================================================
// P2-1 — a free sale has no catalogue price, so it shows no fake badge
// ===========================================================================
describe('SaleSheet total badge', () => {
  it('shows no surcharge badge on a free sale', async () => {
    const user = userEvent.setup()
    renderFreeSale()

    await pressDigits(user, '40000')
    expectSaleTotal(40_000)

    const body = plain(document.body.textContent ?? '')
    // No catalogue value exists: the amount is not a « + » surcharge, and there
    // is no discount either.
    expect(body).not.toContain(`+${plain(formatDa(40_000))}`)
    expect(body).not.toContain('Remise')
  })

  it('still shows the real discount on a catalogue sale', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    await user.click(screen.getByRole('button', { name: /−2\s*000/ }))
    expectSaleTotal(36_000)

    const expected = plain(translate('fr', 'sheet.discountBadge', { amount: formatDa(2_000) }))
    expect(plain(document.body.textContent ?? '')).toContain(expected)
  })
})

// ===========================================================================
// P2-6 — the add-product picker announces the model's entry price
// ===========================================================================
describe('SaleSheet add-product picker price', () => {
  it('shows the cheapest size under « dès », like the catalogue card', async () => {
    // The owner starred the expensive size: it is the model's default.
    useAppStore.setState({
      variants: [
        { ...ORTHO_160, isDefault: false },
        { ...ORTHO_180, isDefault: true },
      ],
    })
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    // The sheet still opens on the default size…
    expectSaleTotal(45_000)

    await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
    const row = document.querySelector<HTMLElement>(`[data-picker-row="${ORTHO.id}"]`)
    const text = plain(row?.textContent ?? '')
    // …but « dès » means « from »: the cheapest size, never the default's price.
    expect(text).toContain(plain(formatDa(38_000)))
    expect(text).not.toContain(plain(formatDa(45_000)))
  })
})

// ===========================================================================
// P2-2 — a size round trip returns to the negotiated total
// ===========================================================================
describe('SaleSheet negotiated total across sizes', () => {
  it('returns to the negotiated total after a cheaper then back round trip', async () => {
    const user = userEvent.setup()
    renderSheet(VITALITY.id)

    // 140×190 at 32 000 negotiated down to 5 000 (a −27 000 discount).
    await typeTotal(user, '5000', true)
    expectSaleTotal(5_000)

    // 90×190 costs 26 000: the −6 000 difference floors the total at zero…
    await clickSize(user, '90×190')
    expectSaleTotal(0)

    // …but the negotiation is kept, so coming back restores the 5 000 deal.
    await clickSize(user, '140×190')
    expectSaleTotal(5_000)
  })

  it('keeps the negotiated discount when moving to a more expensive size', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    // 38 000 negotiated to 36 000, then 180×200 (+7 000).
    await typeTotal(user, '36000', true)
    await clickSize(user, '180×200')
    expectSaleTotal(43_000)
  })
})
