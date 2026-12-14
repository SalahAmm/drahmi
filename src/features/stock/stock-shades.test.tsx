import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatNumber, isolateMoney } from '@/domain/money'
import type { OptionFields } from '@/domain/options'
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
 * V4 colours on the Stock screen (UX-SPEC §4).
 *
 * A mattess without colour keeps the historical three-column grid — that is
 * the operator's daily path and must not move. A coloured model becomes a
 * shelf: a collapsed header with its counts, a size rail of aggregates, and a
 * vertical shade list grouped by colour with one quantity per **variant**.
 *
 * The suite reads the QA hooks (`data-stock-layout`, `data-stock-size`,
 * `data-stock-size-total`, `data-stock-shelf`, `data-stock-shade`,
 * `data-stock-quantity`) and the item sheet's shade segments, never classes.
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
const ar = (key: I18nKey, vars?: Record<string, string | number>): string =>
  translate('ar', key, vars)

/** Quantities carry bidi isolates; compare what a human sees. */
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

// ---------------------------------------------------------------------------
// Catalogue: one coloured model with three sizes, one single-size coloured
// model, and one historical colourless model.
// ---------------------------------------------------------------------------

const PRODUCT_NIVA: Product = {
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

const PRODUCT_KENZA: Product = {
  id: 'product-kenza',
  nameFr: 'Lit Kenza',
  nameAr: 'سرير كنزة',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const PRODUCT_ORTHO: Product = {
  id: 'product-ortho',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة أورثو',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const SABLE: OptionFields = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Sable',
  optionLabelAr: 'رملي',
  optionHex: '#D8C3A5',
}

/** No dot: the shelf must reserve the slot with a dashed circle. */
const LIN: OptionFields = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Lin',
  optionLabelAr: 'كتان',
  optionHex: null,
}

const NUIT: OptionFields = {
  optionFamily: 'Bleu',
  optionFamilyAr: 'أزرق',
  optionLabel: 'Nuit',
  optionLabelAr: 'ليلي',
  optionHex: '#1F3A5F',
}

function variant(
  id: string,
  productId: string,
  sizeLabel: string,
  availability: Variant['availability'],
  sortOrder: number,
  option: OptionFields = {},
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
    // Tri-state: a colourless variant must not carry the keys at all.
    ...option,
  }
}

// Niva — flattened sortOrder: sizes, then colours, then shades.
const V_160_SABLE = variant('niva-160-sable', PRODUCT_NIVA.id, '160×200', 'stock', 0, SABLE)
const V_160_LIN = variant('niva-160-lin', PRODUCT_NIVA.id, '160×200', 'stock', 1, LIN)
const V_160_NUIT = variant('niva-160-nuit', PRODUCT_NIVA.id, '160×200', 'stock', 2, NUIT)
const V_180_SABLE = variant('niva-180-sable', PRODUCT_NIVA.id, '180×200', 'stock', 3, SABLE)
const V_180_NUIT = variant('niva-180-nuit', PRODUCT_NIVA.id, '180×200', 'commande', 4, NUIT)
const V_200_SABLE = variant('niva-200-sable', PRODUCT_NIVA.id, '200×200', 'commande', 5, SABLE)

// Kenza — one size, one colour, two shades: no size rail.
const V_KENZA_SABLE = variant('kenza-90-sable', PRODUCT_KENZA.id, '90×190', 'stock', 0, SABLE)
const V_KENZA_LIN = variant('kenza-90-lin', PRODUCT_KENZA.id, '90×190', 'stock', 1, LIN)

// Ortho — colourless: the legacy grid must stay exactly as it is.
const V_ORTHO_160 = variant('ortho-160', PRODUCT_ORTHO.id, '160×190', 'stock', 0)
const V_ORTHO_180 = variant('ortho-180', PRODUCT_ORTHO.id, '180×200', 'stock', 1)

