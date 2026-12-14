import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OutboxItem } from '@/domain/types'

import { SupabaseAdapter, toSaleLine, toVariant, type PushResult } from './adapter'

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

const OPTIONS = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Beige sable',
  optionLabelAr: 'بيج رملي',
  optionHex: '#D8C3A5',
}

const OPTION_COLUMNS = {
  option_family: 'Beige',
  option_family_ar: 'بيج',
  option_label: 'Beige sable',
  option_label_ar: 'بيج رملي',
  option_hex: '#D8C3A5',
}

function variantPayload(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'variant-1',
    productId: 'product-1',
    sizeLabel: '160×190',
    sellPriceDa: 87_000,
    costPriceDa: 60_000,
    availability: 'stock',
    isDefault: true,
    sortOrder: 0,
    updatedAt: CREATED_AT,
    ...patch,
  }
}

function salePayload(): Record<string, unknown> {
  return {
    id: 'sale-1',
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

function linePayload(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'line-1',
    saleId: 'sale-1',
    productId: 'product-1',
    variantId: 'variant-1',
    nameFr: 'Niva',
    nameAr: 'نيفا',
    emblem: 'lit',
    sizeLabel: '160×190',
    unitPriceDa: 87_000,
    discountDa: 0,
    costDa: 60_000,
    qty: 1,
    ...patch,
  }
}

interface Captured {
  url: URL
  method: string
  body: Record<string, unknown>[]
}

function capturePosts(status = 200): Captured[] {
  const captured: Captured[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const raw: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
      captured.push({
        url: requestUrl(input),
        method: init?.method ?? 'GET',
        body: Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [],
      })
      return jsonResponse([], status)
    }),
  )
  return captured
}

beforeEach(() => {
  localStorage.clear()
  counter = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('variant colour columns (serialize, tri-state)', () => {
  it('sends the five option_* columns under their camelCase fields', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({ entity: 'variant', entityId: 'variant-1', payload: variantPayload(OPTIONS) }),
    ])

    expect(posts).toHaveLength(1)
    expect(posts[0]?.url.pathname).toBe('/rest/v1/variants')
    expect(posts[0]?.url.searchParams.get('on_conflict')).toBe('id')
    expect(posts[0]?.body[0]).toMatchObject(OPTION_COLUMNS)
    // The owner's own table keeps its purchase cost: only `linked_catalogue()`
    // must never name it.
    expect(posts[0]?.body[0]?.cost_price_da).toBe(60_000)
  })

  it('omits every colour column for a record that never carried one', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({ entity: 'variant', entityId: 'variant-1', payload: variantPayload() }),
    ])

    const row = posts[0]?.body[0] ?? {}
    for (const key of Object.keys(OPTION_COLUMNS)) expect(row).not.toHaveProperty(key)
  })

  it('sends « colour removed » as five explicit nulls', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({
        entity: 'variant',
        entityId: 'variant-1',
        payload: variantPayload({
          optionFamily: null,
          optionFamilyAr: null,
          optionLabel: null,
          optionLabelAr: null,
          optionHex: null,
        }),
      }),
    ])

    for (const key of Object.keys(OPTION_COLUMNS)) {
      expect(posts[0]?.body[0]).toHaveProperty(key, null)
    }
  })
})

describe('sale line colour snapshots (serialize, tri-state)', () => {
  it('sends the five option_* columns of a coloured ticket', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({ entity: 'sale_line', entityId: 'line-1', payload: linePayload(OPTIONS) }),
    ])

    expect(posts[0]?.url.pathname).toBe('/rest/v1/sale_lines')
    expect(posts[0]?.body[0]).toMatchObject(OPTION_COLUMNS)
  })

  it('keeps the historical payload of a line without a colour', async () => {
    seedSession()
    const posts = capturePosts()

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([
      outboxItem({ entity: 'sale_line', entityId: 'line-1', payload: linePayload() }),
    ])

    const row = posts[0]?.body[0] ?? {}
    for (const key of Object.keys(OPTION_COLUMNS)) expect(row).not.toHaveProperty(key)
  })
})

