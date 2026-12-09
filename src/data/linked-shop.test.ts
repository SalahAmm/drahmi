import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const adapter = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetchWithTimeout: vi.fn(),
}))

// The real row mappers are kept: the linked read must produce the same domain
// objects as the full snapshot read.
vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return { ...actual, getSession: adapter.getSession, fetchWithTimeout: adapter.fetchWithTimeout }
})

import {
  clearLinkedCache,
  fetchLinkedShop,
  fetchLinkedSnapshot,
  readLinkedCache,
  writeLinkedCache,
} from './linked-shop'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

const SHOP_ID = '0b8e1f2a-1111-4111-8111-111111111111'
const SALE_ID = '1c9f2e3b-2222-4222-8222-222222222222'

const SALE_ROW = {
  id: SALE_ID,
  created_at: '2026-02-01T10:00:00.000Z',
  business_date: '2026-02-01',
  client_name: 'Ali',
  client_phone: null,
  note: null,
  order_state: null,
  delivery_date: null,
  canceled_at: null,
  cancel_reason: null,
  updated_at: '2026-02-01T10:00:00.000Z',
}

beforeEach(() => {
  localStorage.clear()
  adapter.getSession.mockReset()
  adapter.fetchWithTimeout.mockReset()
  adapter.getSession.mockResolvedValue({ access_token: 'token' })
  vi.stubEnv('VITE_SUPABASE_URL', 'https://test.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('fetchLinkedShop', () => {
  it('reports "none" when the shop is not linked', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse([]))
    await expect(fetchLinkedShop()).resolves.toEqual({ status: 'none' })
  })

  it('reports "error" when the endpoint is missing or unreachable', async () => {
    // A 404 means the migration is not applied yet: the cached tab must survive
    // rather than vanish because the cloud could not answer.
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse({ message: 'not found' }, 404))
    await expect(fetchLinkedShop()).resolves.toEqual({ status: 'error' })

    adapter.fetchWithTimeout.mockRejectedValue(new Error('offline'))
    await expect(fetchLinkedShop()).resolves.toEqual({ status: 'error' })
  })

  it('reports "none" for a link id that is not a uuid', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(
      jsonResponse([{ linked_id: 'shop-b",x', label: 'Boutique 2' }]),
    )
    await expect(fetchLinkedShop()).resolves.toEqual({ status: 'none' })
  })

  it('reads the link label and the linked shop name', async () => {
    adapter.fetchWithTimeout.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('shop_links')) {
        return jsonResponse([
          { linked_id: '0b8e1f2a-1111-4111-8111-111111111111', label: 'Atelier Ali' },
        ])
      }
      if (url.includes('shop_settings')) return jsonResponse([{ shop_name: 'Magasin 2' }])
      return jsonResponse([], 200)
    })

    await expect(fetchLinkedShop()).resolves.toEqual({
      status: 'linked',
      shop: {
        id: '0b8e1f2a-1111-4111-8111-111111111111',
        label: 'Atelier Ali',
        shopName: 'Magasin 2',
      },
    })
  })

  it('returns an empty label for the DB default so the UI translates its own title', async () => {
    async function labelFor(label: unknown): Promise<string | undefined> {
      adapter.fetchWithTimeout.mockImplementation(async (input) => {
        const url = String(input)
        if (url.includes('shop_links')) {
          return jsonResponse([{ linked_id: SHOP_ID, label }])
        }
        return jsonResponse([], 200)
      })
      const lookup = await fetchLinkedShop()
      return lookup.status === 'linked' ? lookup.shop.label : undefined
    }

    await expect(labelFor('Boutique 2')).resolves.toBe('')
    await expect(labelFor('  Boutique 2  ')).resolves.toBe('')
    await expect(labelFor('   ')).resolves.toBe('')
    await expect(labelFor(null)).resolves.toBe('')
    await expect(labelFor('Boutique 3')).resolves.toBe('Boutique 3')
  })

  it('needs a cloud session', async () => {
    adapter.getSession.mockResolvedValue(null)
    await expect(fetchLinkedShop()).resolves.toEqual({ status: 'error' })
    expect(adapter.fetchWithTimeout).not.toHaveBeenCalled()
  })
})