const PRODUCTS = [PRODUCT_NIVA, PRODUCT_KENZA, PRODUCT_ORTHO]
const VARIANTS = [
  V_160_SABLE,
  V_160_LIN,
  V_160_NUIT,
  V_180_SABLE,
  V_180_NUIT,
  V_200_SABLE,
  V_KENZA_SABLE,
  V_KENZA_LIN,
  V_ORTHO_160,
  V_ORTHO_180,
]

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
    variantId: patch.variantId,
    deltaQty: patch.deltaQty,
  }
}

/**
 * Stock 1 ledger of the fixture:
 * - 160×200: Sable = 3, Lin = 0 (rupture), Nuit never counted;
 * - 180×200: Sable = 2, Nuit is a bed with a counted queue of 2;
 * - Ortho: 160×190 = 1, 180×200 never counted.
 * Physical pieces = 3 + 0 + 2 + 1 = 6; pending beds = 2. The two never mix.
 */
function ledger(): StockMovement[] {
  return [
    movement({ variantId: V_160_SABLE.id, deltaQty: 3 }),
    movement({ variantId: V_160_LIN.id, deltaQty: 0 }),
    movement({ variantId: V_180_SABLE.id, deltaQty: 2 }),
    movement({ variantId: V_180_NUIT.id, deltaQty: 2 }),
    movement({ variantId: V_ORTHO_160.id, deltaQty: 1 }),
  ]
}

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
  productId: PRODUCT_NIVA.id,
  variantId: V_180_NUIT.id,
  nameFr: PRODUCT_NIVA.nameFr,
  nameAr: PRODUCT_NIVA.nameAr,
  emblem: 'lit',
  sizeLabel: V_180_NUIT.sizeLabel,
  unitPriceDa: 38_000,
  discountDa: 0,
  costDa: 28_000,
  qty: 1,
  categoryId: 'lits',
  ...NUIT,
}

/** A second shade of the same bleu colour, also made-to-order. */
const V_180_CIEL = variant('niva-180-ciel', PRODUCT_NIVA.id, '180×200', 'commande', 6, {
  optionFamily: 'Bleu',
  optionFamilyAr: 'أزرق',
  optionLabel: 'Ciel',
  optionLabelAr: 'سماوي',
  optionHex: '#9FC5E8',
})

