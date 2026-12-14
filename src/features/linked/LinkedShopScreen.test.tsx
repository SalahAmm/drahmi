import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LinkedShop, LinkedSnapshot } from '@/data/linked-shop'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { addDays, formatDateShort, startOfYear, todayKey } from '@/domain/dates'
import { buildSaleViews } from '@/domain/metrics'
import { lineVariantLabel } from '@/domain/options'
import type { Payment, Sale, SaleLine } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

// The canvas renderer needs a real browser: the screen test only asserts that
// it is called with the right report. The dynamic import resolves to this mock.
const pdfMock = vi.hoisted(() => ({ buildLinkedReportPdf: vi.fn() }))
vi.mock('@/features/report/pdf', () => pdfMock)

// The toast is the operator feedback: assert the call instead of rendering it.
const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({ toastManager: { add: toastAdd } }))

// iOS share sheet, stubbed so the component takes the share branch without a
// download navigation jsdom does not implement.
const shareMock = vi.hoisted(() => vi.fn())
const canShareMock = vi.hoisted(() => vi.fn())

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

import { LinkedSaleSheet } from './LinkedSaleSheet'
import { LinkedShopScreen } from './LinkedShopScreen'

const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]): string =>
  translate('fr', key, vars)

const DAY_START_HOUR = DEFAULT_SETTINGS.dayStartHour
// The screen now only renders a snapshot that covers the selected window, so
// the fixture is dated in the current business day instead of 2026-02-01.
const TODAY = todayKey(DAY_START_HOUR)
const YESTERDAY = addDays(TODAY, -1)

const PDF_BYTES = new Uint8Array([37, 80, 68, 70])
const PDF_FILENAME = `bilan-boutique-2-${TODAY}_${TODAY}.pdf`

export interface MockState {
  link: LinkedShop | null
  snapshot: LinkedSnapshot | null
  loading: boolean
  stale: boolean
  error: boolean
  refresh: ReturnType<typeof vi.fn>
}

const store = vi.hoisted(() => ({ state: null as unknown as MockState }))

vi.mock('@/state/linked-shop', () => ({
  useLinkedShopStore: (selector: (state: MockState) => unknown) => selector(store.state),
}))

const LINK: LinkedShop = { id: 'shop-b', label: 'Boutique 2', shopName: 'Magasin 2' }

const SNAPSHOT: LinkedSnapshot = {
  from: TODAY,
  to: TODAY,
  fetchedAt: `${TODAY}T12:00:00.000Z`,
  sales: [
    {
      id: 's1',
      createdAt: `${TODAY}T10:00:00.000Z`,
      businessDate: TODAY,
      clientName: 'Ali',
      clientPhone: null,
      note: null,
      orderState: null,
      deliveryDate: null,
      canceledAt: null,
      cancelReason: null,
      updatedAt: `${TODAY}T10:00:00.000Z`,
    },
  ],
  lines: [
    {
      id: 'l1',
      saleId: 's1',
      productId: null,
      variantId: null,
      nameFr: 'Ortho',
      nameAr: 'أورتو',
      emblem: 'matelas',
      sizeLabel: '160×190',
      unitPriceDa: 38_000,
      discountDa: 0,
      costDa: null,
      qty: 1,
    },
  ],
  payments: [
    {
      id: 'p1',
      saleId: 's1',
      amountDa: 20_000,
      paidAt: `${TODAY}T10:00:00.000Z`,
      businessDate: TODAY,
      kind: 'avance',
      note: null,
    },
  ],
}

/** A ticket the salesman deleted by mistake: a trace, never a counted sale. */
const CANCELED_SALE: Sale = {
  id: 's2',
  createdAt: `${TODAY}T11:00:00.000Z`,
  businessDate: TODAY,
  clientName: 'Sami',
  clientPhone: null,
  note: null,
  orderState: null,
  deliveryDate: null,
  canceledAt: `${TODAY}T11:30:00.000Z`,
  cancelReason: null,
  cancelKind: 'mistake',
  updatedAt: `${TODAY}T11:30:00.000Z`,
}

