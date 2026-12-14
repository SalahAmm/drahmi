import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_CATEGORIES, resolveCategories } from '@/domain/categories'
import type { Category, OutboxItem } from '@/domain/types'

import {
  coalesceOutboxItems,
  LocalDevAdapter,
  OfflineUnlockError,
  SupabaseAdapter,
  UnconfiguredAdapter,
} from './adapter'

const SUPABASE_URL = 'https://supabase.test'
const SESSION_KEY = 'drahmi.supabase.session'
const CREATED_AT = '2026-01-01T10:00:00.000Z'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function seedSession(): void {
  localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'shop-user' },
    }),
  )
}

function requestUrl(input: RequestInfo | URL): URL {
  return new URL(String(input))
}

function settingsRow(): Record<string, unknown> {
  return {
    shop_id: 'shop-user',
    shop_name: 'Literie & Lits',
    language: 'fr',
    theme: 'system',
    currency: 'da',
    day_start_hour: 0,
    float_da: 0,
    onboarded: true,
    created_at: CREATED_AT,
  }
}

function pageOf<T>(rows: T[], offset: number, limit: number): T[] {
  return rows.slice(offset, offset + limit)
}

let counter = 0

function outboxItem(
  patch: Partial<OutboxItem> & Pick<OutboxItem, 'entity' | 'entityId'>,
): OutboxItem {
  counter += 1
  return {
    id: `outbox-${counter}`,
    entity: patch.entity,
    entityId: patch.entityId,
    op: patch.op ?? 'upsert',
    payload: patch.payload ?? {},
    createdAt: patch.createdAt ?? CREATED_AT,
    attempts: 0,
    lastError: null,
    syncedAt: null,
  }
}

function settingsPayload(): Record<string, unknown> {
  return {
    shopName: 'Literie & Lits',
    language: 'fr',
    theme: 'system',
    currency: 'da',
    dayStartHour: 0,
    floatDa: 0,
    onboarded: true,
  }
}

/** The three defaults (one renamed) plus one custom category. */
function customCategories(): Category[] {
  return [
    { id: 'matelas', nameFr: 'Matelas & sommiers', nameAr: 'مراتب', sortOrder: 0 },
    { id: 'lits', nameFr: 'Lits & commandes', nameAr: 'أسرّة وطلبات', sortOrder: 1 },
    { id: 'autre', nameFr: 'Autres', nameAr: 'أخرى', sortOrder: 2 },
    { id: 'salon', nameFr: 'Salon', nameAr: 'صالون', sortOrder: 3 },
  ]
}

function productPayload(id: string, nameFr = 'Matelas Ortho Confort'): Record<string, unknown> {
  return {
    id,
    nameFr,
    nameAr: 'Ù…Ø±ØªØ¨Ø© Ø·Ø¨ÙŠØ© Ù…Ø±ÙŠØ­Ø©',
    family: 'matelas',
    emblem: 'ortho',
    pinned: false,
    sortOrder: 0,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  }
}

function variantPayload(productId: string): Record<string, unknown> {
  return {
    id: 'variant-1',
    productId,
    sizeLabel: '160Ã—190',
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability: 'stock',
    isDefault: true,
    sortOrder: 0,
    updatedAt: CREATED_AT,
  }
}

function salePayload(saleId: string): Record<string, unknown> {
  return {
    id: saleId,
    createdAt: CREATED_AT,
    businessDate: '2026-01-01',
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: CREATED_AT,
  }
}

function linePayload(saleId: string): Record<string, unknown> {
  return {
    id: 'line-1',
    saleId,
    productId: 'product-1',
    variantId: 'variant-1',
    nameFr: 'Matelas Ortho Confort',
    nameAr: 'Ù…Ø±ØªØ¨Ø© Ø·Ø¨ÙŠØ© Ù…Ø±ÙŠØ­Ø©',
    emblem: 'ortho',
    sizeLabel: '160Ã—190',
    unitPriceDa: 38_000,
    discountDa: 0,
    costDa: 28_000,
    qty: 1,
  }
}

/** A stock ledger row in the local (camelCase) shape the outbox carries. */
function stockMovementPayload(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'movement-1',
    stockId: 'stock1',
    variantId: 'variant-1',
    deltaQty: -2,
    kind: 'vente',
    active: true,
    saleId: 'sale-1',
    saleLineId: 'line-1',
    toStockId: null,
    note: null,
    createdAt: CREATED_AT,
    businessDate: '2026-01-01',
    ...patch,
  }
}