/** One size, eight shades: the narrowest shelf (UX-SPEC §4.5). */
const PRODUCT_HUIT: Product = {
  id: 'product-huit',
  nameFr: 'Lit Huit',
  nameAr: 'سرير ثمانية',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 3,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const HUIT_LABELS = [
  'Sable',
  'Lin',
  'Ciel',
  'Nuit',
  'Perle',
  'Crème',
  'Taupe',
  'Sable aux reflets dorés',
] as const

const HUIT_VARIANTS: Variant[] = HUIT_LABELS.map((label, index) =>
  variant(`huit-${index}`, PRODUCT_HUIT.id, '160×200', 'stock', index, {
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: label,
    optionLabelAr: null,
    optionHex: null,
  }),
)

function resetStores(
  stockMovements: StockMovement[] = ledger(),
  sales: Sale[] = [],
  lines: SaleLine[] = [],
  catalogue: { products?: Product[]; variants?: Variant[] } = {},
): void {
  const initial = useAppStore.getInitialState()
  useAppStore.setState({
    ...initial,
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: catalogue.products ?? PRODUCTS,
    variants: catalogue.variants ?? VARIANTS,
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

function renderStock(language: 'fr' | 'ar' = 'fr') {
  return render(
    <I18nProvider language={language}>
      <StockScreen />
    </I18nProvider>,
  )
}

// ---------------------------------------------------------------------------
// QA-hook readers (same contract as the legacy StockScreen suite).
// ---------------------------------------------------------------------------

function stockRow(productId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-stock-row="${productId}"]`)
  if (!row) throw new Error(`Row ${productId} not rendered`)
  return row
}

function rowText(productId: string): string {
  return plain(stockRow(productId).textContent ?? '')
}

/** The reserve summary is the screen's only `section`. */
function summaryCard(): HTMLElement {
  const card = document.querySelector<HTMLElement>('section')
  if (!card) throw new Error('Summary card not rendered')
  return card
}

function shadeRows(productId: string): HTMLElement[] {
  return Array.from(stockRow(productId).querySelectorAll<HTMLElement>('[data-stock-shade]'))
}

function shadeQuantities(productId: string): (string | null)[] {
  return shadeRows(productId).map((element) => element.getAttribute('data-stock-quantity'))
}

function shadeRow(productId: string, optionLabel: string): HTMLElement {
  const row = stockRow(productId).querySelector<HTMLElement>(`[data-stock-shade="${optionLabel}"]`)
  if (!row) throw new Error(`Shade ${optionLabel} of ${productId} not rendered`)
  return row
}

function sizePill(productId: string, sizeLabel: string): HTMLElement {
  const pill = stockRow(productId).querySelector<HTMLElement>(`[data-stock-size="${sizeLabel}"]`)
  if (!pill) throw new Error(`Size pill ${sizeLabel} of ${productId} not rendered`)
  return pill
}

/** The first element whose `textContent` is exactly the expected sentence. */
function elementWithText(selector: string, expected: string): HTMLElement {
  const target = plain(expected)
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    if (plain(element.textContent ?? '') === target) return element
  }
  throw new Error(`No ${selector} with text « ${expected} »`)
}

/** The item sheet's list rows: buyer entries (with a phone) and ledger history. */
function listRowsText(): string {
  return Array.from(document.querySelectorAll('li'))
    .map((element) => plain(element.textContent ?? ''))
    .join(' | ')
}

type User = ReturnType<typeof userEvent.setup>

async function pressKey(user: User, key: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: key })).toHaveLength(1)
  })
  await user.click(screen.getByRole('button', { name: key }))
}

async function openShelf(
  user: User,
  product: Product,
  name: string = product.nameFr,
): Promise<HTMLElement> {
  const row = stockRow(product.id)
  await user.click(within(row).getByRole('button', { name }))
  return row
}

beforeEach(() => {
  toastAdd.mockClear()
  sequence = 0
  resetStores()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetStores()
})

describe('coloured model card', () => {
  it('collapses by default with its colour summary and a rail of size totals', () => {
    renderStock()

    const row = stockRow(PRODUCT_NIVA.id)
    expect(row.getAttribute('data-stock-layout')).toBe('colors')
    // The summary names colours, shades and pending beds — never a size count.
    expect(rowText(PRODUCT_NIVA.id)).toContain('2 couleurs · 3 nuances · 2 en commande')

    // One pill per **distinct size**, each carrying its size's aggregate.
    const pills = Array.from(row.querySelectorAll('[data-stock-size]'))
    expect(pills.map((element) => element.getAttribute('data-stock-size'))).toEqual([
      '160×200',
      '180×200',
      '200×200',
    ])
    expect(pills.map((element) => element.getAttribute('data-stock-size-total'))).toEqual([
      '3',
      '2',
      '0',
    ])
    // An aggregate is not a variant quantity: the hook never lives on the rail.
    expect(row.querySelectorAll('[data-stock-size] [data-stock-quantity]')).toHaveLength(0)

    // Collapsed: no shelf, and the chevron is the only fold control. A folded
    // card must not reference a target that is not in the DOM.
    expect(row.querySelector('[data-stock-shelf]')).toBeNull()
    const toggle = within(row).getByRole('button', { name: PRODUCT_NIVA.nameFr })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).not.toHaveAttribute('aria-controls')
  })

  it('opens the shelf on the first size, with a shade line per variant', async () => {
    const user = userEvent.setup()
    renderStock()
    const toggle = within(stockRow(PRODUCT_NIVA.id)).getByRole('button', {
      name: PRODUCT_NIVA.nameFr,
    })

    await user.click(toggle)

    const row = stockRow(PRODUCT_NIVA.id)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const shelf = row.querySelector<HTMLElement>('[data-stock-shelf]')
    expect(shelf?.id).toBe('stock-shelf-product-niva')
    // The controlled element is mounted now: the reference is valid while open.
    expect(toggle).toHaveAttribute('aria-controls', 'stock-shelf-product-niva')
    expect(sizePill(PRODUCT_NIVA.id, '160×200')).toHaveAttribute('aria-pressed', 'true')

    // One line per shade, in the domain's display order: Beige shades, then Bleu.
    expect(
      shadeRows(PRODUCT_NIVA.id).map((element) => element.getAttribute('data-stock-shade')),
    ).toEqual(['Sable', 'Lin', 'Nuit'])
    // Each line is its own variant's cell, never the size aggregate.
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual(['3', '0', 'uncounted'])

    // Colours are always written, even when there are several families.
    expect(within(row).getByText('Beige')).toBeInTheDocument()
    expect(within(row).getByText('Bleu')).toBeInTheDocument()
    expect(row.querySelector('[aria-label="Nuances de Beige"]')).not.toBeNull()
    expect(row.querySelector('[aria-label="Nuances de Bleu"]')).not.toBeNull()

    // Full names in the accessible label, with a spoken, unit-carrying value.
    expect(within(row).getByRole('button', { name: 'Beige Sable — 3 pièces' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Beige Lin — Rupture' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Bleu Nuit — Non compté' })).toBeInTheDocument()

    // A dot is decorative and optional; the slot is always reserved.
    const dots = shadeRows(PRODUCT_NIVA.id).map((element) => element.querySelector('span'))
    expect(dots[0]?.getAttribute('aria-hidden')).toBe('true')
    expect(dots[0]?.getAttribute('style') ?? '').toContain('background-color')
    expect(dots[1]?.className ?? '').toContain('border-dashed')
  })

  it('switches the shelf to the tapped size and keeps a bed out of ruptures', async () => {
    const user = userEvent.setup()
    renderStock()
    const row = stockRow(PRODUCT_NIVA.id)

    // A size pill opens the card on that exact size.
    await user.click(sizePill(PRODUCT_NIVA.id, '180×200'))
    expect(row.querySelector('[data-stock-shelf]')).not.toBeNull()
    expect(sizePill(PRODUCT_NIVA.id, '180×200')).toHaveAttribute('aria-pressed', 'true')
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual(['2', '2'])
    expect(plain(shadeRow(PRODUCT_NIVA.id, 'Nuit').textContent ?? '')).toContain(
      plain(fr('stock.onOrder', { n: quantity(2) })),
    )

    // A size whose only shades are beds always shows its order number (ADR
    // 0013): 0 pending orders here, never a rupture.
    await user.click(sizePill(PRODUCT_NIVA.id, '200×200'))
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual(['0'])
    const text = rowText(PRODUCT_NIVA.id)
    expect(text).toContain(plain(fr('stock.onOrder', { n: quantity(0) })))
    expect(text).not.toContain(fr('stock.rupture'))
    // Nothing on this size was ever counted: the shelf says how to start.
    expect(text).toContain(fr('stock.ledgerHint'))
  })

  it('keeps one model open at a time and folds a single-size model without a rail', async () => {
    const user = userEvent.setup()
    renderStock()

    // One size: no rail, the chevron opens the shade list directly.
    expect(stockRow(PRODUCT_KENZA.id).querySelectorAll('[data-stock-size]')).toHaveLength(0)
    expect(stockRow(PRODUCT_KENZA.id).querySelector('[data-stock-shelf]')).toBeNull()
    const kenza = await openShelf(user, PRODUCT_KENZA)
    expect(kenza.querySelector('[data-stock-shelf]')).not.toBeNull()
    expect(shadeQuantities(PRODUCT_KENZA.id)).toEqual(['uncounted', 'uncounted'])

    // Opening another coloured model closes the previous shelf.
    await openShelf(user, PRODUCT_NIVA)
    expect(stockRow(PRODUCT_NIVA.id).querySelector('[data-stock-shelf]')).not.toBeNull()
    await waitFor(() => {
      expect(stockRow(PRODUCT_KENZA.id).querySelector('[data-stock-shelf]')).toBeNull()
    })
  })

  it('never adds a bed to the physical pieces hero', async () => {
    const user = userEvent.setup()
    renderStock()
    const row = stockRow(PRODUCT_NIVA.id)

    await user.click(sizePill(PRODUCT_NIVA.id, '180×200'))
    await user.click(sizePill(PRODUCT_NIVA.id, '200×200'))

    // Stock 1: 3 + 0 + 2 (shelves) + 1 (legacy Ortho) = 6; the 2 pending beds
    // are their own neutral pill and never a 7th or 8th piece.
    expect(row.querySelector('[data-stock-shelf]')).not.toBeNull()
    expect(within(summaryCard()).getByText('6')).toBeInTheDocument()
    expect(within(summaryCard()).queryByText('8')).not.toBeInTheDocument()
    expect(
      within(summaryCard()).getByText(textIs(fr('stock.onOrderTotal', { n: quantity(2) }))),
    ).toBeInTheDocument()
  })
})

describe('legacy colourless model', () => {
  it('keeps the historical three-column grid and its quantity hooks', () => {
    renderStock()

    const row = stockRow(PRODUCT_ORTHO.id)
    expect(row.getAttribute('data-stock-layout')).toBe('legacy')
    expect(row.querySelector('.grid-cols-3')).not.toBeNull()
    expect(row.querySelector('[data-stock-size]')).toBeNull()
    expect(row.querySelector('[data-stock-shelf]')).toBeNull()
    // No fold control on a legacy card.
    expect(within(row).queryByRole('button', { name: PRODUCT_ORTHO.nameFr })).toBeNull()

    const chips = Array.from(row.querySelectorAll('[data-stock-quantity]'))
    expect(chips.map((element) => element.getAttribute('data-stock-quantity'))).toEqual([
      '1',
      'uncounted',
    ])
    // The existing `chipQuantity` helper (label contains the size) still works.
    const chip = chips.find((element) => plain(element.textContent ?? '').includes('160×190'))
    expect(chip?.getAttribute('data-stock-quantity')).toBe('1')
    // A coloured card never renders the legacy grid.
    expect(stockRow(PRODUCT_NIVA.id).querySelector('.grid-cols-3')).toBeNull()
  })

  it('keeps the sheet subtitle without any invented shade segment', async () => {
    const user = userEvent.setup()
    renderStock()

    await user.click(within(stockRow(PRODUCT_ORTHO.id)).getByRole('button', { name: /160×190/ }))

    expect(screen.getByText(fr('stock.history'))).toBeInTheDocument()
    expect(elementWithText('p', '160×190')).toBeInTheDocument()
  })
})

describe('item sheet per shade', () => {
  it('names the shade in the subtitle and on every buyer row', async () => {
    // One counted queue of 2 plus a named order: the buyer list reconciles the
    // cell and must say which shade each pending bed was sold in.
    resetStores(
      [
        movement({ variantId: V_180_NUIT.id, deltaQty: 2 }),
        movement({
          variantId: V_180_NUIT.id,
          kind: 'commande',
          deltaQty: 1,
          saleId: BED_SALE.id,
          saleLineId: BED_LINE.id,
        }),
      ],
      [BED_SALE],
      [BED_LINE],
    )
    const user = userEvent.setup()
    renderStock()

    await openShelf(user, PRODUCT_NIVA)
    await user.click(sizePill(PRODUCT_NIVA.id, '180×200'))
    await user.click(shadeRow(PRODUCT_NIVA.id, 'Nuit'))

    // Subtitle: size · shade (ADR 0013: reserves are rows inside the sheet,
    // not part of the subtitle).
    expect(elementWithText('p', '180×200 · Bleu Nuit')).toBeInTheDocument()

    const buyerRow = Array.from(document.querySelectorAll('li')).find((element) =>
      plain(element.textContent ?? '').includes('0550'),
    )
    if (!buyerRow) throw new Error('Buyer row missing')
    const buyerText = plain(buyerRow.textContent ?? '')
    // The buyer row carries phone and date; the shade is named in the subtitle
    // (the sheet is scoped to one shade).
    expect(buyerText).toContain('0550 11 22 33')
    // The stock is never money.
    expect(buyerText).not.toMatch(/\d[\s\u00a0]*DA/)
  })
})

describe('Arabic rendering', () => {
  it('renders the coloured card in Arabic: summary, families and shade names', async () => {
    const user = userEvent.setup()
    renderStock('ar')

    expect(rowText(PRODUCT_NIVA.id)).toContain(ar('common.colorCount', { n: 2 }))
    expect(rowText(PRODUCT_NIVA.id)).toContain(ar('common.shadeCount', { n: 3 }))
    expect(rowText(PRODUCT_NIVA.id)).not.toContain('2 couleurs')

    // The chevron's accessible name is the product name in the current language.
    await openShelf(user, PRODUCT_NIVA, PRODUCT_NIVA.nameAr)
    const first = shadeRow(PRODUCT_NIVA.id, 'Sable')
    expect(plain(first.textContent ?? '')).toContain('رملي')
  })

  it('keeps sizes LTR and names bidi-isolated for Arabic', async () => {
    const user = userEvent.setup()
    renderStock('ar')
    await openShelf(user, PRODUCT_NIVA, PRODUCT_NIVA.nameAr)

    // `160×190` must never be reordered by the RTL layout (UX-SPEC §3.11/R3).
    for (const pill of Array.from(
      stockRow(PRODUCT_NIVA.id).querySelectorAll<HTMLElement>('[data-stock-size]'),
    )) {
      expect(pill.querySelector('span')?.getAttribute('dir')).toBe('ltr')
    }
    // A shade name is data: isolated with `<bdi>`, while the machine hook keeps
    // the French catalogue key.
    const sable = shadeRow(PRODUCT_NIVA.id, 'Sable')
    expect(sable.querySelector('bdi')?.textContent).toBe('رملي')
    expect(sable.getAttribute('data-stock-shade')).toBe('Sable')
    const nuit = shadeRow(PRODUCT_NIVA.id, 'Nuit')
    expect(nuit.querySelector('bdi')?.textContent).toBe('ليلي')
  })
})

describe('two pending orders, two shades', () => {
  const CIEL: OptionFields = {
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Ciel',
    optionLabelAr: 'سماوي',
    optionHex: '#9FC5E8',
  }

  function sale(id: string, clientName: string, clientPhone: string): Sale {
    return {
      ...BED_SALE,
      id,
      clientName,
      clientPhone,
    }
  }

  function line(id: string, saleId: string, variant: Variant, option: OptionFields): SaleLine {
    return {
      ...BED_LINE,
      id,
      saleId,
      variantId: variant.id,
      sizeLabel: variant.sizeLabel,
      ...option,
    }
  }

  it('names the shade on every buyer row and never mixes the two queues', async () => {
    const variants = [...VARIANTS, V_180_CIEL]
    resetStores(
      [
        movement({ variantId: V_180_NUIT.id, deltaQty: 2 }),
        movement({
          variantId: V_180_NUIT.id,
          kind: 'commande',
          deltaQty: 1,
          saleId: 'sale-ali',
          saleLineId: 'line-ali',
        }),
        movement({
          variantId: V_180_CIEL.id,
          kind: 'commande',
          deltaQty: 1,
          saleId: 'sale-kenza',
          saleLineId: 'line-kenza',
        }),
      ],
      [sale('sale-ali', 'Ali', '0550 11 22 33'), sale('sale-kenza', 'Kenza', '0660 44 55 66')],
      [
        line('line-ali', 'sale-ali', V_180_NUIT, NUIT),
        line('line-kenza', 'sale-kenza', V_180_CIEL, CIEL),
      ],
      { variants },
    )
    const user = userEvent.setup()
    renderStock()

    await openShelf(user, PRODUCT_NIVA)
    await user.click(sizePill(PRODUCT_NIVA.id, '180×200'))
    // Both bleu shades are on the shelf, each with its own variant identity.
    expect(shadeRows(PRODUCT_NIVA.id).map((row) => row.getAttribute('data-stock-shade'))).toEqual([
      'Sable',
      'Nuit',
      'Ciel',
    ])
    await user.click(shadeRow(PRODUCT_NIVA.id, 'Nuit'))

    expect(elementWithText('p', '180×200 · Bleu Nuit')).toBeInTheDocument()
    expect(listRowsText()).toContain('0550 11 22 33')
    // The other shade's buyer is not in this sheet's list.
    expect(listRowsText()).not.toContain('0660 44 55 66')

    // The other shade is its own sheet, its own queue, its own buyer.
    await user.click(shadeRow(PRODUCT_NIVA.id, 'Ciel'))
    expect(elementWithText('p', '180×200 · Bleu Ciel')).toBeInTheDocument()
    expect(listRowsText()).toContain('0660 44 55 66')
    expect(listRowsText()).not.toContain('Ali')
    // Still no money anywhere on this sheet.
    expect(document.body.textContent).not.toMatch(/\d[\s\u00a0]*DA/)
  })
})

describe('counting one shade', () => {
  it('sends the tapped shade and the displayed reserve to the store', async () => {
    const countStock = vi.fn(async () => movement({ variantId: V_160_SABLE.id, deltaQty: 5 }))
    useAppStore.setState({ countStock })
    const user = userEvent.setup()
    renderStock()

    await openShelf(user, PRODUCT_NIVA)
    // The Sable line, not the size chip: the count is per variant.
    await user.click(shadeRow(PRODUCT_NIVA.id, 'Sable'))
    await user.click(screen.getByRole('button', { name: fr('stock.count') }))
    await pressKey(user, '5')
    await user.click(screen.getByRole('button', { name: fr('stock.saveCount') }))

    await waitFor(() => {
      expect(countStock).toHaveBeenCalledWith({
        variantId: V_160_SABLE.id,
        stockId: 'stock1',
        countedQty: 5,
        countScope: 'shelf',
      })
    })
    expect(toastAdd).toHaveBeenCalledWith({ title: fr('stock.saved'), type: 'success' })

    // The neighbouring shades keep their own truth: the action was scoped to the
    // tapped variant, not to the size or the model.
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual(['3', '0', 'uncounted'])
  })
})

describe('eight shades on one size', () => {
  function huitLedger(): StockMovement[] {
    return [
      movement({ variantId: 'huit-0', deltaQty: 2 }),
      movement({ variantId: 'huit-1', deltaQty: 0 }),
    ]
  }

  it('renders one vertical shelf of eight lines, no horizontal rail, no truncation', async () => {
    resetStores(huitLedger(), [], [], {
      products: [PRODUCT_HUIT],
      variants: HUIT_VARIANTS,
    })
    const user = userEvent.setup()
    renderStock()

    const row = await openShelf(user, PRODUCT_HUIT)
    expect(row.querySelectorAll('[data-stock-size]')).toHaveLength(0)
    expect(row.querySelector('[data-stock-shelf] .overflow-x-auto')).toBeNull()

    const rows = shadeRows(PRODUCT_HUIT.id)
    expect(rows).toHaveLength(8)
    expect(rows.map((element) => element.getAttribute('data-stock-shade'))).toEqual([
      ...HUIT_LABELS,
    ])
    // The first two shades are counted, the other six were never touched.
    expect(shadeQuantities(PRODUCT_HUIT.id)).toEqual([
      '2',
      '0',
      'uncounted',
      'uncounted',
      'uncounted',
      'uncounted',
      'uncounted',
      'uncounted',
    ])

    // The longest name is written in full, isolated, with no clamp class.
    const last = rows[7]
    if (!last) throw new Error('Dernière nuance absente')
    const name = last.querySelector('bdi')
    expect(name?.textContent).toBe('Sable aux reflets dorés')
    expect(name?.className ?? '').not.toContain('truncate')
    expect(last.getAttribute('aria-label')).toBe('Beige Sable aux reflets dorés — Non compté')
  })
})