const CANCELED_LINES: SaleLine[] = [
  {
    id: 'l2',
    saleId: 's2',
    productId: null,
    variantId: null,
    nameFr: 'Sommeil',
    nameAr: 'سومي',
    emblem: 'matelas',
    sizeLabel: '140×190',
    unitPriceDa: 45_000,
    discountDa: 0,
    costDa: null,
    qty: 1,
  },
]

const CANCELED_PAYMENTS: Payment[] = [
  {
    id: 'p2',
    saleId: 's2',
    amountDa: 45_000,
    paidAt: `${TODAY}T11:00:00.000Z`,
    businessDate: TODAY,
    kind: 'avance',
    note: null,
  },
]

function withCanceledSnapshot(): LinkedSnapshot {
  return {
    ...SNAPSHOT,
    sales: [...SNAPSHOT.sales, CANCELED_SALE],
    lines: [...SNAPSHOT.lines, ...CANCELED_LINES],
    payments: [...SNAPSHOT.payments, ...CANCELED_PAYMENTS],
  }
}

/** The five colour snapshots the owner's sale line carries after migration 008. */
const SHADE = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Beige sable',
  optionLabelAr: 'بيج رملي',
  optionHex: '#D8C3A5',
}

/** The same window, with a shaded ticket as the employee sold it. */
function shadedSnapshot(): LinkedSnapshot {
  const [line] = SNAPSHOT.lines
  if (!line) throw new Error('Fixture line missing')
  return { ...SNAPSHOT, lines: [{ ...line, ...SHADE }] }
}

/** The same tickets, read for another business day. */
function datedSnapshot(date: string): LinkedSnapshot {
  return {
    ...SNAPSHOT,
    from: date,
    to: date,
    sales: SNAPSHOT.sales.map((sale) => ({
      ...sale,
      businessDate: date,
      createdAt: `${date}T10:00:00.000Z`,
      updatedAt: `${date}T10:00:00.000Z`,
    })),
    payments: SNAPSHOT.payments.map((payment) => ({
      ...payment,
      businessDate: date,
      paidAt: `${date}T10:00:00.000Z`,
    })),
  }
}

beforeEach(() => {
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
  store.state = {
    link: LINK,
    snapshot: SNAPSHOT,
    loading: false,
    stale: false,
    error: false,
    refresh: vi.fn().mockResolvedValue(undefined),
  }
  toastAdd.mockReset()
  pdfMock.buildLinkedReportPdf.mockReset()
  pdfMock.buildLinkedReportPdf.mockResolvedValue({ bytes: PDF_BYTES, filename: PDF_FILENAME })
  shareMock.mockReset()
  shareMock.mockResolvedValue(undefined)
  canShareMock.mockReset()
  canShareMock.mockReturnValue(true)
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShareMock })
  Object.defineProperty(navigator, 'share', { configurable: true, value: shareMock })
})

afterEach(() => {
  cleanup()
})

function renderScreen(language: 'fr' | 'ar' = 'fr') {
  render(
    <I18nProvider language={language}>
      <LinkedShopScreen />
    </I18nProvider>,
  )
}