/** A `stock_movements` row exactly as PostgREST returns it. */
function stockMovementRow(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'movement-1',
    shop_id: 'shop-user',
    stock_id: 'stock1',
    variant_id: 'variant-1',
    delta_qty: -2,
    kind: 'vente',
    active: true,
    sale_id: 'sale-1',
    sale_line_id: 'line-1',
    to_stock_id: null,
    note: null,
    business_date: '2026-01-01',
    created_at: CREATED_AT,
    ...patch,
  }
}

/** A sale_lines row as PostgREST returns it (snake_case, nullable category). */
function saleLineRow(saleId: string): Record<string, unknown> {
  return {
    id: 'line-1',
    shop_id: 'shop-user',
    sale_id: saleId,
    product_id: 'product-1',
    variant_id: 'variant-1',
    name_fr: 'Matelas Ortho Confort',
    name_ar: 'Ù…Ø±ØªØ¨Ø© Ø·Ø¨ÙŠØ© Ù…Ø±ÙŠØ­Ø©',
    emblem: 'ortho',
    size_label: '160Ã—190',
    unit_price_da: 38_000,
    discount_da: 0,
    cost_da: 28_000,
    qty: 1,
    category_id: null,
  }
}

beforeEach(() => {
  localStorage.clear()
  counter = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('SupabaseAdapter.fetchAll pagination', () => {
  it('reads every page above the PostgREST 1000-row cap with a stable order', async () => {
    seedSession()
    const products = Array.from({ length: 2505 }, (_, index) => ({
      id: `product-${index}`,
      name_fr: `Matelas ${index}`,
      name_ar: 'Ù…Ø±ØªØ¨Ø©',
      family: 'matelas',
      emblem: 'ortho',
      pinned: false,
      sort_order: index,
      created_at: CREATED_AT,
      updated_at: CREATED_AT,
    }))
    const requests: URL[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      requests.push(url)
      const table = url.pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      if (table === 'products') {
        const offset = Number(url.searchParams.get('offset') ?? '0')
        const limit = Number(url.searchParams.get('limit') ?? '0')
        return jsonResponse(pageOf(products, offset, limit))
      }
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot).not.toBeNull()
    expect(snapshot?.products).toHaveLength(2505)
    expect(snapshot?.products[0]?.id).toBe('product-0')
    expect(snapshot?.products[2504]?.id).toBe('product-2504')

    const productRequests = requests.filter((url) => url.pathname.endsWith('/products'))
    expect(productRequests.map((url) => url.searchParams.get('offset'))).toEqual([
      '0',
      '1000',
      '2000',
    ])
    for (const request of productRequests) {
      expect(request.searchParams.get('limit')).toBe('1000')
      expect(request.searchParams.get('order')).toBe('id.asc')
      expect(request.searchParams.get('select')).toBe('*')
    }

    const settingsRequests = requests.filter((url) => url.pathname.endsWith('/shop_settings'))
    expect(settingsRequests).toHaveLength(1)
    expect(settingsRequests[0]?.searchParams.get('limit')).toBe('1000')
    expect(settingsRequests[0]?.searchParams.get('order')).toBeNull()
    expect(settingsRequests[0]?.searchParams.get('offset')).toBeNull()
  })

  it('scopes every read to the session shop, even when RLS would allow more', async () => {
    // The linked-shop policies widen `select` for the owner. `fetchAll` must not
    // trust that breadth: `applyRemoteSnapshot` clears the local tables, so a
    // linked shop's rows would land in the owner's IndexedDB.
    seedSession()
    const requests: URL[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      requests.push(url)
      const table = url.pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    // Eight legacy tables plus the stock ledger: `stock_movements` joined the
    // full snapshot in migration 007.
    expect(requests).toHaveLength(9)
    for (const request of requests) {
      expect(request.searchParams.get('shop_id')).toBe('eq.shop-user')
    }
  })

  it('keeps paging when a table has exactly one full page', async () => {
    seedSession()
    const variants = Array.from({ length: 1000 }, (_, index) => ({
      id: `variant-${index}`,
      product_id: 'product-1',
      size_label: '160Ã—190',
      sell_price_da: 38_000,
      cost_price_da: 28_000,
      availability: 'stock',
      is_default: index === 0,
      sort_order: index,
      updated_at: CREATED_AT,
    }))
    const offsets: string[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      const table = url.pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      if (table === 'variants') {
        const offset = Number(url.searchParams.get('offset') ?? '0')
        offsets.push(String(offset))
        return jsonResponse(pageOf(variants, offset, 1000))
      }
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot?.variants).toHaveLength(1000)
    // A full page does not prove the table ended: read the next (empty) page.
    expect(offsets).toEqual(['0', '1000'])
  })

  it('returns null instead of a partial snapshot when a page fails', async () => {
    seedSession()
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const table = requestUrl(input).pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      if (table === 'sale_lines') return jsonResponse({ message: 'boom' }, 500)
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(new SupabaseAdapter(SUPABASE_URL).fetchAll()).resolves.toBeNull()
  })

  it('maps cancel_kind back to a typed cancel reason and never trusts a live sale', async () => {
    seedSession()
    const saleRow = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      shop_id: 'shop-user',
      created_at: CREATED_AT,
      business_date: '2026-01-01',
      client_name: null,
      client_phone: null,
      note: null,
      order_state: null,
      delivery_date: null,
      canceled_at: CREATED_AT,
      cancel_reason: 'Erreur de saisie',
      updated_at: CREATED_AT,
      ...extra,
    })
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const table = requestUrl(input).pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      if (table === 'sales') {
        return jsonResponse([
          saleRow('sale-mistake', { cancel_kind: 'mistake' }),
          saleRow('sale-refund', { cancel_kind: 'refund' }),
          saleRow('sale-legacy'),
          // A restored deletion can leave a stale marker on a live sale.
          saleRow('sale-live', { cancel_kind: 'mistake', canceled_at: null }),
        ])
      }
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot?.sales.map((sale) => sale.cancelKind)).toEqual([
      'mistake',
      'refund',
      null,
      null,
    ])
  })

  it('reads a refund movement as a return even when the stored kind is stale', async () => {
    seedSession()
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const table = requestUrl(input).pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      if (table === 'sales') {
        return jsonResponse([
          {
            id: 'sale-refunded',
            shop_id: 'shop-user',
            created_at: CREATED_AT,
            business_date: '2026-01-01',
            client_name: null,
            client_phone: null,
            note: null,
            order_state: null,
            delivery_date: null,
            canceled_at: CREATED_AT,
            cancel_reason: 'Défaut',
            cancel_kind: 'mistake',
            updated_at: CREATED_AT,
          },
        ])
      }
      if (table === 'cash_movements') {
        return jsonResponse([
          {
            id: 'movement-1',
            shop_id: 'shop-user',
            category: 'remboursement',
            amount_da: 38_000,
            note: 'Défaut',
            sale_id: 'sale-refunded',
            margin_delta_da: null,
            created_at: CREATED_AT,
            business_date: '2026-01-01',
            updated_at: CREATED_AT,
          },
        ])
      }
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot?.sales[0]?.cancelKind).toBe('refund')
  })

  it('does not touch the network without a cloud session', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(new SupabaseAdapter(SUPABASE_URL).fetchAll()).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("maps the shop's own stock ledger, scoped to the shop", async () => {
    seedSession()
    const stockRequests: URL[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      const table = url.pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      if (table === 'stock_movements') {
        stockRequests.push(url)
        return jsonResponse([
          stockMovementRow(),
          // A loose/legacy row: missing destination rules, string delta, an
          // unknown close reason and a stock id from a future version must not
          // be guessed into a float or a crash.
          stockMovementRow({
            id: 'legacy-row',
            stock_id: 'stock9',
            active: null,
            delta_qty: '-2.9',
            kind: 'weird',
            deactivated_by: 'stale',
          }),
          stockMovementRow({
            id: 'closed-row',
            active: false,
            delta_qty: -1,
            deactivated_by: 'exchange',
          }),
          // The V3 model: a pending bed order, released by a delivery.
          stockMovementRow({
            id: 'bed-order',
            kind: 'commande',
            delta_qty: 1,
            active: false,
            deactivated_by: 'delivered',
          }),
        ])
      }
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(stockRequests).toHaveLength(1)
    expect(stockRequests[0]?.searchParams.get('shop_id')).toBe('eq.shop-user')
    expect(stockRequests[0]?.searchParams.get('select')).toBe('*')
    expect(stockRequests[0]?.searchParams.get('order')).toBe('id.asc')

    expect(snapshot?.stockMovements).toHaveLength(4)
    expect(snapshot?.stockMovements[0]).toEqual({
      id: 'movement-1',
      stockId: 'stock1',
      variantId: 'variant-1',
      deltaQty: -2,
      kind: 'vente',
      active: true,
      // Legacy rows without the column are live manual rows, never "cancelled".
      deactivatedBy: null,
      saleId: 'sale-1',
      saleLineId: 'line-1',
      toStockId: null,
      note: null,
      createdAt: CREATED_AT,
      businessDate: '2026-01-01',
    })
    expect(snapshot?.stockMovements[1]).toMatchObject({
      stockId: 'stock1',
      deltaQty: -2,
      kind: 'inventaire',
      active: true,
      toStockId: null,
      // An unknown reason from a newer client degrades to null, never crashes.
      deactivatedBy: null,
    })
    // Both closed-by reasons survive the wire round trip.
    expect(snapshot?.stockMovements[2]).toMatchObject({
      id: 'closed-row',
      active: false,
      deactivatedBy: 'exchange',
    })
    // A pending bed order is a first-class row: `commande` is read as-is and a
    // delivery keeps its own reason, distinct from a cancellation.
    expect(snapshot?.stockMovements[3]).toEqual({
      id: 'bed-order',
      stockId: 'stock1',
      variantId: 'variant-1',
      deltaQty: 1,
      kind: 'commande',
      active: false,
      deactivatedBy: 'delivered',
      saleId: 'sale-1',
      saleLineId: 'line-1',
      toStockId: null,
      note: null,
      createdAt: CREATED_AT,
      businessDate: '2026-01-01',
    })
    // The ledger carries no amount: nothing the cloud can return becomes money.
    for (const key of Object.keys(snapshot?.stockMovements[0] ?? {})) {
      expect(key).not.toMatch(/_da$|amount|price|cost/i)
    }
  })
})

describe('SupabaseAdapter.verifyPin offline behaviour', () => {
  it('throws a typed offline error on network failure and never accepts the PIN', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    const adapter = new SupabaseAdapter(SUPABASE_URL)
    await expect(adapter.verifyPin('123456')).rejects.toBeInstanceOf(OfflineUnlockError)
    // The old bug: a stale session made any PIN valid. Nothing may be written.
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('returns false for a rejected PIN (the request reached the cloud)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({ ok: false, error: 'invalid_code' }, 401)),
    )

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPin('0000000')).resolves.toBe(false)
  })

  it('stores the cloud session only after the PIN is accepted', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        jsonResponse({
          ok: true,
          access_token: 'token',
          refresh_token: 'refresh',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id: 'shop-user' },
        }),
      ),
    )

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPin('123456')).resolves.toBe(true)
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull()
  })
})

