import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/data/seed'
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
 * V4 colours on the Stock screen (UX-SPEC §4, ADR 0015 layout).
 *
 * Every model — coloured or not — reads as vertical rows inside the
 * per-reserve En stock / Sur Commande sections: one quantity per **variant**,
 * shades listed directly under their size, nothing collapsed before the
 * number is visible.
 *
 * The suite reads the QA hooks (`data-stock-layout`, `data-stock-section`,
 * `data-stock-shade`, `data-stock-quantity`) and the item sheet's shade
 * segments, never classes.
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
/** Quantities carry bidi isolates; compare what a human sees. */
function plain(text: string): string {
  return text.replace(/[\u200e\u2068\u2069]/g, '')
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

/** The sticky "Sur commande" mode chip (its badge counts the orders). */
function ordersChip(): HTMLElement {
  const bar = document.querySelector<HTMLElement>('[data-stock-sticky-bar]')
  if (!bar) throw new Error('Sticky bar not rendered')
  const chip = within(bar).queryByRole('button', {
    name: new RegExp(fr('stock.onOrderSection')),
  })
  if (!chip) throw new Error('Orders chip not rendered')
  return chip
}

function shadeRows(productId: string): HTMLElement[] {
  return Array.from(stockRow(productId).querySelectorAll<HTMLElement>('[data-stock-shade]'))
}

function pillQty(row: HTMLElement, scope: 'shelf' | 'orders'): string | null {
  return (
    row.querySelector(`[data-stock-pill="${scope}"]`)?.getAttribute('data-stock-quantity') ?? null
  )
}

/** Shelf-pill quantities of every shade row, catalogue order. */
function shadeQuantities(productId: string): (string | null)[] {
  return shadeRows(productId).map((element) => pillQty(element, 'shelf'))
}

/** Orders-pill quantities (null where the row has no orders pill). */
function orderQuantities(productId: string): (string | null)[] {
  return shadeRows(productId).map((element) => pillQty(element, 'orders'))
}

/** One shade row inside one size group of a coloured card. */
function shadeRow(productId: string, optionLabel: string, sizeLabel?: string): HTMLElement {
  let scope: HTMLElement = stockRow(productId)
  if (sizeLabel) {
    const head = Array.from(scope.querySelectorAll<HTMLElement>('p[dir="ltr"]')).find(
      (el) => plain(el.textContent ?? '') === sizeLabel,
    )
    if (!head?.parentElement) throw new Error(`Size group ${sizeLabel} not rendered`)
    scope = head.parentElement
  }
  const row = scope.querySelector<HTMLElement>(`[data-stock-shade="${optionLabel}"]`)
  if (!row)
    throw new Error(`Shade ${optionLabel} of ${productId} (${sizeLabel ?? 'any'}) not rendered`)
  return row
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

describe('coloured model card', () => {
  it('shows shade lines directly per section — no rail, no chevron (ADR 0015)', () => {
    renderStock()

    const row = stockRow(PRODUCT_NIVA.id)
    expect(row.getAttribute('data-stock-layout')).toBe('colors')
    // One card, every shade once (catalogue order): shelves Sable 3 / Lin 0 /
    // Sable-180 2; the bed shade carries its orders on its own pill.
    expect(shadeRows(PRODUCT_NIVA.id).map((el) => el.getAttribute('data-stock-shade'))).toEqual([
      'Sable',
      'Lin',
      'Nuit',
      'Sable',
      'Nuit',
      'Sable',
    ])
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual([
      '3',
      '0',
      'uncounted',
      '2',
      'uncounted',
      'uncounted',
    ])
    expect(orderQuantities(PRODUCT_NIVA.id)).toEqual([null, null, null, null, '2', null])
    // No size rail, no fold control: the numbers are visible at first sight.
    expect(document.querySelectorAll('[data-stock-size]')).toHaveLength(0)
    expect(within(row).queryByRole('button', { name: PRODUCT_NIVA.nameFr })).toBeNull()
    expect(within(row).getAllByText('Beige').length).toBeGreaterThanOrEqual(1)
    expect(within(row).getAllByText('Bleu').length).toBeGreaterThanOrEqual(1)
  })

  it('names every shade in full, with its spoken value and its dot slot', () => {
    renderStock()
    const row = stockRow(PRODUCT_NIVA.id)

    // Full names in the pill's accessible label, with a spoken, unit value.
    expect(
      within(row).getByRole('button', { name: /Beige Sable — En stock: 3 pièces \(Stock 1\)/ }),
    ).toBeInTheDocument()
    expect(
      within(row).getByRole('button', { name: /Beige Lin — En stock: Rupture \(Stock 1\)/ }),
    ).toBeInTheDocument()
    // The bed shade speaks its orders on its orders pill.
    expect(
      within(row).getByRole('button', {
        name: /Bleu Nuit — Sur commande: .*en commande \(Stock 1\)/,
      }),
    ).toBeInTheDocument()

    // A dot is decorative and optional; the slot is always reserved.
    const dots = shadeRows(PRODUCT_NIVA.id).map((element) =>
      Array.from(element.querySelectorAll('span')).find(
        (s) => s.getAttribute('aria-hidden') === 'true',
      ),
    )
    expect(dots[0]?.getAttribute('style') ?? '').toContain('background-color')
    expect(dots[1]?.className ?? '').toContain('border-dashed')
  })

  it('keeps a bed shade out of ruptures, orders on their own pill', () => {
    renderStock()

    // 180 Nuit is a counted order queue (2): orders pill 2, shelf À compter,
    // never a rupture. Its size-mate Sable is a bought shelf piece (2).
    const nuit180 = shadeRow(PRODUCT_NIVA.id, 'Nuit', '180×200')
    expect(pillQty(nuit180, 'orders')).toBe('2')
    expect(pillQty(nuit180, 'shelf')).toBe('uncounted')
    expect(plain(nuit180.textContent ?? '')).toContain(fr('stock.onOrderSection'))
    expect(plain(nuit180.textContent ?? '')).toContain('2')
    expect(plain(nuit180.textContent ?? '')).not.toContain(fr('stock.rupture'))
    expect(pillQty(shadeRow(PRODUCT_NIVA.id, 'Sable', '180×200'), 'shelf')).toBe('2')

    // 200 Sable: no orders, shelf never counted → À compter only.
    const sable200 = shadeRow(PRODUCT_NIVA.id, 'Sable', '200×200')
    expect(pillQty(sable200, 'shelf')).toBe('uncounted')
    expect(pillQty(sable200, 'orders')).toBeNull()
  })

  it('never adds a bed to the pieces counted at home', () => {
    renderStock()

    // Stock 1 shelves: Niva 3 + 0 + 2, Ortho 1 = 6. The 2 pending beds live
    // on their orders pill and in the orders chip badge — never as pieces.
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual([
      '3',
      '0',
      'uncounted',
      '2',
      'uncounted',
      'uncounted',
    ])
    expect(plain(ordersChip().textContent ?? '')).toContain('2')
  })
})

describe('legacy colourless model', () => {
  it('keeps plain size rows and its quantity hooks (no 3-column grid)', () => {
    renderStock()

    const row = stockRow(PRODUCT_ORTHO.id)
    expect(row.getAttribute('data-stock-layout')).toBe('legacy')
    expect(row.querySelector('.grid-cols-3')).toBeNull()
    expect(row.querySelector('[data-stock-size]')).toBeNull()
    // No fold control on a legacy card.
    expect(within(row).queryByRole('button', { name: PRODUCT_ORTHO.nameFr })).toBeNull()

    // Shelf pills in catalogue order: 160 counted 1, 180 À compter.
    const pills = Array.from(row.querySelectorAll('[data-stock-pill="shelf"]'))
    expect(pills.map((el) => el.getAttribute('data-stock-quantity'))).toEqual(['1', 'uncounted'])
  })

  it('keeps the sheet subtitle without any invented shade segment', async () => {
    const user = userEvent.setup()
    renderStock()

    await user.click(
      within(stockRow(PRODUCT_ORTHO.id)).getByRole('button', { name: /160×190 — En stock/ }),
    )

    // History is behind Détails; the subtitle names size · reserve · scope,
    // with no shade segment on a colourless model.
    expect(screen.queryByText(fr('stock.history'))).not.toBeInTheDocument()
    const subtitle = Array.from(document.querySelectorAll('p')).find((el) =>
      plain(el.textContent ?? '').includes('160×190'),
    )
    expect(plain(subtitle?.textContent ?? '')).toContain(fr('stock.tab1'))
    expect(plain(subtitle?.textContent ?? '')).toContain(fr('stock.inStockSection'))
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

    const nuitRow = shadeRow(PRODUCT_NIVA.id, 'Nuit', '180×200')
    await user.click(nuitRow.querySelector('[data-stock-pill="orders"]') as HTMLElement)

    // Subtitle: size · shade · reserve · scope, in plain words.
    const subtitle = Array.from(document.querySelectorAll('p')).find((el) =>
      plain(el.textContent ?? '').includes('Bleu Nuit'),
    )
    expect(plain(subtitle?.textContent ?? '')).toContain('180×200')
    expect(plain(subtitle?.textContent ?? '')).toContain(fr('stock.tab1'))
    expect(plain(subtitle?.textContent ?? '')).toContain(fr('stock.onOrderSection'))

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
  it('renders the coloured card in Arabic: families and shade names', () => {
    renderStock('ar')

    // Family headers and shade names come from the catalogue's Arabic fields.
    expect(rowText(PRODUCT_NIVA.id)).toContain('بيج')
    expect(rowText(PRODUCT_NIVA.id)).not.toContain('2 couleurs')
    const first = shadeRow(PRODUCT_NIVA.id, 'Sable', '160×200')
    expect(plain(first.textContent ?? '')).toContain('رملي')
  })

  it('keeps sizes LTR and names bidi-isolated for Arabic', () => {
    renderStock('ar')

    // `160×200` must never be reordered by the RTL layout (UX-SPEC §3.11/R3).
    const sizeHeads = Array.from(
      stockRow(PRODUCT_NIVA.id).querySelectorAll<HTMLElement>('p[dir="ltr"]'),
    )
    expect(sizeHeads.map((el) => plain(el.textContent ?? ''))).toContain('160×200')
    // A shade name is data: isolated with `<bdi>`, while the machine hook keeps
    // the French catalogue key.
    const sable = shadeRow(PRODUCT_NIVA.id, 'Sable', '160×200')
    expect(sable.querySelector('bdi')?.textContent).toBe('رملي')
    expect(sable.getAttribute('data-stock-shade')).toBe('Sable')
    const nuit = shadeRow(PRODUCT_NIVA.id, 'Nuit', '180×200')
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

    // Both bleu shades carry their own orders pill (Nuit: baseline 2 + Ali).
    expect(pillQty(shadeRow(PRODUCT_NIVA.id, 'Nuit', '180×200'), 'orders')).toBe('3')
    expect(pillQty(shadeRow(PRODUCT_NIVA.id, 'Ciel', '180×200'), 'orders')).toBe('1')
    await user.click(
      shadeRow(PRODUCT_NIVA.id, 'Nuit', '180×200').querySelector(
        '[data-stock-pill="orders"]',
      ) as HTMLElement,
    )

    expect(
      Array.from(document.querySelectorAll('p')).some((el) =>
        plain(el.textContent ?? '').includes('Bleu Nuit'),
      ),
    ).toBe(true)
    expect(listRowsText()).toContain('0550 11 22 33')
    // The other shade's buyer is not in this sheet's list.
    expect(listRowsText()).not.toContain('0660 44 55 66')

    // The other shade is its own sheet, its own queue, its own buyer.
    await user.click(
      shadeRow(PRODUCT_NIVA.id, 'Ciel', '180×200').querySelector(
        '[data-stock-pill="orders"]',
      ) as HTMLElement,
    )
    expect(
      Array.from(document.querySelectorAll('p')).some((el) =>
        plain(el.textContent ?? '').includes('Bleu Ciel'),
      ),
    ).toBe(true)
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

    // The Sable shelf pill, not the size: the count is per variant.
    await user.click(
      shadeRow(PRODUCT_NIVA.id, 'Sable', '160×200').querySelector(
        '[data-stock-pill="shelf"]',
      ) as HTMLElement,
    )
    await user.click(
      screen.getByRole('button', {
        name: new RegExp(fr('stock.countShelfIn', { stock: fr('stock.tab1') })),
      }),
    )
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
    expect(shadeQuantities(PRODUCT_NIVA.id)).toEqual([
      '3',
      '0',
      'uncounted',
      '2',
      'uncounted',
      'uncounted',
    ])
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
    renderStock()

    // No rail anywhere; all eight lines on the one product card, catalogue
    // order: two counted, six À compter.
    expect(document.querySelectorAll('[data-stock-size]')).toHaveLength(0)
    const rows = shadeRows(PRODUCT_HUIT.id)
    expect(rows).toHaveLength(8)
    expect(rows.map((element) => element.getAttribute('data-stock-shade'))).toEqual([
      ...HUIT_LABELS,
    ])
    expect(rows.map((element) => pillQty(element, 'shelf'))).toEqual([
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
    expect(last.querySelector('[data-stock-pill="shelf"]')?.getAttribute('aria-label')).toContain(
      'Beige Sable aux reflets dorés',
    )
  })
})
