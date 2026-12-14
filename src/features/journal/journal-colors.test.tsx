import 'fake-indexeddb/auto'

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { createSale, loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { todayKey } from '@/domain/dates'
import { lineVariantLabel, optionSnapshotOf } from '@/domain/options'
import type { NewSaleInput, Payment, Product, Sale, SaleLine, Variant } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { JournalScreen } from './JournalScreen'
import { SaleDetailSheet } from './JournalSheets'
import { VendeurSalesScreen } from './VendeurSalesScreen'

const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]): string =>
  translate('fr', key, vars)

// The toasts are visual only here; the sheet behaviour is what this file tests.
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: vi.fn() },
}))

const product: Product = {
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

/** One variant = one shade. The five snapshots are the ticket's memory. */
function variant(
  id: string,
  sizeLabel: string,
  sortOrder: number,
  options: {
    family?: string
    familyAr?: string
    label?: string
    labelAr?: string
    hex?: string
    availability?: Variant['availability']
    sellPriceDa?: number
  } = {},
): Variant {
  return {
    id,
    productId: product.id,
    sizeLabel,
    sellPriceDa: options.sellPriceDa ?? 38_000,
    costPriceDa: 28_000,
    availability: options.availability ?? 'stock',
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...(options.family
      ? {
          optionFamily: options.family,
          optionFamilyAr: options.familyAr ?? null,
          optionLabel: options.label ?? null,
          optionLabelAr: options.labelAr ?? null,
          optionHex: options.hex ?? null,
        }
      : {}),
  }
}

const beigeSable160 = variant('v-beige-sable-160', '160×190', 0, {
  family: 'Beige',
  familyAr: 'بيج',
  label: 'Sable',
  labelAr: 'رملي',
  hex: '#d8c3a5',
  sellPriceDa: 38_000,
})
const beigeSable180 = variant('v-beige-sable-180', '180×200', 1, {
  family: 'Beige',
  familyAr: 'بيج',
  label: 'Sable',
  labelAr: 'رملي',
  hex: '#d8c3a5',
  sellPriceDa: 42_000,
})
const beigeLin180 = variant('v-beige-lin-180', '180×200', 2, {
  family: 'Beige',
  familyAr: 'بيج',
  label: 'Lin',
  labelAr: 'كتاني',
  hex: '#eadcc4',
  sellPriceDa: 43_500,
})
const bleuNuit160 = variant('v-bleu-nuit-160', '160×190', 3, {
  family: 'Bleu',
  familyAr: 'أزرق',
  label: 'Nuit',
  labelAr: 'ليلي',
  hex: '#1e3a5f',
  sellPriceDa: 39_500,
})
const bleuNuit180 = variant('v-bleu-nuit-180', '180×200', 4, {
  family: 'Bleu',
  familyAr: 'أزرق',
  label: 'Nuit',
  labelAr: 'ليلي',
  hex: '#1e3a5f',
  sellPriceDa: 44_000,
})
const bleuIndigo180 = variant('v-bleu-indigo-180', '180×200', 5, {
  family: 'Bleu',
  familyAr: 'أزرق',
  label: 'Indigo',
  labelAr: 'نيلي',
  hex: '#2f3f7a',
  sellPriceDa: 45_000,
})
// A size with no colour at all, and a made-to-order one: the exchange target of
// the "clear the shade" case must also trip the nature warning.
const bare200 = variant('v-bare-200', '200×200', 6, {
  availability: 'commande',
  sellPriceDa: 52_000,
})

const VARIANTS = [
  beigeSable160,
  beigeSable180,
  beigeLin180,
  bleuNuit160,
  bleuNuit180,
  bleuIndigo180,
  bare200,
]

function saleInput(line: NewSaleInput['lines'][number]): NewSaleInput {
  return {
    lines: [line],
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: line.unitPriceDa,
    paymentKind: 'total',
  }
}

/** A catalogue line whose five snapshots are copied from the sold variant. */
function lineOf(
  variantRow: Variant,
  stockId: 'stock1' | 'stock2' | null,
): NewSaleInput['lines'][number] {
  return {
    productId: product.id,
    variantId: variantRow.id,
    nameFr: product.nameFr,
    nameAr: product.nameAr,
    emblem: 'lit',
    sizeLabel: variantRow.sizeLabel,
    unitPriceDa: variantRow.sellPriceDa,
    discountDa: 0,
    costDa: variantRow.costPriceDa,
    qty: 1,
    categoryId: 'lits',
    stockId,
    ...optionSnapshotOf(variantRow),
  }
}

async function seedCatalogue(): Promise<void> {
  const db = await getDb()
  await db.put('products', product)
  for (const item of VARIANTS) await db.put('variants', item)
}

async function seedSale(
  soldVariant: Variant,
  stockId: 'stock1' | 'stock2' | null = 'stock1',
): Promise<{ saleId: string; lineId: string }> {
  await seedCatalogue()
  const saleId = await createSale(saleInput(lineOf(soldVariant, stockId)), DEFAULT_SETTINGS)
  await useAppStore.getState().refresh()
  const line = (await loadSnapshot()).lines.find((item) => item.saleId === saleId)
  if (!line) throw new Error('Sale line missing')
  return { saleId, lineId: line.id }
}

async function seedLegacySale(): Promise<string> {
  const saleId = await createSale(
    saleInput({
      productId: null,
      variantId: null,
      nameFr: 'Matelas Ortho Confort',
      nameAr: 'مرتبة طبية مريحة',
      emblem: 'ortho',
      sizeLabel: '160×190',
      unitPriceDa: 38_000,
      discountDa: 0,
      costDa: 28_000,
      qty: 1,
      categoryId: 'matelas',
    }),
    DEFAULT_SETTINGS,
  )
  await useAppStore.getState().refresh()
  return saleId
}

function renderSheet(saleId: string, mode: 'owner' | 'vendeur' = 'owner') {
  return render(
    <I18nProvider language="fr">
      <SaleDetailSheet open saleId={saleId} onClose={() => undefined} mode={mode} />
    </I18nProvider>,
  )
}

function exchangeConfirm(): HTMLButtonElement {
  const button = document.querySelector('[data-exchange-confirm]')
  if (!(button instanceof HTMLButtonElement)) throw new Error('Exchange confirm button missing')
  return button
}

async function openExchange(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: fr('journal.exchange') }))
}