describe('SupabaseAdapter.verifyPinDetail', () => {
  function stubFetchResponse(makeResponse: () => Response | Promise<Response>): void {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => makeResponse()),
    )
  }

  it('accepts the PIN and stores the cloud session on a 200 with a session', async () => {
    stubFetchResponse(() =>
      jsonResponse({
        ok: true,
        access_token: 'token',
        refresh_token: 'refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: 'shop-user' },
      }),
    )

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'accepted',
    )
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull()
  })

  it('reads a 401 invalid_code as a real rejection and writes no session', async () => {
    stubFetchResponse(() => jsonResponse({ ok: false, error: 'invalid_code' }, 401))

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('0000000')).resolves.toBe(
      'rejected',
    )
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('reads a 429 rate_limited as a real rejection (the cloud decided)', async () => {
    stubFetchResponse(() => jsonResponse({ ok: false, error: 'rate_limited' }, 429))

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'rejected',
    )
  })

  it('reports a 5xx as unavailable instead of a wrong code', async () => {
    stubFetchResponse(() => jsonResponse({ message: 'boom' }, 503))

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'unavailable',
    )
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('reports a 408 timeout as unavailable', async () => {
    stubFetchResponse(() => jsonResponse({ message: 'timeout' }, 408))

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'unavailable',
    )
  })

  it('reports a network failure as unavailable, never accepting the PIN', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'unavailable',
    )
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('reports a 200 without a usable session as unavailable, not accepted', async () => {
    stubFetchResponse(() => jsonResponse({ ok: true }))

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'unavailable',
    )
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('does not treat a refusal that says nothing about the code (400) as wrong', async () => {
    stubFetchResponse(() => jsonResponse({ error: 'invalid_request' }, 400))

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPinDetail('123456')).resolves.toBe(
      'unavailable',
    )
  })
})