describe('tolerant readers', () => {
  it('maps a 008 sale-line row to the five snapshots', () => {
    const line = toSaleLine({ id: 'line-1', sale_id: 'sale-1', name_fr: 'Niva', ...OPTION_COLUMNS })
    expect(line).toMatchObject(OPTIONS)
  })

  it('leaves the properties absent when a 007 reply has no colour column', () => {
    const line = toSaleLine({ id: 'line-1', sale_id: 'sale-1', name_fr: 'Niva' })
    expect('optionFamily' in line).toBe(false)
    expect('optionLabel' in line).toBe(false)
  })

  it("maps a variant row and keeps the cost of the shop's own table", () => {
    const migrated = toVariant({
      id: 'variant-1',
      product_id: 'product-1',
      size_label: '160×190',
      sell_price_da: 87_000,
      cost_price_da: 60_000,
      availability: 'stock',
      is_default: true,
      sort_order: 0,
      updated_at: CREATED_AT,
      ...OPTION_COLUMNS,
    })
    expect(migrated).toMatchObject({ ...OPTIONS, costPriceDa: 60_000 })

    const legacy = toVariant({
      id: 'variant-1',
      product_id: 'product-1',
      size_label: '160×190',
      sell_price_da: 87_000,
      cost_price_da: null,
      availability: 'commande',
      is_default: false,
      sort_order: 1,
      updated_at: CREATED_AT,
    })
    expect('optionFamily' in legacy).toBe(false)
    expect('optionLabel' in legacy).toBe(false)
  })
})

describe('fetchAll carries the colours both ways', () => {
  it('maps migrated variants/lines and omits the keys of a 007 base', async () => {
    seedSession()
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const table = requestUrl(input).pathname.split('/').pop()
      if (table === 'shop_settings') {
        return jsonResponse([{ shop_id: 'shop-user', shop_name: 'Literie & Lits' }])
      }
      if (table === 'variants') {
        return jsonResponse([
          {
            id: 'variant-colour',
            product_id: 'product-1',
            size_label: '160×190',
            sell_price_da: 87_000,
            cost_price_da: 60_000,
            availability: 'stock',
            is_default: true,
            sort_order: 0,
            updated_at: CREATED_AT,
            ...OPTION_COLUMNS,
          },
          {
            id: 'variant-legacy',
            product_id: 'product-1',
            size_label: '180×200',
            sell_price_da: 97_000,
            cost_price_da: null,
            availability: 'stock',
            is_default: false,
            sort_order: 1,
            updated_at: CREATED_AT,
          },
        ])
      }
      if (table === 'sale_lines') {
        return jsonResponse([
          { id: 'line-1', sale_id: 'sale-1', name_fr: 'Niva', ...OPTION_COLUMNS },
          { id: 'line-2', sale_id: 'sale-1', name_fr: 'Vitality' },
        ])
      }
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await new SupabaseAdapter(SUPABASE_URL).fetchAll()

    expect(snapshot?.variants[0]).toMatchObject(OPTIONS)
    expect(snapshot?.variants[1] && 'optionLabel' in snapshot.variants[1]).toBe(false)
    expect(snapshot?.lines[0]).toMatchObject(OPTIONS)
    expect(snapshot?.lines[1] && 'optionLabel' in snapshot.lines[1]).toBe(false)
  })
})

