import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildSaleViews } from '@/domain/metrics'
import { lineVariantLabel } from '@/domain/options'
import type { Payment, Sale, SaleLine } from '@/domain/types'
import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

// The sheet only needs its labels here: the toast and the drawer chrome are
// visual, so they are stubbed out to keep the DOM assertions on the content.
vi.mock('@/components/ui/toast', () => ({ toastManager: { add: vi.fn() } }))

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

import { DeleteSaleSheet } from './DeleteSaleSheet'

const fr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]): string =>
  translate('fr', key, vars)

const SALE: Sale = {
  id: 'sale-delete',
  createdAt: '2026-02-01T10:00:00.000Z',
  businessDate: '2026-02-01',
  clientName: 'Ali',
  clientPhone: null,
  note: null,
  orderState: null,
  deliveryDate: null,
  canceledAt: null,
  cancelReason: null,
  updatedAt: '2026-02-01T10:00:00.000Z',
}

const PAYMENT: Payment = {
  id: 'payment-delete',
  saleId: SALE.id,
  amountDa: 38_000,
  paidAt: '2026-02-01T10:00:00.000Z',
  businessDate: '2026-02-01',
  kind: 'total',
  note: null,
}

/** The five snapshots a migrated sale line carries (migration 008). */
const SHADE = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Beige sable',
  optionLabelAr: 'بيج رملي',
  optionHex: '#D8C3A5',
}

function saleLine(patch: Partial<SaleLine> = {}): SaleLine {
  return {
    id: 'line-delete',
    saleId: SALE.id,
    productId: 'product-niva',
    variantId: 'variant-beige',
    nameFr: 'Lit Niva',
    nameAr: 'سرير نيفا',
    emblem: 'lit',
    sizeLabel: '160×190',
    unitPriceDa: 38_000,
    discountDa: 0,
    costDa: 28_000,
    qty: 1,
    categoryId: 'lits',
    ...patch,
  }
}

function renderSheet(line: SaleLine) {
  const view = buildSaleViews([SALE], [line], [PAYMENT])[0] ?? null
  return render(
    <I18nProvider language="fr">
      <DeleteSaleSheet open view={view} onClose={() => undefined} />
    </I18nProvider>,
  )
}

beforeEach(() => {
  useAppStore.setState({ sales: [SALE], lines: [], payments: [PAYMENT] })
})

afterEach(cleanup)

describe('DeleteSaleSheet variant label', () => {
  it('names the shade of the sale being deleted', () => {
    // The confirmation sheet must name exactly what disappears: a deletion that
    // shows only the size would be ambiguous between two shades of one size.
    const line = saleLine(SHADE)
    renderSheet(line)

    expect(screen.getByText(lineVariantLabel(line, 'fr'))).toBeInTheDocument()
    expect(screen.getByText(fr('insights.deleteSheetTitle'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('insights.deleteConfirm') })).toBeEnabled()
  })

  it('falls back to the size alone on a ticket written before colours', () => {
    const line = saleLine()
    renderSheet(line)

    // No invented shade, no hole: the historical payload renders its size
    // (SPEC §6 E12).
    expect(screen.getByText(lineVariantLabel(line, 'fr'))).toBeInTheDocument()
    expect(screen.queryByText(/Beige|Sable|Bleu/)).not.toBeInTheDocument()
  })

  it('keeps the shade visible on a loss sale whose deletion is blocked', () => {
    // A sale sold under its cost never disappears: the button is disabled, but
    // the operator still reads which shade he is looking at.
    const line = saleLine({ unitPriceDa: 10_000, ...SHADE })
    renderSheet(line)

    expect(screen.getByText(lineVariantLabel(line, 'fr'))).toBeInTheDocument()
    expect(screen.getByText(fr('insights.deleteBlocked'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: fr('insights.deleteConfirm') })).toBeDisabled()
  })
})
