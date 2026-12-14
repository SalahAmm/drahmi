import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { LinkedSnapshot } from '@/data/linked-shop'
import type { Sale, SaleLine, StockMovement, StockMovementKind } from '@/domain/types'

import { useBedOrders } from './hooks'
import { useLinkedShopStore } from './linked-shop'
import { useAppStore } from './store'

/**
 * `useBedOrders` is the single read of the bed queue: the sheet displays
 * `pendingQty`, lists `orders` and reconciles the remainder as `unnamedQty`.
 * These tests pin the arithmetic and the shop separation directly, without a
 * rendered screen, because a wrong `unnamedQty` shows the employee's orders as
 * the owner's starting count.
 */

interface Probe {
  orders: {
    saleId: string
    saleLineId: string
    qty: number
    clientName: string | null
    shop: string
  }[]
  namedQty: number
  unnamedQty: number
  pendingQty: number
  counted: boolean
}

/** Renders the hook's exact payload as JSON. */
function ProbeView({
  variantId,
  stockId,
}: {
  variantId: string | null
  stockId: 'stock1' | 'stock2'
}) {
  const data = useBedOrders(variantId, stockId)
  return <pre data-testid="probe">{JSON.stringify(data)}</pre>
}

function readProbe(): Probe {
  const node = screen.getByTestId('probe')
  return JSON.parse(node.textContent ?? '{}') as Probe
}

function movement(patch: Partial<StockMovement> & { id: string; deltaQty: number }): StockMovement {
  return {
    stockId: 'stock1',
    variantId: 'bed',
    kind: 'commande' as StockMovementKind,
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    createdAt: '2026-01-01T09:00:00.000Z',
    businessDate: '2026-01-01',
    ...patch,
  }
}

function sale(patch: Partial<Sale> & { id: string }): Sale {
  return {
    createdAt: '2026-01-01T09:00:00.000Z',
    businessDate: '2026-01-01',
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: 'ordered',
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: '2026-01-01T09:00:00.000Z',
    ...patch,
  }
}

function line(patch: Partial<SaleLine> & { id: string; saleId: string }): SaleLine {
  return {
    productId: 'product-bed',
    variantId: 'bed',
    nameFr: 'Lit Niva',
    nameAr: 'سرير نيفا',
    emblem: 'lit',
    sizeLabel: '160×200',
    unitPriceDa: 50_000,
    discountDa: 0,
    costDa: 38_000,
    qty: 1,
    categoryId: 'lits',
    ...patch,
  }
}

function snapshot(patch: Partial<LinkedSnapshot> = {}): LinkedSnapshot {
  return {
    from: '2026-01-01',
    to: '2026-01-31',
    fetchedAt: '2026-01-31T10:00:00.000Z',
    sales: [],
    lines: [],
    payments: [],
    ...patch,
  }
}

beforeEach(() => {
  useAppStore.setState({ stockMovements: [], linkedStock: [], lines: [], sales: [] })
  useLinkedShopStore.setState({ snapshot: null, link: null })
})

afterEach(cleanup)

