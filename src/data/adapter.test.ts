import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OutboxItem } from '@/domain/types'

import {
  coalesceOutboxItems,
  LocalDevAdapter,
  OfflineUnlockError,
  SupabaseAdapter,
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

  it('does not touch the network without a cloud session', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(new SupabaseAdapter(SUPABASE_URL).fetchAll()).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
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
    await expect(adapter.verifyPin('1234567')).rejects.toBeInstanceOf(OfflineUnlockError)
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

    await expect(new SupabaseAdapter(SUPABASE_URL).verifyPin('1234567')).resolves.toBe(true)
    expect(localStorage.getItem(SESSION_KEY)).not.toBeNull()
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