describe('SupabaseAdapter.pushOutbox', () => {
  it('keeps pushing after a failed row and reports only that failure', async () => {
    seedSession()
    const calls: URL[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      calls.push(url)
      if (url.pathname.endsWith('/products')) return jsonResponse({ message: 'constraint' }, 400)
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const settings = outboxItem({ entity: 'settings', entityId: 'app', payload: settingsPayload() })
    const product = outboxItem({
      entity: 'product',
      entityId: 'product-1',
      payload: productPayload('product-1'),
    })
    const variant = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload('product-1'),
    })
    const line = outboxItem({
      entity: 'sale_line',
      entityId: 'line-1',
      payload: linePayload('sale-1'),
    })

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      line,
      product,
      variant,
      settings,
    ])

    expect(result.syncedIds).toEqual([settings.id, variant.id, line.id])
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0]?.id).toBe(product.id)
    expect(result.failures[0]?.error).toContain('products')
    // Parent ordering survived, and the line still went out after the failure.
    expect(calls.map((url) => url.pathname.split('/').pop())).toEqual([
      'shop_settings',
      'products',
      'variants',
      'sale_lines',
    ])
  })

  it('coalesces to the latest state per entity and pushes parents first', async () => {
    seedSession()
    const posts: { table: string; body: unknown }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const table = requestUrl(input).pathname.split('/').pop() ?? ''
      posts.push({
        table,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      })
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const older = outboxItem({
      entity: 'product',
      entityId: 'product-1',
      payload: productPayload('product-1', 'Ancien nom'),
      createdAt: '2026-01-01T09:00:00.000Z',
    })
    const newer = outboxItem({
      entity: 'product',
      entityId: 'product-1',
      payload: productPayload('product-1', 'Nouveau nom'),
      createdAt: '2026-01-01T10:00:00.000Z',
    })
    const sale = outboxItem({
      entity: 'sale',
      entityId: 'sale-1',
      payload: salePayload('sale-1'),
      createdAt: '2026-01-01T11:00:00.000Z',
    })

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([sale, newer, older])

    expect(result.failures).toEqual([])
    expect(result.syncedIds).toHaveLength(3)
    expect(posts.map((post) => post.table)).toEqual(['products', 'sales'])
    const productBody = posts[0]?.body as { name_fr: string }[]
    expect(productBody).toHaveLength(1)
    expect(productBody[0]?.name_fr).toBe('Nouveau nom')
  })

  it('marks every row as failed when the cloud session is gone, without fetching', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const items = [
      outboxItem({ entity: 'product', entityId: 'product-1', payload: productPayload('p1') }),
      outboxItem({ entity: 'sale', entityId: 'sale-1', payload: salePayload('sale-1') }),
    ]

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(result.syncedIds).toEqual([])
    expect(result.failures.map((failure) => failure.id)).toEqual(items.map((item) => item.id))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends cancel_kind only for a deletion by mistake', async () => {
    seedSession()
    const posts: { table: string; body: Record<string, unknown>[] }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const table = requestUrl(input).pathname.split('/').pop() ?? ''
      posts.push({
        table,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : [],
      })
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const normal = outboxItem({
      entity: 'sale',
      entityId: 'sale-1',
      payload: salePayload('sale-1'),
      createdAt: '2026-01-01T10:00:00.000Z',
    })
    const mistake = outboxItem({
      entity: 'sale',
      entityId: 'sale-2',
      payload: {
        ...salePayload('sale-2'),
        canceledAt: '2026-01-01T11:00:00.000Z',
        cancelReason: 'Erreur de saisie',
        cancelKind: 'mistake',
      },
      createdAt: '2026-01-01T11:00:00.000Z',
    })
    const refund = outboxItem({
      entity: 'sale',
      entityId: 'sale-3',
      payload: {
        ...salePayload('sale-3'),
        canceledAt: '2026-01-01T12:00:00.000Z',
        cancelReason: 'Défaut',
        cancelKind: 'refund',
      },
      createdAt: '2026-01-01T12:00:00.000Z',
    })

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([normal, mistake, refund])

    const saleBodies = posts
      .filter((post) => post.table === 'sales')
      .flatMap((post) => post.body ?? [])
    expect(saleBodies).toHaveLength(3)
    // A normal sale and a classic refund keep the historical payload: a lagging
    // migration can never block everyday sync, only a deletion waits for it.
    expect(saleBodies[0]).not.toHaveProperty('cancel_kind')
    expect(saleBodies[1]?.cancel_kind).toBe('mistake')
    expect(saleBodies[2]).not.toHaveProperty('cancel_kind')
  })

  it('serializes a stock movement as quantities only, scoped to the shop', async () => {
    seedSession()
    const posts: { url: URL; body: Record<string, unknown>[] }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = requestUrl(input)
      const raw: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
      posts.push({ url, body: Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [] })
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const create = outboxItem({
      entity: 'stock_movement',
      entityId: 'movement-1',
      payload: stockMovementPayload(),
    })
    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([create])

    expect(posts).toHaveLength(1)
    expect(posts[0]?.url.pathname).toBe('/rest/v1/stock_movements')
    expect(posts[0]?.url.searchParams.get('on_conflict')).toBe('id')
    // The exact 14 columns of migration 007: quantities, provenance, dates and
    // the close reason. `updated_at` is omitted (the DB trigger owns it) and no
    // `*_da` exists.
    expect(posts[0]?.body[0]).toEqual({
      id: 'movement-1',
      shop_id: 'shop-user',
      stock_id: 'stock1',
      variant_id: 'variant-1',
      delta_qty: -2,
      kind: 'vente',
      active: true,
      deactivated_by: null,
      sale_id: 'sale-1',
      sale_line_id: 'line-1',
      to_stock_id: null,
      note: null,
      business_date: '2026-01-01',
      created_at: CREATED_AT,
    })

    // A refund must reach the cloud as an update of the same row, with the
    // reason that blocks a later restore, and a transfer must keep its
    // destination: the quantity is derived, not stored.
    posts.length = 0
    const deactivation = outboxItem({
      entity: 'stock_movement',
      entityId: 'movement-1',
      payload: stockMovementPayload({ active: false, deactivatedBy: 'cancel' }),
      createdAt: '2026-01-01T11:00:00.000Z',
    })
    const transfer = outboxItem({
      entity: 'stock_movement',
      entityId: 'movement-2',
      payload: stockMovementPayload({
        id: 'movement-2',
        stockId: 'stock1',
        kind: 'transfert',
        deltaQty: -3,
        saleId: null,
        saleLineId: null,
        toStockId: 'stock2',
      }),
    })
    const deliveredOrder = outboxItem({
      entity: 'stock_movement',
      entityId: 'movement-3',
      payload: stockMovementPayload({
        id: 'movement-3',
        kind: 'commande',
        deltaQty: 1,
        active: false,
        deactivatedBy: 'delivered',
      }),
    })
    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([deactivation, transfer, deliveredOrder])

    // The writes of one entity travel as a single array POST (R-MAJ-6): the
    // three ledger rows are in one request, still ordered by (entity, createdAt).
    expect(posts).toHaveLength(1)
    const rows = posts.flatMap((post) => post.body)
    expect(rows).toHaveLength(3)
    const rowsById = new Map(rows.map((row) => [String(row.id), row]))
    expect(rowsById.get('movement-1')).toMatchObject({
      active: false,
      deactivated_by: 'cancel',
    })
    expect(rowsById.get('movement-2')).toMatchObject({
      kind: 'transfert',
      stock_id: 'stock1',
      to_stock_id: 'stock2',
      delta_qty: -3,
      deactivated_by: null,
      sale_id: null,
      sale_line_id: null,
    })
    // The V3 kind and its delivery reason travel unchanged: the cloud constraint
    // accepts both, and the owner's mirror needs them to label « Livrée ».
    expect(rowsById.get('movement-3')).toMatchObject({
      kind: 'commande',
      delta_qty: 1,
      active: false,
      deactivated_by: 'delivered',
    })
    for (const row of rows) {
      for (const key of Object.keys(row)) expect(key).not.toMatch(/_da$|amount|price|cost/i)
      expect(row).not.toHaveProperty('updated_at')
    }
  })
})