describe('fetchLinkedSnapshot', () => {
  it('reads one window and maps sales, lines and payments', async () => {
    adapter.fetchWithTimeout.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/rest/v1/sales?')) {
        expect(url).toContain(`shop_id=eq.${SHOP_ID}`)
        expect(url).toContain('business_date=gte.2026-02-01')
        expect(url).toContain('business_date=lte.2026-02-28')
        return jsonResponse([SALE_ROW])
      }
      if (url.includes('/rest/v1/sale_lines?')) {
        expect(url).toContain(`sale_id=in.("${SALE_ID}")`)
        return jsonResponse([
          {
            id: 'l1',
            sale_id: SALE_ID,
            product_id: null,
            variant_id: null,
            name_fr: 'Ortho',
            name_ar: 'أورتو',
            emblem: 'matelas',
            size_label: '160×190',
            unit_price_da: 38_000,
            discount_da: 0,
            cost_da: null,
            qty: 1,
            category_id: 'matelas',
          },
        ])
      }
      if (url.includes('/rest/v1/sale_payments?')) {
        return jsonResponse([
          {
            id: 'p1',
            sale_id: SALE_ID,
            amount_da: 20_000,
            paid_at: '2026-02-01T10:00:00.000Z',
            business_date: '2026-02-01',
            kind: 'avance',
            note: null,
          },
        ])
      }
      return jsonResponse([], 200)
    })

    const snapshot = await fetchLinkedSnapshot(SHOP_ID, {
      from: '2026-02-01',
      to: '2026-02-28',
    })

    expect(snapshot?.sales).toHaveLength(1)
    expect(snapshot?.sales[0]?.id).toBe(SALE_ID)
    expect(snapshot?.lines[0]?.nameFr).toBe('Ortho')
    expect(snapshot?.lines[0]?.costDa).toBeNull()
    expect(snapshot?.payments[0]?.amountDa).toBe(20_000)
    expect(snapshot?.from).toBe('2026-02-01')
    expect(snapshot?.to).toBe('2026-02-28')
    expect(snapshot?.truncated).toBe(false)
  })

  it('refuses a linked id that is not a uuid, without a network call', async () => {
    await expect(
      fetchLinkedSnapshot('shop-b",x', { from: '2026-02-01', to: '2026-02-28' }),
    ).resolves.toBeNull()
    expect(adapter.fetchWithTimeout).not.toHaveBeenCalled()
  })

  it('returns null when a page fails, so the cache is kept', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse({ message: 'boom' }, 500))
    await expect(
      fetchLinkedSnapshot(SHOP_ID, { from: '2026-02-01', to: '2026-02-28' }),
    ).resolves.toBeNull()
  })
})

describe('linked-shop cache', () => {
  it('round-trips the link and the last snapshot', () => {
    writeLinkedCache(
      { id: SHOP_ID, label: 'Boutique 2', shopName: 'Magasin 2' },
      {
        from: '2026-02-01',
        to: '2026-02-01',
        sales: [],
        lines: [],
        payments: [],
        fetchedAt: 'now',
      },
    )

    const cached = readLinkedCache()
    expect(cached?.link.id).toBe(SHOP_ID)
    expect(cached?.snapshot.fetchedAt).toBe('now')

    clearLinkedCache()
    expect(readLinkedCache()).toBeNull()
  })

  it('normalises a cached DB default label so the tab can translate it', () => {
    localStorage.setItem(
      'drahmi.linked.v1',
      JSON.stringify({
        version: 1,
        link: { id: SHOP_ID, label: 'Boutique 2', shopName: null },
        snapshot: {
          from: '2026-02-01',
          to: '2026-02-01',
          sales: [],
          lines: [],
          payments: [],
          fetchedAt: 'now',
        },
      }),
    )

    expect(readLinkedCache()?.link.label).toBe('')

    localStorage.setItem(
      'drahmi.linked.v1',
      JSON.stringify({
        version: 1,
        link: { id: SHOP_ID, label: 'Atelier Ali', shopName: null },
        snapshot: {
          from: '2026-02-01',
          to: '2026-02-01',
          sales: [],
          lines: [],
          payments: [],
          fetchedAt: 'now',
        },
      }),
    )
    expect(readLinkedCache()?.link.label).toBe('Atelier Ali')
  })

  it('ignores an old cache version and a corrupted payload', () => {
    localStorage.setItem(
      'drahmi.linked.v1',
      JSON.stringify({
        version: 0,
        link: { id: SHOP_ID, label: 'x', shopName: null },
        snapshot: { from: 'a', to: 'b', sales: [], lines: [], payments: [], fetchedAt: 'now' },
      }),
    )
    expect(readLinkedCache()).toBeNull()

    localStorage.setItem('drahmi.linked.v1', '{ not json')
    expect(readLinkedCache()).toBeNull()
    localStorage.setItem('drahmi.linked.v1', JSON.stringify({ link: { id: 'x' }, snapshot: null }))
    expect(readLinkedCache()).toBeNull()
  })

  it('rejects a cached sale without its dates (the sort would throw)', () => {
    localStorage.setItem(
      'drahmi.linked.v1',
      JSON.stringify({
        version: 1,
        link: { id: SHOP_ID, label: 'Boutique 2', shopName: null },
        snapshot: {
          from: '2026-02-01',
          to: '2026-02-01',
          sales: [{ id: SALE_ID }],
          lines: [],
          payments: [],
          fetchedAt: 'now',
        },
      }),
    )
    expect(readLinkedCache()).toBeNull()
  })
})