describe('useBedOrders', () => {
  /** The owner's count of 6, with 2 own and 2 linked orders already named. */
  function shopWithBothQueues(): void {
    const ownSales = [
      sale({ id: 'sale-own', clientName: 'Ali', createdAt: '2026-01-01T09:00:00.000Z' }),
      sale({ id: 'sale-own-2', clientName: null, createdAt: '2026-01-01T10:00:00.000Z' }),
    ]
    const linkedSales = [
      sale({ id: 'remote-known', clientName: 'Karim', createdAt: '2026-01-01T08:00:00.000Z' }),
      // The second employee ticket is outside the read-only window: unresolved.
      sale({ id: 'remote-anon', clientName: null }),
    ]
    useAppStore.setState({
      sales: [...ownSales],
      lines: [
        line({ id: 'line-own', saleId: 'sale-own' }),
        line({ id: 'line-own-2', saleId: 'sale-own-2' }),
      ],
      // The latest inventory is the **unnamed** remainder: 6 typed - 4 named.
      stockMovements: [
        movement({
          id: 'count-bed',
          kind: 'inventaire',
          deltaQty: 2,
          createdAt: '2026-01-02T10:00:00.000Z',
        }),
        movement({
          id: 'impact-own',
          deltaQty: 1,
          saleId: 'sale-own',
          saleLineId: 'line-own',
          createdAt: '2026-01-01T09:00:00.000Z',
        }),
        movement({
          id: 'impact-own-2',
          deltaQty: 1,
          saleId: 'sale-own-2',
          saleLineId: 'line-own-2',
          createdAt: '2026-01-01T10:00:00.000Z',
        }),
      ],
      linkedStock: [
        movement({
          id: 'impact-linked',
          deltaQty: 1,
          saleId: 'remote-known',
          saleLineId: 'remote-line',
          createdAt: '2026-01-01T08:00:00.000Z',
        }),
        movement({
          id: 'impact-linked-anon',
          deltaQty: 1,
          saleId: 'remote-anon',
          saleLineId: 'remote-line-anon',
          createdAt: '2026-01-03T08:00:00.000Z',
        }),
      ],
    })
    useLinkedShopStore.setState({
      snapshot: snapshot({
        sales: linkedSales,
        lines: [line({ id: 'remote-line', saleId: 'remote-known' })],
      }),
    })
  }

  it('reconciles named orders and the owner remainder into the displayed queue', () => {
    shopWithBothQueues()
    render(<ProbeView variantId="bed" stockId="stock1" />)

    const probe = readProbe()
    expect(probe.pendingQty).toBe(6)
    expect(probe.namedQty).toBe(4)
    // Only the owner's nameless 2: the two linked orders are never « comptage
    // initial », they are the employee's named/unknown queue.
    expect(probe.unnamedQty).toBe(2)
    expect(probe.counted).toBe(true)
    // The list and the number always reconcile.
    expect(probe.namedQty + probe.unnamedQty).toBe(probe.pendingQty)
  })

  it('lists both shops oldest first, with the buyer each snapshot can resolve', () => {
    shopWithBothQueues()
    render(<ProbeView variantId="bed" stockId="stock1" />)

    const probe = readProbe()
    expect(probe.orders.map((order) => order.saleId)).toEqual([
      'remote-known',
      'sale-own',
      'sale-own-2',
      // An unresolved impact has no sale to name: the screen chooses the label.
      '',
    ])
    expect(probe.orders.map((order) => order.shop)).toEqual(['linked', 'own', 'own', 'linked'])
    expect(probe.orders[0]?.clientName).toBe('Karim')
    expect(probe.orders[1]?.clientName).toBe('Ali')
    // No resolvable sale: null, so the screen can choose « Sans nom » (own) or
    // « Boutique 2 » (linked). The hook never invents a name.
    expect(probe.orders[2]?.clientName).toBeNull()
    expect(probe.orders[3]?.clientName).toBeNull()
  })

  it('clamps a negative or inherited baseline to zero', () => {
    useAppStore.setState({
      stockMovements: [
        // Count 0 while two named orders were active: the stored baseline is -2.
        movement({ id: 'count-bed', kind: 'inventaire', deltaQty: -2 }),
      ],
    })
    render(<ProbeView variantId="bed" stockId="stock1" />)

    const probe = readProbe()
    expect(probe.pendingQty).toBe(0)
    expect(probe.namedQty).toBe(0)
    expect(probe.unnamedQty).toBe(0)
    expect(probe.counted).toBe(true)
  })

  it('reads an uncounted queue from its active orders only', () => {
    useAppStore.setState({
      stockMovements: [
        movement({ id: 'order-1', deltaQty: 2 }),
        movement({
          id: 'delivered',
          deltaQty: 3,
          active: false,
          deactivatedBy: 'delivered',
        }),
      ],
    })
    render(<ProbeView variantId="bed" stockId="stock1" />)

    const probe = readProbe()
    expect(probe.pendingQty).toBe(2)
    expect(probe.counted).toBe(false)
    expect(probe.orders).toHaveLength(1)
  })

  it('returns an empty, uncounted payload without a variant', () => {
    render(<ProbeView variantId={null} stockId="stock1" />)

    expect(readProbe()).toEqual({
      orders: [],
      namedQty: 0,
      unnamedQty: 0,
      pendingQty: 0,
      counted: false,
    })
  })

  it('never mixes two shades of the same size', () => {
    // Two shades of one size are two variants: each queue reads its own variant
    // only, so the buyer of « Beige sable » never appears under « Beige lin »
    // (SPEC §7 #19, V4).
    useAppStore.setState({
      sales: [
        sale({ id: 'sale-sable', clientName: 'Ali' }),
        sale({ id: 'sale-lin', clientName: 'Karim' }),
      ],
      lines: [
        line({ id: 'line-sable', saleId: 'sale-sable', variantId: 'bed-sable' }),
        line({ id: 'line-lin', saleId: 'sale-lin', variantId: 'bed-lin' }),
      ],
      stockMovements: [
        movement({
          id: 'order-sable',
          variantId: 'bed-sable',
          deltaQty: 1,
          saleId: 'sale-sable',
          saleLineId: 'line-sable',
        }),
        movement({
          id: 'order-lin',
          variantId: 'bed-lin',
          deltaQty: 2,
          saleId: 'sale-lin',
          saleLineId: 'line-lin',
        }),
      ],
    })

    const { rerender } = render(<ProbeView variantId="bed-sable" stockId="stock1" />)
    const sable = readProbe()
    expect(sable.pendingQty).toBe(1)
    expect(sable.namedQty).toBe(1)
    expect(sable.orders.map((order) => order.clientName)).toEqual(['Ali'])

    rerender(<ProbeView variantId="bed-lin" stockId="stock1" />)
    const lin = readProbe()
    expect(lin.pendingQty).toBe(2)
    expect(lin.namedQty).toBe(2)
    expect(lin.orders.map((order) => order.clientName)).toEqual(['Karim'])
  })
})