describe('batched outbox pushes (R-MAJ-6)', () => {
  it('sends every upsert of one entity as a single array POST', async () => {
    seedSession()
    const posts = capturePosts()

    const items = ['variant-1', 'variant-2', 'variant-3'].map((entityId) =>
      outboxItem({ entity: 'variant', entityId, payload: variantPayload({ id: entityId }) }),
    )
    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(result.failures).toEqual([])
    expect(result.syncedIds).toHaveLength(3)
    expect(posts).toHaveLength(1)
    expect(posts[0]?.url.pathname).toBe('/rest/v1/variants')
    expect(posts[0]?.url.searchParams.get('on_conflict')).toBe('id')
    expect(posts[0]?.body.map((row) => row.id)).toEqual(['variant-1', 'variant-2', 'variant-3'])
  })

  it('chunks above 200 rows instead of sending one huge request', async () => {
    seedSession()
    const posts = capturePosts()
    const items = Array.from({ length: 201 }, (_, index) =>
      outboxItem({
        entity: 'variant',
        entityId: `variant-${index}`,
        payload: variantPayload({ id: `variant-${index}` }),
        createdAt: `2026-01-01T10:00:${String(index % 60).padStart(2, '0')}.000Z`,
      }),
    )

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(result.failures).toEqual([])
    expect(result.syncedIds).toHaveLength(201)
    expect(posts).toHaveLength(2)
    expect(posts[0]?.body).toHaveLength(200)
    expect(posts[1]?.body).toHaveLength(1)
  })

  it('isolates one bad row by replaying a 400 batch row by row', async () => {
    seedSession()
    const requests: Captured[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const raw: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
        const body = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []
        requests.push({ url: requestUrl(input), method: init?.method ?? 'GET', body })
        // The array POST is refused as a whole (one row is bad)…
        if (body.length > 1) return jsonResponse({ message: 'constraint' }, 400)
        // …and only the real culprit keeps failing when sent alone.
        if (body[0]?.id === 'variant-bad') return jsonResponse({ message: 'constraint' }, 400)
        return jsonResponse([])
      }),
    )

    const items = ['variant-good-1', 'variant-bad', 'variant-good-2'].map((entityId) =>
      outboxItem({
        entity: 'variant',
        entityId,
        payload: variantPayload({ id: entityId }),
      }),
    )
    const result: PushResult = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(requests).toHaveLength(4)
    expect(result.failures.map((failure) => failure.id)).toEqual([items[1]?.id])
    expect(result.syncedIds).toHaveLength(2)
    expect(result.failures[0]?.error).toContain('variants')
  })

  it('does not replay a 5xx batch: the whole entity is simply retried later', async () => {
    seedSession()
    const posts = capturePosts(500)
    const items = ['variant-1', 'variant-2'].map((entityId) =>
      outboxItem({ entity: 'variant', entityId, payload: variantPayload({ id: entityId }) }),
    )

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(posts).toHaveLength(1)
    expect(result.syncedIds).toEqual([])
    expect(result.failures).toHaveLength(2)
  })

  it('reports a network failure on the batch without losing the per-row ids', async () => {
    seedSession()
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    const items = ['variant-1', 'variant-2'].map((entityId) =>
      outboxItem({ entity: 'variant', entityId, payload: variantPayload({ id: entityId }) }),
    )

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(result.syncedIds).toEqual([])
    expect(result.failures.map((failure) => failure.id)).toEqual(items.map((item) => item.id))
  })

  it('keeps deletes row by row and acknowledges superseded outbox ids', async () => {
    seedSession()
    const requests: Captured[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const raw: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
        requests.push({
          url: requestUrl(input),
          method: init?.method ?? 'GET',
          body: Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [],
        })
        return jsonResponse([])
      }),
    )

    const older = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload({ optionLabel: 'Ancien nom' }),
      createdAt: '2026-01-01T09:00:00.000Z',
    })
    const newer = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload(OPTIONS),
      createdAt: '2026-01-01T10:00:00.000Z',
    })
    const deleted = outboxItem({ entity: 'variant', entityId: 'variant-2', op: 'delete' })

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([older, newer, deleted])

    expect(result.failures).toEqual([])
    // Both outbox rows of the coalesced record are acknowledged.
    expect(result.syncedIds).toEqual(expect.arrayContaining([older.id, newer.id, deleted.id]))
    const posts = requests.filter((request) => request.method === 'POST')
    const deletes = requests.filter((request) => request.method === 'DELETE')
    expect(posts).toHaveLength(1)
    expect(posts[0]?.body[0]).toMatchObject({ option_label: 'Beige sable' })
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.url.searchParams.get('id')).toBe('eq.variant-2')
  })

  it('keeps parents before children across entities', async () => {
    seedSession()
    const posts = capturePosts()
    const product = outboxItem({
      entity: 'product',
      entityId: 'product-1',
      payload: {
        id: 'product-1',
        nameFr: 'Niva',
        nameAr: 'نيفا',
        family: 'lits',
        emblem: 'lit',
        pinned: false,
        sortOrder: 0,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      },
    })
    const sale = outboxItem({ entity: 'sale', entityId: 'sale-1', payload: salePayload() })
    const line = outboxItem({ entity: 'sale_line', entityId: 'line-1', payload: linePayload() })

    await new SupabaseAdapter(SUPABASE_URL).pushOutbox([line, sale, product])

    expect(posts.map((post) => post.url.pathname.split('/').pop())).toEqual([
      'products',
      'sales',
      'sale_lines',
    ])
  })

  it('sends exactly 200 rows in one request: the chunk size is inclusive', async () => {
    seedSession()
    const posts = capturePosts()
    const items = Array.from({ length: 200 }, (_, index) =>
      outboxItem({
        entity: 'variant',
        entityId: `variant-${index}`,
        payload: variantPayload({ id: `variant-${index}` }),
      }),
    )

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    expect(result.failures).toEqual([])
    expect(posts).toHaveLength(1)
    expect(posts[0]?.body).toHaveLength(200)
  })

  it('coalesces « colour removed » over an earlier colour: the nulls reach the cloud', async () => {
    seedSession()
    const posts = capturePosts()
    const coloured = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload(OPTIONS),
      createdAt: '2026-01-01T09:00:00.000Z',
    })
    const removed = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload({
        optionFamily: null,
        optionFamilyAr: null,
        optionLabel: null,
        optionLabelAr: null,
        optionHex: null,
      }),
      createdAt: '2026-01-01T10:00:00.000Z',
    })

    // The queue is drained with both rows, in any order: only the latest state
    // of the record is sent, and « removed » must not be replaced by the stale
    // colour (the upsert would resurrect it).
    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([removed, coloured])

    expect(result.failures).toEqual([])
    expect(posts).toHaveLength(1)
    expect(posts[0]?.body).toHaveLength(1)
    for (const key of Object.keys(OPTION_COLUMNS)) {
      expect(posts[0]?.body[0]).toHaveProperty(key, null)
    }
  })
})

