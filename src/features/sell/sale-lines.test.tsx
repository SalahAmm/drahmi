import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatDa } from '@/domain/money'
import type { Product, Variant } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

// The toast is not part of this fix: capture it instead of rendering it.
const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

// Base UI's drawer needs a real layout engine; the line logic is what this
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

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

/** Visible text without the bidi isolates that wrap amounts. */
function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
}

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
  for (const product of [ORTHO, VITALITY]) {
    tx.objectStore('products').put(product)
  }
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

function renderSheet(productId: string, lang: 'fr' | 'ar' = 'fr') {
  return render(
    <SaleSheet open productId={productId} custom={false} onClose={vi.fn()} lang={lang} />,
  )
}

/** The size section header names the model it edits: « Taille · Niva ». */
function sizeHeader(model: Product): string {
  return `${fr('sheet.size')} · ${model.nameFr}`
}

/** Every item row carries its line key, which is what tells them apart. */
function lineRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-line-key]'))
}

function rowFor(model: Product): HTMLElement {
  const row = lineRows().find((element) => (element.textContent ?? '').includes(model.nameFr))
  if (!row) throw new Error(`Cart row for ${model.nameFr} missing`)
  return row
}

/** The tappable part of the row, the one that hands the rail to that line. */
function lineButtonFor(model: Product): HTMLElement {
  return within(rowFor(model)).getByRole('button', {
    name: new RegExp(model.nameFr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  })
}

/** Asserts the amount shown on the VENDU button, the sale's real total. */
function expectSaleTotal(amountDa: number): void {
  const cta = screen.getByRole('button', { name: /VENDU/ })
  expect(plain(cta.textContent ?? '')).toContain(plain(formatDa(amountDa)))
}

async function addProduct(user: ReturnType<typeof userEvent.setup>, model: Product): Promise<void> {
  await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
  await user.click(screen.getByRole('button', { name: new RegExp(model.nameFr) }))
}

function clickSize(user: ReturnType<typeof userEvent.setup>, sizeLabel: string): Promise<void> {
  return user.click(screen.getByRole('button', { name: new RegExp(sizeLabel) }))
}

describe('SaleSheet multi-product lines', () => {
  it('sizes the second line independently, keeps the negotiated total, and submits both lines', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    // The opened model is line 1 and the only line being sized.
    expect(screen.getByText(sizeHeader(ORTHO))).toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.items'))).toBeNull()
    expectSaleTotal(38_000)

    await addProduct(user, VITALITY)

    // Adding a product makes its line the active one: the rail names it and the
    // row shows the selection without a second tap.
    expect(screen.getByText(sizeHeader(VITALITY))).toBeInTheDocument()
    expect(rowFor(VITALITY)).toHaveAttribute('data-line-active', 'true')
    expect(rowFor(ORTHO)).toHaveAttribute('data-line-active', 'false')
    expect(lineButtonFor(VITALITY)).toHaveAttribute('aria-pressed', 'true')
    expect(lineButtonFor(ORTHO)).toHaveAttribute('aria-pressed', 'false')
    expect(plain(rowFor(VITALITY).textContent ?? '')).toContain('140×190')
    expectSaleTotal(70_000)

    // The regression: changing line 2's size must leave line 1 untouched.
    await clickSize(user, '90×190')
    expect(plain(rowFor(VITALITY).textContent ?? '')).toContain('90×190')
    expect(plain(rowFor(VITALITY).textContent ?? '')).toContain(plain(formatDa(26_000)))
    expect(plain(rowFor(ORTHO).textContent ?? '')).toContain('160×190')
    expect(plain(rowFor(ORTHO).textContent ?? '')).toContain(plain(formatDa(38_000)))
    expectSaleTotal(64_000)

    // Tapping the first row hands the size rail back to line 1.
    await user.click(lineButtonFor(ORTHO))
    expect(screen.getByText(sizeHeader(ORTHO))).toBeInTheDocument()
    expect(lineButtonFor(ORTHO)).toHaveAttribute('aria-pressed', 'true')
    expect(lineButtonFor(VITALITY)).toHaveAttribute('aria-pressed', 'false')

    // Negotiate the cart down by 2 000, then re-size line 1: the discount is
    // preserved and line 2 keeps its own size, price and cost.
    await user.click(screen.getByRole('button', { name: /−2\s*000/ }))
    expectSaleTotal(62_000)
    await clickSize(user, '180×200')
    expect(plain(rowFor(ORTHO).textContent ?? '')).toContain('180×200')
    expect(plain(rowFor(VITALITY).textContent ?? '')).toContain('90×190')
    expect(plain(rowFor(VITALITY).textContent ?? '')).toContain(plain(formatDa(26_000)))
    // 45 000 + 26 000 - 2 000 negotiated.
    expectSaleTotal(69_000)

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(2)
    const orthoLine = snapshot.lines.find((line) => line.variantId === ORTHO_180.id)
    const vitalityLine = snapshot.lines.find((line) => line.variantId === VITALITY_90.id)
    // One line per product, each with the size it was given, and line 1 was
    // never rewritten by line 2's changes.
    expect(orthoLine).toMatchObject({
      sizeLabel: '180×200',
      unitPriceDa: 45_000,
      costDa: 34_000,
      qty: 1,
    })
    expect(vitalityLine).toMatchObject({
      sizeLabel: '90×190',
      unitPriceDa: 26_000,
      costDa: 19_000,
      qty: 1,
    })
    expect(snapshot.lines.some((line) => line.variantId === ORTHO_160.id)).toBe(false)

    // The negotiated 2 000 discount is still there: the two net lines add up to
    // the paid total, not to the catalogue sum.
    const paidDa = snapshot.lines.reduce(
      (sum, line) => sum + line.unitPriceDa * line.qty - line.discountDa,
      0,
    )
    expect(paidDa).toBe(69_000)
    expect(snapshot.payments.reduce((sum, payment) => sum + payment.amountDa, 0)).toBe(69_000)
  })

  it('hands the size rail back to the first line when the active line is removed', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)
    await addProduct(user, VITALITY)
    expect(screen.getByText(sizeHeader(VITALITY))).toBeInTheDocument()
    expect(lineRows()).toHaveLength(2)

    const removes = screen.getAllByRole('button', { name: fr('sheet.remove') })
    const removeActive = removes[1]
    if (!removeActive) throw new Error('Second row remove button missing')
    await user.click(removeActive)

    // The remaining line is now the only line and the one being sized; a cart
    // of one needs no list, so the rows give way to the size section.
    expect(lineRows()).toHaveLength(0)
    expect(screen.getByText(sizeHeader(ORTHO))).toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.items'))).toBeNull()
    expectSaleTotal(38_000)
  })

  it('localizes the sized model in the size header (AR)', () => {
    render(
      <I18nProvider language="ar">
        <SaleSheet open productId={ORTHO.id} custom={false} onClose={vi.fn()} lang="ar" />
      </I18nProvider>,
    )

    expect(
      screen.getByText(`${translate('ar', 'sheet.size')} · ${ORTHO.nameAr}`),
    ).toBeInTheDocument()
  })

  it('keeps the free sale on a single custom line with no size section', () => {
    render(<SaleSheet open productId={null} custom onClose={vi.fn()} lang="fr" />)

    // No catalogue line, so nothing to size and no line to add: the custom line
    // stays line 0 and the size UI never appears.
    expect(screen.queryByText(/^Taille · /)).toBeNull()
    expect(screen.queryByText(fr('sheet.items'))).toBeNull()
    expect(screen.queryByRole('button', { name: fr('sheet.addItem') })).toBeNull()
  })
})