/** Clicks a control through the QA hook the picker owns (`data-exchange-*`). */
async function clickHook(selector: string): Promise<void> {
  await waitFor(() => expect(document.querySelector(selector)).not.toBeNull())
  const target = document.querySelector(selector)
  if (!target) throw new Error(`Missing hook: ${selector}`)
  fireEvent.click(target)
}

async function waitForTrace(saleId: string, trace: string): Promise<void> {
  await waitFor(() => {
    const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
    expect(sale?.note ?? '').toContain(trace)
  })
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
    stockMovements: [],
    linkedStock: [],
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
  const db = await getDb()
  await db.clear('sales')
  await db.clear('lines')
  await db.clear('payments')
  await db.clear('outbox')
  await db.clear('stockMovements')
  await db.clear('linkedStock')
  await db.clear('products')
  await db.clear('variants')
  localStorage.clear()
  resetStore()
})

afterEach(() => {
  cleanup()
})

describe('Sale exchange in colour', () => {
  it('exchanges size then shade, and moves the stock impact to the new variant', async () => {
    const { saleId, lineId } = await seedSale(beigeSable160, 'stock1')

    renderSheet(saleId)
    await openExchange()

    // The picker carries the exchange hooks of the QA annex: one implementation
    // for the sale sheet and the exchange, two hook prefixes.
    expect(document.querySelector('[data-exchange-size="180×200"]')).not.toBeNull()
    expect(document.querySelector('[data-exchange-color]')).not.toBeNull()

    // The picker opens on the ticket's own variant: confirming it is a no-op,
    // so the button is blocked and the reason is written next to it.
    expect(exchangeConfirm()).toBeDisabled()
    expect(screen.getByText(fr('journal.exchangeSame'))).toBeInTheDocument()
    expect(document.querySelector('[data-exchange-same]')).not.toBeNull()

    // Size 180×200 first: the current shade (Beige Sable) exists there.
    await clickHook('[data-exchange-size="180×200"]')
    // The nuancier is open on the colour of the selection, with its two shades.
    await waitFor(() =>
      expect(document.querySelector('[data-exchange-shade="Lin"]')).not.toBeNull(),
    )
    // Then the other shade of the same colour: Beige Lin.
    await clickHook('[data-exchange-shade="Lin"]')
    expect(exchangeConfirm()).toBeEnabled()
    expect(screen.queryByText(fr('journal.exchangeSame'))).not.toBeInTheDocument()

    fireEvent.click(exchangeConfirm())

    const trace = fr('journal.exchangeTrace', {
      from: lineVariantLabel(beigeSable160, 'fr'),
      to: lineVariantLabel(beigeLin180, 'fr'),
    })
    await waitForTrace(saleId, trace)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines.find((item) => item.id === lineId)).toMatchObject({
      variantId: beigeLin180.id,
      sizeLabel: '180×200',
      unitPriceDa: 43_500,
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Lin',
      optionLabelAr: 'كتاني',
      optionHex: '#eadcc4',
    })
    expect(snapshot.stockMovements.find((row) => row.id === lineId)).toMatchObject({
      variantId: beigeLin180.id,
      stockId: 'stock1',
      kind: 'vente',
      deltaQty: -1,
      active: true,
    })
  })

  it('opens the other colour and picks its first shade', async () => {
    const { saleId, lineId } = await seedSale(beigeSable160, 'stock1')

    renderSheet(saleId)
    await openExchange()

    await clickHook('[data-exchange-size="180×200"]')
    // A closed colour row is a selection: it opens and takes its first shade.
    await clickHook('[data-exchange-color="Bleu"]')
    expect(exchangeConfirm()).toBeEnabled()
    fireEvent.click(exchangeConfirm())

    await waitForTrace(
      saleId,
      fr('journal.exchangeTrace', {
        from: lineVariantLabel(beigeSable160, 'fr'),
        to: lineVariantLabel(bleuNuit180, 'fr'),
      }),
    )
    const snapshot = await loadSnapshot()
    expect(snapshot.lines.find((item) => item.id === lineId)).toMatchObject({
      variantId: bleuNuit180.id,
      optionFamily: 'Bleu',
      optionLabel: 'Nuit',
    })
    expect(snapshot.stockMovements.find((row) => row.id === lineId)?.variantId).toBe(bleuNuit180.id)
  })

  it('clears the five snapshots when the target has no colour, and warns on the nature change', async () => {
    const { saleId, lineId } = await seedSale(beigeSable160, 'stock1')

    renderSheet(saleId)
    await openExchange()

    await clickHook('[data-exchange-size="200×200"]')
    // A mattress became a made-to-order bed: the operator is warned explicitly.
    expect(screen.getByText(fr('journal.exchangeToOrder'))).toBeInTheDocument()
    fireEvent.click(exchangeConfirm())

    await waitForTrace(
      saleId,
      fr('journal.exchangeTrace', {
        from: lineVariantLabel(beigeSable160, 'fr'),
        to: lineVariantLabel(bare200, 'fr'),
      }),
    )

    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.id === lineId)
    expect(line).toBeDefined()
    // The shade is really gone: five keys present at null, never a stale label.
    expect(line).toMatchObject({
      variantId: bare200.id,
      sizeLabel: '200×200',
      optionFamily: null,
      optionFamilyAr: null,
      optionLabel: null,
      optionLabelAr: null,
      optionHex: null,
    })
    expect(Object.prototype.hasOwnProperty.call(line, 'optionFamily')).toBe(true)
    expect(snapshot.stockMovements.find((row) => row.id === lineId)).toMatchObject({
      variantId: bare200.id,
      kind: 'commande',
      deltaQty: 1,
      active: true,
    })
    // A stock sale exchanged into a made-to-order size becomes a commande in the
    // Journal: the sale carries the pending-order state (SPEC §7 #16).
    expect(snapshot.sales.find((item) => item.id === saleId)?.orderState).toBe('ordered')
    // The ticket now reads its size alone: no invented shade.
    expect(
      await screen.findByText(lineVariantLabel({ sizeLabel: '200×200' }, 'fr')),
    ).toBeInTheDocument()
  })

  it('blocks a no-op exchange: no trace, no stock movement, confirm disabled', async () => {
    const { saleId } = await seedSale(beigeSable160, 'stock1')
    const before = await loadSnapshot()

    renderSheet(saleId)
    await openExchange()

    expect(exchangeConfirm()).toBeDisabled()
    expect(screen.getByText(fr('journal.exchangeSame'))).toBeInTheDocument()
    fireEvent.click(exchangeConfirm())

    const after = await loadSnapshot()
    expect(after.sales.find((item) => item.id === saleId)?.note).toBeNull()
    expect(after.stockMovements).toHaveLength(before.stockMovements.length)
  })

  it('warns when a made-to-order size becomes a stock size', async () => {
    // A bed sold as a pending order: exchanging it for a shelf size takes a
    // physical piece out, and the operator must see that direction too.
    const { saleId } = await seedSale(bare200, 'stock2')

    renderSheet(saleId)
    await openExchange()

    await clickHook('[data-exchange-size="180×200"]')
    expect(screen.getByText(fr('journal.exchangeToStock'))).toBeInTheDocument()
  })

  it('warns that a multi-line exchange only covers the first line', async () => {
    // The panel patches `view.lines[0]`: a two-line ticket must say so instead
    // of letting the operator believe both lines moved (UX-SPEC §6.5 #11).
    await seedCatalogue()
    const first = lineOf(beigeSable160, 'stock1')
    const second = lineOf(bleuNuit160, 'stock1')
    const saleId = await createSale(
      {
        ...saleInput(first),
        lines: [first, second],
        paymentDa: first.unitPriceDa + second.unitPriceDa,
      },
      DEFAULT_SETTINGS,
    )
    await useAppStore.getState().refresh()

    renderSheet(saleId)
    await openExchange()

    expect(screen.getByText(fr('journal.firstLineOnly'))).toBeInTheDocument()
  })
})