/**
 * The batching path only covers entities keyed by `id`. The settings row is
 * keyed by `shop_id` and a delete is a URL query: both keep the row-by-row path
 * (SPEC §8 P1), and an unknown entity must fail alone instead of poisoning a
 * batch of valid rows.
 */
describe('outbox edge cases kept outside the batch', () => {
  function settingsPayload(): Record<string, unknown> {
    return {
      shopName: 'Literie & Lits',
      language: 'fr',
      theme: 'light',
      currency: 'DA',
      dayStartHour: 0,
      floatDa: 0,
      onboarded: true,
    }
  }

  it('posts the settings row on its own, keyed by shop_id, around the variant batch', async () => {
    seedSession()
    const posts = capturePosts()
    const settings = outboxItem({ entity: 'settings', entityId: 'app', payload: settingsPayload() })
    const variants = ['variant-1', 'variant-2'].map((entityId) =>
      outboxItem({ entity: 'variant', entityId, payload: variantPayload({ id: entityId }) }),
    )

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([...variants, settings])

    expect(result.failures).toEqual([])
    expect(result.syncedIds).toEqual(
      expect.arrayContaining([settings.id, ...variants.map((v) => v.id)]),
    )
    // Parents first: settings (0) before variants (20), and never in the same POST.
    expect(posts.map((post) => post.url.pathname.split('/').pop())).toEqual([
      'shop_settings',
      'variants',
    ])
    expect(posts[0]?.url.searchParams.get('on_conflict')).toBe('shop_id')
    expect(posts[0]?.body).toHaveLength(1)
    expect(posts[0]?.body[0]).toMatchObject({ shop_id: 'shop-user', shop_name: 'Literie & Lits' })
    expect(posts[0]?.body[0]).not.toHaveProperty('id')
    expect(posts[1]?.body).toHaveLength(2)
  })

  it('acknowledges a settings delete without any request (there is no row to remove)', async () => {
    seedSession()
    const posts = capturePosts()
    const deleted = outboxItem({ entity: 'settings', entityId: 'app', op: 'delete' })

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([deleted])

    expect(result.failures).toEqual([])
    expect(result.syncedIds).toEqual([deleted.id])
    expect(posts).toHaveLength(0)
  })

  it('fails an unknown entity alone, without touching the network or the valid batch', async () => {
    seedSession()
    const posts = capturePosts()
    const valid = outboxItem({
      entity: 'variant',
      entityId: 'variant-1',
      payload: variantPayload(),
    })
    const unknown = outboxItem({ entity: 'mystery', entityId: 'x-1', payload: {} })

    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox([unknown, valid])

    expect(result.syncedIds).toEqual([valid.id])
    expect(result.failures.map((failure) => failure.id)).toEqual([unknown.id])
    expect(result.failures[0]?.error).toContain('Entité inconnue')
    // The valid variant still reached the cloud: one failure never hides it.
    expect(posts).toHaveLength(1)
    expect(posts[0]?.url.pathname).toBe('/rest/v1/variants')
  })
})