describe('SupabaseAdapter categories sync', () => {
  interface Posted {
    table: string
    body: Record<string, unknown>[]
  }

  function capturePosts(): Posted[] {
    const posts: Posted[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const table = requestUrl(input).pathname.split('/').pop() ?? ''
      const raw: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
      const body = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []
      posts.push({ table, body })
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    return posts
  }

  it('sends the default categories too, but never the local marker', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({
        entity: 'settings',
        entityId: 'app',
        payload: {
          ...settingsPayload(),
          categories: [...DEFAULT_CATEGORIES],
          // Device-local: must never leave the device.
          remoteImportedAt: '2026-02-01T09:00:00.000Z',
        },
      }),
    ])

    expect(posts).toHaveLength(1)
    expect(posts[0]?.table).toBe('shop_settings')
    const row = posts[0]?.body[0]
    // The default list is sent on purpose: after deleting the last custom
    // category, the cloud must receive the default list, not keep the old one.
    expect(row?.categories).toEqual([...DEFAULT_CATEGORIES])
    expect(row).not.toHaveProperty('remoteImportedAt')
    expect(row).not.toHaveProperty('remote_imported_at')
  })

  it('omits categories for a legacy settings object that never had the list', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({ entity: 'settings', entityId: 'app', payload: settingsPayload() }),
    ])

    const row = posts[0]?.body[0]
    expect(row).not.toHaveProperty('categories')
  })

  it('sends a customized category list so another device receives it', async () => {
    seedSession()
    const posts = capturePosts()
    const categories = customCategories()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({
        entity: 'settings',
        entityId: 'app',
        payload: { ...settingsPayload(), categories, remoteImportedAt: '2026-02-01T09:00:00.000Z' },
      }),
    ])

    const row = posts[0]?.body[0]
    expect(row?.categories).toEqual(categories)
    expect(row).not.toHaveProperty('remoteImportedAt')
    expect(row).not.toHaveProperty('remote_imported_at')
  })

  it('sends the category snapshot on a sale line', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({
        entity: 'sale_line',
        entityId: 'line-1',
        payload: { ...linePayload('sale-1'), categoryId: 'salon' },
      }),
    ])

    expect(posts[0]?.table).toBe('sale_lines')
    expect(posts[0]?.body[0]?.category_id).toBe('salon')
  })

  it('omits category_id on a legacy line so an upsert cannot erase the cloud value', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({ entity: 'sale_line', entityId: 'line-1', payload: linePayload('sale-1') }),
    ])

    expect(posts[0]?.table).toBe('sale_lines')
    expect(posts[0]?.body[0]).not.toHaveProperty('category_id')
  })

  it('maps a sale line category snapshot and the cloud category list back', async () => {
    seedSession()
    // Deliberately partial and duplicated: the reader must normalise it with
    // the domain resolver (the three defaults always stay present).
    const cloudCategories = [
      { id: 'salon', nameFr: 'Salon', nameAr: 'صالون', sortOrder: 0 },
      { id: 'salon', nameFr: 'Doublon', nameAr: 'مكرر', sortOrder: 1 },
      { id: 'matelas', nameFr: 'Matelas & sommiers', nameAr: 'مراتب', sortOrder: 2 },
    ]
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const table = requestUrl(input).pathname.split('/').pop()
      if (table === 'shop_settings') {
        return jsonResponse([{ ...settingsRow(), categories: cloudCategories }])
      }
      if (table === 'sale_lines')
        return jsonResponse([{ ...saleLineRow('sale-1'), category_id: 'salon' }])
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot?.lines[0]?.categoryId).toBe('salon')
    expect(snapshot?.settings.categories).toEqual([
      { id: 'matelas', nameFr: 'Matelas & sommiers', nameAr: 'مراتب', sortOrder: 0 },
      { id: 'lits', nameFr: 'Lits & commandes', nameAr: 'أسرّة وطلبات', sortOrder: 1 },
      { id: 'autre', nameFr: 'Autres', nameAr: 'أخرى', sortOrder: 2 },
      { id: 'salon', nameFr: 'Salon', nameAr: 'صالون', sortOrder: 3 },
    ])
    expect(snapshot?.settings.categories).toEqual(
      resolveCategories({ categories: cloudCategories }),
    )
  })

  it('leaves categories undefined when the cloud settings predate migration 005', async () => {
    seedSession()
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const table = requestUrl(input).pathname.split('/').pop()
      if (table === 'shop_settings') return jsonResponse([settingsRow()])
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot).not.toBeNull()
    expect(snapshot?.settings.categories).toBeUndefined()
  })
})