describe('LinkedShopScreen', () => {
  it('shows the tickets and the two totals, never a Fayda or a purchase price', () => {
    renderScreen()

    expect(screen.getByText('Boutique 2')).toBeInTheDocument()
    expect(screen.getByText('Magasin 2')).toBeInTheDocument()
    expect(screen.getByText('Ortho')).toBeInTheDocument()
    expect(screen.getByText(/38\s*000/)).toBeInTheDocument()
    expect(screen.getByText(/20\s*000/)).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d’achat/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Caisse attendue/)).not.toBeInTheDocument()
  })

  it('refreshes the window on mount and states that the cash is separate', () => {
    renderScreen()

    expect(store.state.refresh).toHaveBeenCalledTimes(1)
    expect(store.state.refresh).toHaveBeenCalledWith({ from: TODAY, to: TODAY })
    expect(screen.getByText(/Caisse séparée/)).toBeInTheDocument()
  })

  it('shows an empty state instead of a blank list', () => {
    store.state.snapshot = { ...SNAPSHOT, sales: [], lines: [], payments: [] }
    renderScreen()

    expect(screen.getByText(/Aucune vente sur cette période/)).toBeInTheDocument()
  })

  it('keeps a deleted (mistake) ticket visible but out of the totals and the count', () => {
    store.state.snapshot = withCanceledSnapshot()
    renderScreen()

    // The trace is there, labelled with what happened and with the fact that it
    // stays out of every total.
    expect(screen.getByText('Sommeil')).toBeInTheDocument()
    expect(screen.getByText(fr('journal.deletedMistake'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.excludedTotals'))).toBeInTheDocument()

    // Totals are still the live ticket only: 38 000 sold, 20 000 collected.
    // 65 000 would mean the canceled 45 000 leaked into the cash.
    expect(screen.getByText(/20\s*000/)).toBeInTheDocument()
    expect(screen.queryByText(/65\s*000/)).not.toBeInTheDocument()

    // The section counter counts live sales, not canceled traces.
    expect(screen.getByText(fr('linked.saleOne'))).toBeInTheDocument()
    expect(screen.queryByText(fr('linked.salesCount', { n: 2 }))).not.toBeInTheDocument()
  })

  it('explains a canceled ticket in its fiche and hides any paid/reste claim', () => {
    const view = buildSaleViews(
      [...SNAPSHOT.sales, CANCELED_SALE],
      [...SNAPSHOT.lines, ...CANCELED_LINES],
      [...SNAPSHOT.payments, ...CANCELED_PAYMENTS],
    ).find((entry) => entry.sale.id === CANCELED_SALE.id)

    render(
      <I18nProvider language="fr">
        <LinkedSaleSheet open view={view ?? null} onClose={() => undefined} lang="fr" />
      </I18nProvider>,
    )

    expect(screen.getByText(fr('journal.deletedMistake'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.excludedTotals'))).toBeInTheDocument()
    // The only "Payé" left is the amount row: the paid chip is gone.
    expect(screen.getAllByText(fr('journal.paid'))).toHaveLength(1)
    // No reste chip, no reste row: the cancellation replaces both.
    expect(screen.queryByText(fr('journal.reste'))).not.toBeInTheDocument()
    expect(screen.getByText(fr('linked.readOnlyHint'), { exact: false })).toBeInTheDocument()
  })

  it('never shows another window of tickets under the selected period', () => {
    store.state.snapshot = datedSnapshot(YESTERDAY)
    renderScreen()

    expect(screen.queryByText('Ortho')).not.toBeInTheDocument()
    expect(screen.queryByText(/38\s*000/)).not.toBeInTheDocument()
    expect(screen.getByText(fr('linked.loading'))).toBeInTheDocument()
    expect(
      screen.getByText(
        translate('fr', 'linked.otherWindow', {
          from: formatDateShort(YESTERDAY, 'fr'),
          to: formatDateShort(YESTERDAY, 'fr'),
        }),
      ),
    ).toBeInTheDocument()
  })

  it('opens the ticket fiche in read-only: no action, no cost, no Fayda', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: /Ortho/ }))

    // The fiche is shown with its lines, payments and totals…
    expect(screen.getByText(fr('journal.lines'))).toBeInTheDocument()
    expect(screen.getByText(fr('common.total'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.readOnlyHint'), { exact: false })).toBeInTheDocument()

    // …but nothing can be done from here.
    expect(screen.queryByText(fr('journal.deleteSale'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.refund'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('journal.collectReste'), { exact: false })).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.margin'))).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('names the shade on a shaded ticket fiche, still read-only', () => {
    const snapshot = shadedSnapshot()
    const view = buildSaleViews(snapshot.sales, snapshot.lines, snapshot.payments)[0]
    const line = snapshot.lines[0]
    if (!line) throw new Error('Fixture line missing')

    render(
      <I18nProvider language="fr">
        <LinkedSaleSheet open view={view ?? null} onClose={() => undefined} lang="fr" />
      </I18nProvider>,
    )

    // The owner reads the same variant label as his own Journal: size · shade.
    expect(screen.getByText(lineVariantLabel(line, 'fr'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.readOnlyHint'), { exact: false })).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('keeps an old ticket readable: its size alone, never an invented shade', () => {
    const view = buildSaleViews(SNAPSHOT.sales, SNAPSHOT.lines, SNAPSHOT.payments)[0]
    const line = SNAPSHOT.lines[0]
    if (!line) throw new Error('Fixture line missing')

    render(
      <I18nProvider language="fr">
        <LinkedSaleSheet open view={view ?? null} onClose={() => undefined} lang="fr" />
      </I18nProvider>,
    )

    // A ticket written before V4 carries no colour key: the label falls back to
    // the size (SPEC §6 E12) — no invented shade, no blank line.
    expect(screen.getByText(lineVariantLabel(line, 'fr'))).toBeInTheDocument()
    expect(screen.queryByText(/Beige|Sable|Bleu/)).not.toBeInTheDocument()
  })

  it('shows the shade in the sold-products list', async () => {
    const user = userEvent.setup()
    store.state.snapshot = shadedSnapshot()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewProducts') }))

    // The fiche above proves the ticket carries its shade; the « Produits
    // vendus » row receives a `LinkedSoldLine`, which now carries the five
    // colour snapshots too (UX-SPEC §6.4).
    expect(screen.getByText(/160×190 · Beige sable/)).toBeInTheDocument()
  })

  it('shows the linked shop bilans — turnover and cash, never a Fayda', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))

    expect(screen.getByText(fr('insights.totalSold'))).toBeInTheDocument()
    expect(screen.getAllByText(/38\s*000/).length).toBeGreaterThan(0)
    expect(screen.getByText(fr('insights.basket'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.topProducts'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.perDay'))).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('keeps a canceled ticket out of the bilans KPI', async () => {
    const user = userEvent.setup()
    store.state.snapshot = withCanceledSnapshot()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))

    // The 45 000 canceled ticket is not part of the turnover, the basket or the
    // top products: no aggregate may see it.
    expect(screen.queryByText(/45\s*000/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/38\s*000/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/83\s*000/)).not.toBeInTheDocument()
  })

  it('switches the yearly view to months, with a monthly breakdown', async () => {
    const user = userEvent.setup()
    // The mock store does not answer the year refresh: give it the year window
    // up front, as a settled refresh would.
    store.state.snapshot = { ...SNAPSHOT, from: startOfYear(TODAY), to: TODAY }
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('common.year') }))
    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))

    expect(screen.getByText(fr('linked.perMonth'))).toBeInTheDocument()
    expect(screen.getByText(fr('linked.monthlyTable'))).toBeInTheDocument()
    expect(screen.queryByText(fr('linked.perDay'))).not.toBeInTheDocument()
  })

  it('lists the sold products, each line opening its ticket', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewProducts') }))

    expect(screen.getByText(fr('linked.soldProducts'))).toBeInTheDocument()
    expect(screen.getAllByText('Ortho').length).toBeGreaterThan(0)
    expect(screen.getByText(/160×190/)).toBeInTheDocument()
    expect(screen.queryByText(/Fayda/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Prix d.achat/)).not.toBeInTheDocument()
  })

  it('uses the translated title when the linked shop has no label', () => {
    store.state.link = { ...LINK, label: '' }
    renderScreen('ar')

    expect(screen.getByText(translate('ar', 'linked.title'))).toBeInTheDocument()
    expect(screen.queryByText('Boutique 2')).not.toBeInTheDocument()
  })

  it('reloads the freshly computed window when the app returns to the foreground', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T22:00:00'))
    try {
      store.state.snapshot = { ...SNAPSHOT, from: '2026-03-01', to: '2026-03-01' }
      renderScreen()

      expect(store.state.refresh).toHaveBeenLastCalledWith({
        from: '2026-03-01',
        to: '2026-03-01',
      })

      // Past midnight, "Aujourd'hui" is the next business day.
      vi.setSystemTime(new Date('2026-03-02T00:10:00'))
      document.dispatchEvent(new Event('visibilitychange'))

      expect(store.state.refresh).toHaveBeenLastCalledWith({
        from: '2026-03-02',
        to: '2026-03-02',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the window of the newly selected period', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('common.7d') }))

    expect(store.state.refresh).toHaveBeenLastCalledWith({
      from: addDays(TODAY, -6),
      to: TODAY,
    })
  })

  it('disables the PDF export until the window holds a sale', async () => {
    const user = userEvent.setup()
    store.state.snapshot = { ...SNAPSHOT, sales: [], lines: [], payments: [] }
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))

    // The action exists, in the Bilans header, but cannot produce an empty PDF.
    const button = screen.getByRole('button', { name: fr('linked.exportPdf') })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'false')
  })

  it('exports the window on screen as a PDF, then shares it on iOS', async () => {
    const user = userEvent.setup()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))
    await user.click(screen.getByRole('button', { name: fr('linked.exportPdf') }))

    await waitFor(() => expect(pdfMock.buildLinkedReportPdf).toHaveBeenCalledTimes(1))
    // The report is built from the displayed window, never from another period
    // and never from a fresh network read.
    expect(pdfMock.buildLinkedReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Boutique 2',
        shopName: 'Magasin 2',
        from: TODAY,
        to: TODAY,
        dataAt: SNAPSHOT.fetchedAt,
        truncated: false,
        canceledTickets: 0,
        totals: expect.objectContaining({ ca: 38_000, collected: 20_000, tickets: 1 }),
      }),
      { language: 'fr' },
    )

    // The share sheet receives the PDF the renderer returned…
    expect(shareMock).toHaveBeenCalledTimes(1)
    const shared = shareMock.mock.calls[0]?.[0] as { files: File[]; title?: string } | undefined
    expect(shared?.title).toBe(fr('linked.pdfShareTitle', { shop: 'Boutique 2' }))
    expect(shared?.files[0]?.name).toBe(PDF_FILENAME)

    // …and the operator is told the file is ready.
    await waitFor(() =>
      expect(toastAdd).toHaveBeenCalledWith({ title: fr('report.pdfReady'), type: 'success' }),
    )
    expect(toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: fr('report.pdfFailed') }),
    )
  })

  it('counts the canceled tickets in the exported PDF but keeps them out of the totals', async () => {
    const user = userEvent.setup()
    store.state.snapshot = withCanceledSnapshot()
    renderScreen()

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))
    await user.click(screen.getByRole('button', { name: fr('linked.exportPdf') }))

    await waitFor(() => expect(pdfMock.buildLinkedReportPdf).toHaveBeenCalledTimes(1))
    // The 45 000 canceled ticket is reported as excluded, never added back.
    expect(pdfMock.buildLinkedReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        canceledTickets: 1,
        totals: expect.objectContaining({ ca: 38_000, tickets: 1 }),
      }),
      { language: 'fr' },
    )
  })

  it('shows a failure toast when the PDF renderer throws', async () => {
    const user = userEvent.setup()
    renderScreen()
    pdfMock.buildLinkedReportPdf.mockRejectedValueOnce(new Error('canvas indisponible'))

    await user.click(screen.getByRole('button', { name: fr('linked.viewInsights') }))
    await user.click(screen.getByRole('button', { name: fr('linked.exportPdf') }))

    await waitFor(() =>
      expect(toastAdd).toHaveBeenCalledWith({ title: fr('report.pdfFailed'), type: 'error' }),
    )
    expect(toastAdd).not.toHaveBeenCalledWith({
      title: fr('report.pdfReady'),
      type: 'success',
    })
    expect(shareMock).not.toHaveBeenCalled()
  })
})
