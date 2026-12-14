import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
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

const role = vi.hoisted(() => ({ vendeur: false }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

// The toast is not the subject: capture it instead of rendering it.
const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

// Base UI's drawer needs a real layout engine. The size/colour logic is what
// this suite covers, so the drawer becomes a pass-through container; the header
// keeps a landmark so the sticky subtitle can be asserted.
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

/** Visible text without the bidi marks that wrap sizes and amounts. */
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

/**
 * The sheet reads the catalogue from the store, but the repository resolves a
 * line's nature from IndexedDB: a submitting test needs the real rows too.
 */
async function seedCatalogueDb(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants'], 'readwrite')
  for (const product of PRODUCTS) tx.objectStore('products').put(product)
  for (const variant of VARIANTS) tx.objectStore('variants').put(variant)
  await tx.done
}

function resetStore(): void {
  useAppStore.setState({
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: PRODUCTS,
    variants: VARIANTS,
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

beforeEach(async () => {
  localStorage.clear()
  role.vendeur = false
  toastAdd.mockClear()
  await clearDatabase()
  await seedCatalogueDb()
  resetStore()
})

afterEach(() => {
  cleanup()
})

// ---------------------------------------------------------------------------
// Catalogue fixtures
//
// `NIVA` is the coloured bed: 4 distinct sizes, 2 colours, 4 shades, and a
// shade that only exists on some sizes (to exercise the fallback contract).
// `ORTHO` is a legacy colourless mattress: today's behaviour must not move.
// `SIMPLE` has one colour and one shade: no colour UI at all.
// ---------------------------------------------------------------------------

const NIVA: Product = {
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

const ORTHO: Product = {
  id: 'product-ortho',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const SIMPLE: Product = {
  id: 'product-simple',
  nameFr: 'Matelas Simple',
  nameAr: 'مرتبة بسيطة',
  family: 'matelas',
  emblem: 'matelas',
  pinned: false,
  sortOrder: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** One colour, three shades, one size: the shade grid with no colour row. */
const TRIO: Product = {
  id: 'product-trio',
  nameFr: 'Matelas Trio',
  nameAr: 'مرتبة تريو',
  family: 'matelas',
  emblem: 'matelas',
  pinned: false,
  sortOrder: 3,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** One size, one shade: the colour must not add any picker at all. */
const MONO: Product = {
  id: 'product-mono',
  nameFr: 'Matelas Mono',
  nameAr: 'مرتبة مونو',
  family: 'matelas',
  emblem: 'matelas',
  pinned: false,
  sortOrder: 4,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** Coloured made-to-order bed: its sale creates a pending order, not a shelf exit. */
const PENDING: Product = {
  id: 'product-alia',
  nameFr: 'Lit Alia',
  nameAr: 'سرير علياء',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 5,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const PRODUCTS = [NIVA, ORTHO, SIMPLE, TRIO, MONO, PENDING]

interface VariantInput {
  id: string
  product: Product
  sizeLabel: string
  sellPriceDa: number
  costPriceDa: number
  isDefault?: boolean
  availability?: Variant['availability']
  optionFamily?: string
  optionFamilyAr?: string
  optionLabel?: string
  optionLabelAr?: string
  optionHex?: string
}

function variant(input: VariantInput): Variant {
  const base = {
    id: input.id,
    productId: input.product.id,
    sizeLabel: input.sizeLabel,
    sellPriceDa: input.sellPriceDa,
    costPriceDa: input.costPriceDa,
    availability: input.availability ?? ('stock' as const),
    isDefault: input.isDefault ?? false,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  if (input.optionFamily == null) return base
  return { ...base, ...optionSnapshotFixture(input) }
}

function optionSnapshotFixture(
  input: VariantInput,
): Pick<
  Variant,
  'optionFamily' | 'optionFamilyAr' | 'optionLabel' | 'optionLabelAr' | 'optionHex'
> {
  return {
    optionFamily: input.optionFamily ?? null,
    optionFamilyAr: input.optionFamilyAr ?? null,
    optionLabel: input.optionLabel ?? null,
    optionLabelAr: input.optionLabelAr ?? null,
    optionHex: input.optionHex ?? null,
  }
}

/**
 * `sortOrder` is flattened exactly like `flattenSortOrder` does: size groups,
 * then colours, then shades. Beige Sable is the model's default shade.
 */
const RAW_VARIANTS: Variant[] = [
  // 160×190 — Beige sable (default), Beige lin, Bleu nuit, Bleu ciel.
  variant({
    id: 'niva-160-sable',
    product: NIVA,
    sizeLabel: '160×190',
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    isDefault: true,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Sable',
    optionHex: '#D8C3A5',
  }),
  variant({
    id: 'niva-160-lin',
    product: NIVA,
    sizeLabel: '160×190',
    sellPriceDa: 39_000,
    costPriceDa: 29_000,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Lin',
    optionHex: '#CBB79E',
  }),
  variant({
    id: 'niva-160-nuit',
    product: NIVA,
    sizeLabel: '160×190',
    sellPriceDa: 40_000,
    costPriceDa: 30_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Nuit',
    optionHex: '#1F3A5F',
  }),
  variant({
    id: 'niva-160-ciel',
    product: NIVA,
    sizeLabel: '160×190',
    sellPriceDa: 41_000,
    costPriceDa: 31_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Ciel',
    optionHex: '#9FC5E8',
  }),
  // 180×200 — same four shades at a higher price.
  variant({
    id: 'niva-180-sable',
    product: NIVA,
    sizeLabel: '180×200',
    sellPriceDa: 45_000,
    costPriceDa: 34_000,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Sable',
    optionHex: '#D8C3A5',
  }),
  variant({
    id: 'niva-180-lin',
    product: NIVA,
    sizeLabel: '180×200',
    sellPriceDa: 46_000,
    costPriceDa: 35_000,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Lin',
    optionHex: '#CBB79E',
  }),
  variant({
    id: 'niva-180-nuit',
    product: NIVA,
    sizeLabel: '180×200',
    sellPriceDa: 47_000,
    costPriceDa: 36_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Nuit',
    optionHex: '#1F3A5F',
  }),
  variant({
    id: 'niva-180-ciel',
    product: NIVA,
    sizeLabel: '180×200',
    sellPriceDa: 48_000,
    costPriceDa: 37_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Ciel',
    optionHex: '#9FC5E8',
  }),
  // 200×200 — Beige lin is gone, Beige sable stays.
  variant({
    id: 'niva-200-sable',
    product: NIVA,
    sizeLabel: '200×200',
    sellPriceDa: 54_000,
    costPriceDa: 42_000,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Sable',
    optionHex: '#D8C3A5',
  }),
  variant({
    id: 'niva-200-nuit',
    product: NIVA,
    sizeLabel: '200×200',
    sellPriceDa: 56_000,
    costPriceDa: 44_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Nuit',
    optionHex: '#1F3A5F',
  }),
  // 90×90 — no Beige at all: a size tap from Beige lin must fall back to the
  // size's first variant (Bleu nuit).
  variant({
    id: 'niva-90-nuit',
    product: NIVA,
    sizeLabel: '90×90',
    sellPriceDa: 30_000,
    costPriceDa: 22_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Nuit',
    optionHex: '#1F3A5F',
  }),
  variant({
    id: 'niva-90-ciel',
    product: NIVA,
    sizeLabel: '90×90',
    sellPriceDa: 31_000,
    costPriceDa: 23_000,
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Ciel',
    optionHex: '#9FC5E8',
  }),
  // Legacy mattress, no colour at all: two distinct sizes.
  variant({
    id: 'ortho-160',
    product: ORTHO,
    sizeLabel: '160×190',
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    isDefault: true,
  }),
  variant({
    id: 'ortho-180',
    product: ORTHO,
    sizeLabel: '180×200',
    sellPriceDa: 45_000,
    costPriceDa: 34_000,
  }),
  // One colour, one shade: the colour block must stay hidden.
  variant({
    id: 'simple-160-perle',
    product: SIMPLE,
    sizeLabel: '160×190',
    sellPriceDa: 30_000,
    costPriceDa: 21_000,
    isDefault: true,
    optionFamily: 'Gris',
    optionFamilyAr: 'رمادي',
    optionLabel: 'Perle',
    optionHex: '#B9BCC0',
  }),
  variant({
    id: 'simple-180-perle',
    product: SIMPLE,
    sizeLabel: '180×200',
    sellPriceDa: 35_000,
    costPriceDa: 25_000,
    optionFamily: 'Gris',
    optionFamilyAr: 'رمادي',
    optionLabel: 'Perle',
    optionHex: '#B9BCC0',
  }),
  // Trio — one size, one colour, three shades: the grid without colour rows.
  variant({
    id: 'trio-160-sable',
    product: TRIO,
    sizeLabel: '160×200',
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    isDefault: true,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Sable',
    optionHex: '#D8C3A5',
  }),
  variant({
    id: 'trio-160-lin',
    product: TRIO,
    sizeLabel: '160×200',
    sellPriceDa: 39_000,
    costPriceDa: 29_000,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Lin',
    optionHex: '#CBB79E',
  }),
  variant({
    id: 'trio-160-clair',
    product: TRIO,
    sizeLabel: '160×200',
    sellPriceDa: 40_000,
    costPriceDa: 30_000,
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Clair',
    optionHex: '#F5F0E6',
  }),
  // Mono — one size, one shade: the colour is only written, never chosen.
  variant({
    id: 'mono-140-perle',
    product: MONO,
    sizeLabel: '140×190',
    sellPriceDa: 30_000,
    costPriceDa: 21_000,
    isDefault: true,
    optionFamily: 'Gris',
    optionFamilyAr: 'رمادي',
    optionLabel: 'Perle',
    optionHex: '#B9BCC0',
  }),
  // Alia — a coloured made-to-order bed: its sale enters the stock as a
  // pending order (`commande`), never as a shelf exit.
  variant({
    id: 'alia-160-sable',
    product: PENDING,
    sizeLabel: '160×200',
    sellPriceDa: 55_000,
    costPriceDa: 42_000,
    isDefault: true,
    availability: 'commande',
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Sable',
    optionHex: '#D8C3A5',
  }),
  variant({
    id: 'alia-160-nuit',
    product: PENDING,
    sizeLabel: '160×200',
    sellPriceDa: 56_000,
    costPriceDa: 43_000,
    availability: 'commande',
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Nuit',
    optionHex: '#1F3A5F',
  }),
]

/**
 * The array order above **is** the display order: `sortOrder` is flattened by
 * `flattenSortOrder` (size groups, then colours, then shades) and the readers
 * sort on it. Two variants sharing one `sortOrder` would sort on their ids.
 */
const VARIANTS: Variant[] = RAW_VARIANTS.map((item, index) => ({ ...item, sortOrder: index }))

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type User = ReturnType<typeof userEvent.setup>

function renderSheet(productId: string) {
  return render(<SaleSheet open productId={productId} custom={false} onClose={vi.fn()} lang="fr" />)
}

/** The sticky header's whole text: title + `Ligne n sur m` + resolved variant. */
function headerText(): string {
  return plain(document.querySelector('header')?.textContent ?? '')
}

function sizeChips(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-sale-size]'))
}

function sizeChip(sizeLabel: string): HTMLElement {
  const chip = document.querySelector<HTMLElement>(`[data-sale-size="${sizeLabel}"]`)
  if (!chip) throw new Error(`Size chip ${sizeLabel} missing`)
  return chip
}

function colourRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-sale-color]'))
}

function colourRow(family: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-sale-color="${family}"]`)
  if (!row) throw new Error(`Colour row ${family} missing`)
  return row
}

function shadeCards(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-sale-shade]'))
}

function shadeCard(fullLabel: string): HTMLElement {
  return screen.getByRole('button', { name: fullLabel })
}

/** The selected shade of the active line, via the QA hook. */
function activeShadeLabel(): string | null {
  const active = document.querySelector<HTMLElement>('[data-sale-shade-active="true"]')
  return active?.getAttribute('data-sale-shade') ?? null
}

function activeVariantId(): string | null {
  const active = document.querySelector<HTMLElement>('[data-sale-variant]')
  return active?.getAttribute('data-sale-variant') ?? null
}

function lineRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-line-key]'))
}

function rowText(index: number): string {
  const row = lineRows()[index]
  if (!row) throw new Error(`Cart line ${index} missing`)
  return plain(row.textContent ?? '')
}

/** Asserts the amount shown on the VENDU button, the sale's real total. */
function expectSaleTotal(amountDa: number): void {
  const cta = screen.getByRole('button', { name: /VENDU/ })
  expect(plain(cta.textContent ?? '')).toContain(plain(formatDa(amountDa)))
}

function clickSize(user: User, sizeLabel: string): Promise<void> {
  return user.click(sizeChip(sizeLabel))
}

describe('SaleSheet colours — size rail and nuancier', () => {
  it('renders one size chip per distinct size and the active colour shades', () => {
    renderSheet(NIVA.id)

    // Four distinct sizes, never twelve variants.
    expect(sizeChips()).toHaveLength(4)
    expect(sizeChips().map((chip) => chip.getAttribute('data-sale-size'))).toEqual([
      '160×190',
      '180×200',
      '200×200',
      '90×90',
    ])

    // Two colour rows, the selected one open; its two shades are in the grid.
    expect(colourRows()).toHaveLength(2)
    expect(colourRow('Beige')).toHaveAttribute('data-sale-color-open', 'true')
    expect(colourRow('Bleu')).toHaveAttribute('data-sale-color-open', 'false')
    expect(shadeCards()).toHaveLength(2)
    expect(activeShadeLabel()).toBe('Sable')
    expect(activeVariantId()).toBe('niva-160-sable')

    // The header writes the resolved variant, never truncated.
    expect(headerText()).toContain(fr('sheet.size'))
    expect(headerText()).toContain('160×190')
    expect(headerText()).toContain('Beige Sable')
    expectSaleTotal(38_000)
  })

  it('picks a shade on the active line and moves the total by that shade price', async () => {
    const user = userEvent.setup()
    renderSheet(NIVA.id)

    await user.click(shadeCard('Beige Lin'))

    expect(activeShadeLabel()).toBe('Lin')
    expect(activeVariantId()).toBe('niva-160-lin')
    expect(headerText()).toContain('Beige Lin')
    expectSaleTotal(39_000)

    // A negotiated discount survives a shade change: only the line's price
    // difference moves the total.
    await user.click(screen.getByRole('button', { name: /−2\s*000/ }))
    expectSaleTotal(37_000)
    await user.click(shadeCard('Beige Sable'))
    expectSaleTotal(36_000)
    expect(activeVariantId()).toBe('niva-160-sable')
  })

  it('opens a closed colour and selects its first shade in one tap', async () => {
    const user = userEvent.setup()
    renderSheet(NIVA.id)

    await user.click(colourRow('Bleu'))

    expect(colourRow('Bleu')).toHaveAttribute('data-sale-color-open', 'true')
    expect(colourRow('Beige')).toHaveAttribute('data-sale-color-open', 'false')
    expect(activeShadeLabel()).toBe('Nuit')
    expect(activeVariantId()).toBe('niva-160-nuit')
    expect(headerText()).toContain('Bleu Nuit')
    expectSaleTotal(40_000)

    // The closed colour names the number of shades it hides.
    expect(plain(colourRow('Beige').textContent ?? '')).toContain(
      translate('fr', 'common.shadeCount', { n: 2 }),
    )
  })

  it('keeps the shade across a size change, then falls back by colour then first variant', async () => {
    const user = userEvent.setup()
    renderSheet(NIVA.id)

    await user.click(shadeCard('Beige Lin'))
    await clickSize(user, '180×200')

    // Same colour and same shade exist at 180×200: nothing changes but the size.
    expect(activeVariantId()).toBe('niva-180-lin')
    expect(headerText()).toContain('180×200')
    expect(headerText()).toContain('Beige Lin')

    await clickSize(user, '200×200')

    // Beige lin is gone from 200×200: the colour's first shade takes over.
    // Each colour holds one shade there, so the rows are direct selections.
    expect(headerText()).toContain('Beige Sable')
    expect(colourRows()).toHaveLength(2)
    expect(shadeCards()).toHaveLength(0)
    expect(colourRow('Beige')).toHaveAttribute('data-sale-color-open', 'true')

    await clickSize(user, '90×90')

    // No Beige at all: the size's first variant resolves, never a dead end.
    expect(activeVariantId()).toBe('niva-90-nuit')
    expect(headerText()).toContain('Bleu Nuit')
    expect(colourRows()).toHaveLength(0)
    expect(shadeCards()).toHaveLength(2)
    // A single colour keeps its name written above the grid.
    expect(
      screen.getByText(`Bleu · ${translate('fr', 'common.shadeCount', { n: 2 })}`),
    ).toBeInTheDocument()
  })

  it('gives every added line its own size and shade', async () => {
    const user = userEvent.setup()
    renderSheet(NIVA.id)

    // The same model is addable twice: two lines, two shades (D-B3).
    await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
    const pickerRow = document.querySelector<HTMLElement>('[data-picker-row="product-niva"]')
    if (!pickerRow) throw new Error('Picker row for Niva missing')
    await user.click(pickerRow)

    expect(lineRows()).toHaveLength(2)
    // The added line becomes the active one.
    expect(lineRows()[1]).toHaveAttribute('data-line-active', 'true')
    expect(headerText()).toContain(translate('fr', 'sheet.lineOf', { n: 2, total: 2 }))

    await user.click(colourRow('Bleu'))
    await user.click(shadeCard('Bleu Ciel'))
    await clickSize(user, '180×200')

    // Line 2 follows its own shade and size…
    expect(rowText(1)).toContain('180×200 · Bleu Ciel')
    // …and line 1 is untouched.
    expect(rowText(0)).toContain('160×190 · Beige Sable')
    expectSaleTotal(38_000 + 48_000)

    // Tapping line 1 hands the picker back to it.
    const firstLineButton = lineRows()[0]?.querySelector<HTMLElement>('button')
    if (!firstLineButton) throw new Error('First line button missing')
    await user.click(firstLineButton)
    expect(headerText()).toContain('Beige Sable')
    expect(headerText()).toContain(translate('fr', 'sheet.lineOf', { n: 1, total: 2 }))
  })

  it('submits the five colour snapshots of every catalogue line', async () => {
    const user = userEvent.setup()
    renderSheet(NIVA.id)

    await user.click(screen.getByRole('button', { name: fr('sheet.addItem') }))
    const pickerRow = document.querySelector<HTMLElement>('[data-picker-row="product-niva"]')
    if (!pickerRow) throw new Error('Picker row for Niva missing')
    await user.click(pickerRow)

    await user.click(colourRow('Bleu'))
    await user.click(shadeCard('Bleu Ciel'))
    await clickSize(user, '180×200')

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(2)
    const first = snapshot.lines.find((line) => line.variantId === 'niva-160-sable')
    const second = snapshot.lines.find((line) => line.variantId === 'niva-180-ciel')

    // The ticket keeps the exact shade it was sold in.
    expect(first).toMatchObject({
      sizeLabel: '160×190',
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Sable',
      optionHex: '#D8C3A5',
    })
    expect(second).toMatchObject({
      sizeLabel: '180×200',
      optionFamily: 'Bleu',
      optionFamilyAr: 'أزرق',
      optionLabel: 'Ciel',
      optionHex: '#9FC5E8',
      unitPriceDa: 48_000,
    })

    // …and each line leaves its own stock impact: the shade identity travels in
    // the movement's `variantId`, so the shelf and the pending orders stay per
    // shade (SPEC §3, BRIEF §4.3).
    const movements = snapshot.stockMovements
    expect(movements).toHaveLength(2)
    expect(movements.find((row) => row.saleLineId === first?.id)).toMatchObject({
      variantId: 'niva-160-sable',
      stockId: 'stock1',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
    expect(movements.find((row) => row.saleLineId === second?.id)).toMatchObject({
      variantId: 'niva-180-ciel',
      stockId: 'stock1',
      deltaQty: -1,
      kind: 'vente',
      active: true,
    })
  })

  it('hides the colour block for a model with one colour and one shade', () => {
    renderSheet(SIMPLE.id)

    // The size rail stays: two sizes with the same shade.
    expect(sizeChips()).toHaveLength(2)
    expect(colourRows()).toHaveLength(0)
    expect(shadeCards()).toHaveLength(0)
    // The colour is still written in the header and the section label.
    expect(headerText()).toContain('Gris Perle')
    expect(screen.getByText(`${fr('sheet.sizeAndColor')} · ${SIMPLE.nameFr}`)).toBeInTheDocument()
  })
})

describe('SaleSheet colours — single colour and single shade', () => {
  it('shows the shade grid without a colour row for one colour with three shades', async () => {
    const user = userEvent.setup()
    renderSheet(TRIO.id)

    // One size: no size rail. One colour: no colour row, only the caption.
    expect(sizeChips()).toHaveLength(0)
    expect(colourRows()).toHaveLength(0)
    expect(shadeCards()).toHaveLength(3)
    expect(
      screen.getByText(`Beige · ${translate('fr', 'common.shadeCount', { n: 3 })}`),
    ).toBeInTheDocument()
    expect(activeShadeLabel()).toBe('Sable')
    expect(headerText()).toContain('Beige Sable')
    expectSaleTotal(38_000)

    await user.click(shadeCard('Beige Clair'))

    expect(activeShadeLabel()).toBe('Clair')
    expect(activeVariantId()).toBe('trio-160-clair')
    expect(headerText()).toContain('Beige Clair')
    expectSaleTotal(40_000)
  })

  it('shows no picker at all for one size and one shade, and still names the colour', async () => {
    const user = userEvent.setup()
    renderSheet(MONO.id)

    expect(sizeChips()).toHaveLength(0)
    expect(colourRows()).toHaveLength(0)
    expect(shadeCards()).toHaveLength(0)
    // Nothing to choose: the resolver — label included — does not exist at all.
    expect(screen.queryByText(`${fr('sheet.sizeAndColor')} · ${MONO.nameFr}`)).toBeNull()
    // The colour is written, never chosen: the fixed header carries it.
    expect(headerText()).toContain('Gris Perle')

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    const line = snapshot.lines[0]
    expect(line).toMatchObject({
      variantId: 'mono-140-perle',
      sizeLabel: '140×190',
      optionFamily: 'Gris',
      optionLabel: 'Perle',
    })
    // A single shade still consumes one physical piece from the chosen reserve.
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: 'mono-140-perle',
      stockId: 'stock1',
      deltaQty: -1,
      kind: 'vente',
    })
  })
})

describe('SaleSheet colours — shade prices', () => {
  it('prints every shade price as soon as one shade of the colour differs', () => {
    renderSheet(NIVA.id)

    // Beige: Sable 38 000, Lin 39 000. One divergence shows all prices, so the
    // operator never announces a price the sale will not hold (UX-SPEC §3.7/R6).
    const cards = shadeCards()
    expect(cards).toHaveLength(2)
    expect(plain(cards[0]?.textContent ?? '')).toContain(plain(formatDa(38_000)))
    expect(plain(cards[1]?.textContent ?? '')).toContain(plain(formatDa(39_000)))
  })

  it('stays silent when all the shades of the colour share the price', () => {
    useAppStore.setState({
      variants: VARIANTS.map((row) =>
        row.optionFamily === 'Beige' ? { ...row, sellPriceDa: 38_000, costPriceDa: 28_000 } : row,
      ),
    })
    renderSheet(NIVA.id)

    for (const card of shadeCards()) {
      expect(plain(card.textContent ?? '')).not.toMatch(/\d[\s\u00a0]*DA/)
    }
  })
})

describe('SaleSheet colours — stock impact by nature', () => {
  it('enters a coloured made-to-order bed as a pending order on the chosen reserve', async () => {
    const user = userEvent.setup()
    renderSheet(PENDING.id)

    // Two colours, one shade each: the colour row is the direct selection.
    expect(shadeCards()).toHaveLength(0)
    expect(colourRows()).toHaveLength(2)
    expect(headerText()).toContain('Beige Sable')
    await user.click(colourRow('Bleu'))
    expect(colourRow('Bleu')).toHaveAttribute('data-sale-color-open', 'true')
    expect(headerText()).toContain('Bleu Nuit')
    expectSaleTotal(56_000)

    // The seller chooses the reserve: the order is booked there, not on a shelf.
    await user.click(screen.getByRole('button', { name: /Stock 2/ }))
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.stockMovements).toHaveLength(1)
    expect(snapshot.stockMovements[0]).toMatchObject({
      variantId: 'alia-160-nuit',
      stockId: 'stock2',
      deltaQty: 1,
      kind: 'commande',
      active: true,
    })
    // The ticket keeps the ordered shade, not just the size.
    expect(snapshot.lines[0]).toMatchObject({
      variantId: 'alia-160-nuit',
      optionFamily: 'Bleu',
      optionLabel: 'Nuit',
      sizeLabel: '160×200',
    })
  })
})

describe('SaleSheet colours — legacy colourless model', () => {
  it('renders today’s size rail with no colour UI and submits a colourless line', async () => {
    const user = userEvent.setup()
    renderSheet(ORTHO.id)

    expect(screen.getByText(`${fr('sheet.size')} · ${ORTHO.nameFr}`)).toBeInTheDocument()
    expect(sizeChips()).toHaveLength(2)
    expect(colourRows()).toHaveLength(0)
    expect(shadeCards()).toHaveLength(0)

    await clickSize(user, '180×200')
    expect(headerText()).toContain('180×200')
    expectSaleTotal(45_000)

    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const line = (await loadSnapshot()).lines[0]
    expect(line).toMatchObject({
      variantId: 'ortho-180',
      sizeLabel: '180×200',
      unitPriceDa: 45_000,
    })
    // Historical payload unchanged: a colourless line carries none of the keys.
    expect(line && 'optionFamily' in line).toBe(false)
    expect(line && 'optionLabel' in line).toBe(false)
  })
})

describe('SaleSheet colours — linked shop', () => {
  it('shows colours to the vendeur without any quantity', () => {
    role.vendeur = true
    const counted: StockMovement = {
      id: 'inventory-niva-160-sable',
      stockId: 'stock1',
      variantId: 'niva-160-sable',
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
    useAppStore.setState({ stockMovements: [counted], linkedStock: [] })

    renderSheet(NIVA.id)

    // Colours are visible…
    expect(colourRows()).toHaveLength(2)
    expect(shadeCards()).toHaveLength(2)
    expect(activeShadeLabel()).toBe('Sable')
    // …the reserve names are there, but never the counted pieces.
    expect(plain(screen.getByRole('button', { name: /Stock 1/ }).textContent ?? '').trim()).toBe(
      fr('stock.tab1'),
    )
    // And the Fayda panel never exists for the employee.
    expect(screen.queryByText(fr('sheet.margin'))).not.toBeInTheDocument()
  })
})