describe('SupabaseAdapter.changeLinkedPin', () => {
  function stubPinReply(status: number, body: unknown): void {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse(body, status)),
    )
  }

  it('posts the owner and employee codes to /api/change-linked-pin', async () => {
    const requests: { url: URL; init: RequestInit }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init = {}) => {
        // The endpoint is called with a same-origin relative path.
        requests.push({ url: new URL(String(input), 'https://drahmi.test'), init })
        return jsonResponse({ ok: true })
      }),
    )

    const result = await new SupabaseAdapter(SUPABASE_URL).changeLinkedPin('123456', '482913')

    expect(result).toEqual({ ok: true })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url.pathname).toBe('/api/change-linked-pin')
    expect(requests[0]?.init.method).toBe('POST')
    expect(JSON.parse(String(requests[0]?.init.body))).toEqual({
      currentPin: '123456',
      newPin: '482913',
    })
  })

  it('maps every documented refusal to its typed reason', async () => {
    const cases: { status: number; error: string; reason: string }[] = [
      { status: 401, error: 'invalid_code', reason: 'invalid_code' },
      { status: 400, error: 'invalid_new_code', reason: 'invalid_new_code' },
      { status: 400, error: 'unchanged', reason: 'unchanged' },
      { status: 429, error: 'rate_limited', reason: 'rate_limited' },
      { status: 409, error: 'no_linked_shop', reason: 'no_linked_shop' },
      { status: 500, error: 'server_error', reason: 'server_error' },
      // A degraded server is not a verdict on any code: generic failure.
      { status: 503, error: 'service_unavailable', reason: 'server_error' },
    ]

    for (const entry of cases) {
      stubPinReply(entry.status, { ok: false, error: entry.error })
      const result = await new SupabaseAdapter(SUPABASE_URL).changeLinkedPin('123456', '482913')
      expect(result).toEqual({ ok: false, reason: entry.reason })
    }
  })

  it('reads a non-JSON refusal as a generic server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse('<html>gateway</html>', 502)),
    )

    await expect(
      new SupabaseAdapter(SUPABASE_URL).changeLinkedPin('123456', '482913'),
    ).resolves.toEqual({ ok: false, reason: 'server_error' })
  })

  it('reports a network failure as offline, never as a wrong code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    await expect(
      new SupabaseAdapter(SUPABASE_URL).changeLinkedPin('123456', '482913'),
    ).resolves.toEqual({ ok: false, reason: 'offline' })
  })

  it('is unavailable on the adapters that have no second shop', async () => {
    await expect(new LocalDevAdapter().changeLinkedPin()).resolves.toEqual({
      ok: false,
      reason: 'cloud_required',
    })
    await expect(new UnconfiguredAdapter().changeLinkedPin()).resolves.toEqual({
      ok: false,
      reason: 'cloud_required',
    })
  })
})

