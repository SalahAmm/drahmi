import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb, SETTINGS_KEY } from '@/data/db'
import type { Settings } from '@/domain/types'

import { parseCataloguePayload, resetCatalogueTtl, syncVendeurCatalogue } from './vendeur-catalogue'

const adapter = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetchWithTimeout: vi.fn(),
}))

vi.mock('@/data/adapter', () => ({
  getSession: adapter.getSession,
  fetchWithTimeout: adapter.fetchWithTimeout,
}))

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

const PAYLOAD = {
  shopName: 'Literie & Lits',
  dayStartHour: 3,
  categories: [{ id: 'matelas', nameFr: 'Matelas', nameAr: 'مراتب', sortOrder: 0 }],
  products: [
    {
      id: 'p1',
      nameFr: 'Ortho',
      nameAr: 'أورتو',
      family: 'matelas',
      emblem: 'matelas',
      pinned: false,
      sortOrder: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      sizeLabel: '160×190',
      sellPriceDa: 38_000,
      availability: 'stock',
      isDefault: true,
      sortOrder: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
}

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    ['products', 'variants', 'outbox', 'settings', 'stockMovements', 'linkedStock'],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

beforeEach(async () => {
  await clearDatabase()
  resetCatalogueTtl()
  adapter.getSession.mockReset()
  adapter.fetchWithTimeout.mockReset()
  adapter.getSession.mockResolvedValue({ access_token: 'token' })
  vi.stubEnv('VITE_SUPABASE_URL', 'https://test.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('parseCataloguePayload', () => {
  it('never carries a purchase price, even if the payload has one', () => {
    const payload = parseCataloguePayload({
      ...PAYLOAD,
      variants: [{ ...PAYLOAD.variants[0], costPriceDa: 12_000, cost_price_da: 12_000 }],
    })
    expect(payload?.variants[0]?.costPriceDa).toBeNull()
    expect(JSON.stringify(payload)).not.toContain('12000')
  })

  it('drops malformed rows and orphans', () => {
    const payload = parseCataloguePayload({
      products: [PAYLOAD.products[0], { id: 'broken' }],
      variants: [
        PAYLOAD.variants[0],
        { id: 'orphan', productId: 'missing', sellPriceDa: 1000 },
        { noId: true },
      ],
    })
    expect(payload?.products.map((product) => product.id)).toEqual(['p1', 'broken'])
    expect(payload?.variants.map((variant) => variant.id)).toEqual(['v1'])
  })

  it('rejects a payload that is not a catalogue', () => {
    expect(parseCataloguePayload(null)).toBeNull()
    expect(parseCataloguePayload({ products: [] })).toBeNull()
  })
})

describe('syncVendeurCatalogue', () => {
  it('mirrors the owner catalogue and never enqueues an outbox row', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse(PAYLOAD))

    await expect(syncVendeurCatalogue({ force: true })).resolves.toBe('updated')

    const db = await getDb()
    const products = await db.getAll('products')
    const variants = await db.getAll('variants')
    const outbox = await db.getAll('outbox')
    const settings = (await db.get('settings', SETTINGS_KEY)) as Settings

    expect(products.map((product) => product.id)).toEqual(['p1'])
    expect(variants).toHaveLength(1)
    expect(variants[0]?.costPriceDa).toBeNull()
    expect(outbox).toHaveLength(0)
    expect(settings.shopName).toBe('Literie & Lits')
    expect(settings.dayStartHour).toBe(3)
    expect(settings.categories?.[0]?.id).toBe('matelas')
  })

  it('never wipes the mirror when the owner has no catalogue yet', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse(PAYLOAD))
    await syncVendeurCatalogue({ force: true })

    adapter.fetchWithTimeout.mockResolvedValue(
      jsonResponse({ shopName: null, dayStartHour: 0, categories: [], products: [], variants: [] }),
    )
    resetCatalogueTtl()
    await expect(syncVendeurCatalogue({ force: true })).resolves.toBe('empty')

    const db = await getDb()
    expect(await db.getAll('products')).toHaveLength(1)
  })

  it('keeps the mirror when the cloud is unreachable', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse(PAYLOAD))
    await syncVendeurCatalogue({ force: true })

    adapter.fetchWithTimeout.mockRejectedValue(new Error('offline'))
    resetCatalogueTtl()
    await expect(syncVendeurCatalogue({ force: true })).resolves.toBe('offline')

    const db = await getDb()
    expect(await db.getAll('products')).toHaveLength(1)
  })

  it('throttles a non-forced refresh', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse(PAYLOAD))
    await syncVendeurCatalogue({ force: true })
    const calls = adapter.fetchWithTimeout.mock.calls.length

    await expect(syncVendeurCatalogue()).resolves.toBe('unchanged')
    expect(adapter.fetchWithTimeout).toHaveBeenCalledTimes(calls)
  })

  it('does nothing without a cloud session', async () => {
    adapter.getSession.mockResolvedValue(null)
    await expect(syncVendeurCatalogue({ force: true })).resolves.toBe('offline')
    expect(adapter.fetchWithTimeout).not.toHaveBeenCalled()
  })
})