describe('Variant labels on the tickets', () => {
  it('names the shade in the owner detail', async () => {
    const { saleId } = await seedSale(beigeSable160, 'stock1')

    renderSheet(saleId)

    expect(await screen.findByText(lineVariantLabel(beigeSable160, 'fr'))).toBeInTheDocument()
  })

  it('names the shade on the vendeur ticket, with no cost and no stock count', async () => {
    const { saleId } = await seedSale(beigeSable160, 'stock1')

    renderSheet(saleId, 'vendeur')

    expect(await screen.findByText(lineVariantLabel(beigeSable160, 'fr'))).toBeInTheDocument()
    // The employee never sees the purchase price nor a stock quantity.
    expect(screen.queryByText(fr('journal.costHint'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.resolveCost'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('stock.pieces'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('stock.pieceOne'))).not.toBeInTheDocument()
  })

  it('falls back to the size alone on a ticket written before colours', async () => {
    const saleId = await seedLegacySale()

    renderSheet(saleId)

    expect(
      await screen.findByText(lineVariantLabel({ sizeLabel: '160×190' }, 'fr')),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Sable|Lin|Beige|Bleu/)).not.toBeInTheDocument()
  })
})

describe('Variant labels in the lists', () => {
  const NOW = new Date().toISOString()
  const TODAY = todayKey(DEFAULT_SETTINGS.dayStartHour)

  const sale: Sale = {
    id: 'sale-list',
    createdAt: NOW,
    businessDate: TODAY,
    clientName: 'Ali',
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: NOW,
  }
  const line: SaleLine = {
    id: 'line-list',
    saleId: sale.id,
    productId: product.id,
    variantId: beigeLin180.id,
    nameFr: 'Lit Niva',
    nameAr: 'سرير نيفا',
    emblem: 'lit',
    sizeLabel: '180×200',
    unitPriceDa: 43_500,
    discountDa: 0,
    costDa: null,
    qty: 1,
    categoryId: 'lits',
    ...optionSnapshotOf(beigeLin180),
  }
  const payment: Payment = {
    id: 'payment-list',
    saleId: sale.id,
    amountDa: 43_500,
    paidAt: NOW,
    businessDate: TODAY,
    kind: 'total',
    note: null,
  }

  it('shows the shade on the Journal card', async () => {
    useAppStore.setState({ sales: [sale], lines: [line], payments: [payment] })

    render(
      <I18nProvider language="fr">
        <JournalScreen />
      </I18nProvider>,
    )

    expect(await screen.findByText(/180×200 · Beige Lin/)).toBeInTheDocument()
  })

  it('shows the shade on the vendeur ticket list and never a quantity', async () => {
    useAppStore.setState({ sales: [sale], lines: [line], payments: [payment] })

    render(
      <I18nProvider language="fr">
        <VendeurSalesScreen />
      </I18nProvider>,
    )

    expect(await screen.findByText(/180×200 · Beige Lin/)).toBeInTheDocument()
    expect(screen.queryByText(fr('stock.rupture'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('stock.notCounted'))).not.toBeInTheDocument()
  })
})