describe('coalesceOutboxItems', () => {
  it('keeps the newest row per entity and sorts by dependency order', () => {
    const saleLine = outboxItem({
      entity: 'sale_line',
      entityId: 'line-1',
      payload: linePayload('sale-1'),
      createdAt: '2026-01-01T08:00:00.000Z',
    })
    const oldSale = outboxItem({
      entity: 'sale',
      entityId: 'sale-1',
      payload: salePayload('sale-1'),
      createdAt: '2026-01-01T07:00:00.000Z',
    })
    const newSale = outboxItem({
      entity: 'sale',
      entityId: 'sale-1',
      payload: salePayload('sale-1'),
      createdAt: '2026-01-01T09:00:00.000Z',
    })

    const ordered = coalesceOutboxItems([saleLine, oldSale, newSale])

    expect(ordered.map((item) => item.id)).toEqual([newSale.id, saleLine.id])
  })

  it('pushes a stock movement after its variant and before its sale', () => {
    // The stock row references a variant (a catalogue parent) and a sale line:
    // it must sit between them, which is why PUSH_ORDER leaves room around it.
    const line = outboxItem({
      entity: 'sale_line',
      entityId: 'line-1',
      payload: linePayload('sale-1'),
    })
    const sale = outboxItem({ entity: 'sale', entityId: 'sale-1', payload: salePayload('sale-1') })
    const stock = outboxItem({
      entity: 'stock_movement',
      entityId: 'movement-1',
      payload: stockMovementPayload(),
    })
    const variant = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload('product-1'),
    })

    const ordered = coalesceOutboxItems([line, sale, stock, variant])

    expect(ordered.map((item) => item.entity)).toEqual([
      'variant',
      'stock_movement',
      'sale',
      'sale_line',
    ])
  })
})

describe('LocalDevAdapter', () => {
  it('drains the outbox instantly and never reports a failure', async () => {
    const items = [
      outboxItem({ entity: 'product', entityId: 'product-1', payload: productPayload('p1') }),
      outboxItem({ entity: 'sale', entityId: 'sale-1', payload: salePayload('sale-1') }),
    ]

    const result = await new LocalDevAdapter().pushOutbox(items)

    expect(result.syncedIds).toEqual(items.map((item) => item.id))
    expect(result.failures).toEqual([])
  })
})
