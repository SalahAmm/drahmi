import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const adapter = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetchWithTimeout: vi.fn(),
}))

// The real row mapper is kept: the mirror must produce exactly the domain
// objects the rest of the application reads.
vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return { ...actual, getSession: adapter.getSession, fetchWithTimeout: adapter.fetchWithTimeout }
})

import type { RemoteRow } from './adapter'
import { getDb } from './db'
import {
  applyLinkedStock,
  fetchLinkedStock,
  loadLinkedStock,
  mergeReceivedAt,
  resetLinkedStockTtl,
  syncLinkedStock,
} from './stock-link'

/**
 * The linked shop's ledger is the owner's window into the other boutique. It is
 * a read-only mirror with one fatal failure mode: writing a mirrored row back
 * as if it were the owner's own stock would duplicate the employee's sales in
 * the shared ledger. These tests pin the network scope, the validation, the
 * mirror-only write and the refresh throttle.
 */

const SHOP_A = '0b8e1f2a-1111-4111-8111-111111111111'
const SHOP_B = '1c9f2e3b-2222-4222-8222-222222222222'
const VARIANT = '44444444-4444-4444-8444-444444444444'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

/** A `stock_movements` row exactly as PostgREST returns it. */
function row(patch: Partial<RemoteRow> = {}): RemoteRow {
  return {
    id: 'row-1',
    shop_id: SHOP_A,
    stock_id: 'stock1',
    variant_id: VARIANT,
    delta_qty: -2,
    kind: 'vente',
    active: true,
    sale_id: 'sale-1',
    sale_line_id: 'line-1',
    to_stock_id: null,
    note: null,
    business_date: '2026-01-02',
    created_at: '2026-01-02T10:00:00.000Z',
    ...patch,
  }
}

function pageRows(count: number, start = 0): RemoteRow[] {
  return Array.from({ length: count }, (_, index) => row({ id: `row-${start + index}` }))
}

/** Serves the paginated ledger from one in-memory array. */
function servePages(rows: RemoteRow[]) {
  adapter.fetchWithTimeout.mockImplementation(async (input) => {
    const url = new URL(String(input))
    const offset = Number(url.searchParams.get('offset') ?? '0')
    const limit = Number(url.searchParams.get('limit') ?? '0')
    return jsonResponse(rows.slice(offset, offset + limit))
  })
}

async function clearLocalStock(): Promise<void> {
  const db = await getDb()
  await db.clear('linkedStock')
  await db.clear('stockMovements')
  await db.clear('outbox')
}

beforeEach(async () => {
  localStorage.clear()
  resetLinkedStockTtl()
  adapter.getSession.mockReset()
  adapter.fetchWithTimeout.mockReset()
  adapter.getSession.mockResolvedValue({ access_token: 'owner-token' })
  vi.stubEnv('VITE_SUPABASE_URL', 'https://test.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key')
  await clearLocalStock()
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetLinkedStockTtl()
})

describe('fetchLinkedStock', () => {
  it('reads the whole ledger, paginated and scoped to the linked shop', async () => {
    servePages(pageRows(1001))

    const movements = await fetchLinkedStock(SHOP_A)

    expect(movements).toHaveLength(1001)
    expect(movements?.[0]?.id).toBe('row-0')
    expect(movements?.[1000]?.id).toBe('row-1000')

    const calls = adapter.fetchWithTimeout.mock.calls as [string, RequestInit][]
    expect(calls).toHaveLength(2)
    for (const [input, init] of calls) {
      const url = new URL(input)
      expect(url.pathname).toBe('/rest/v1/stock_movements')
      // Never the linked shop's URL filter by missing scope: the additive RLS
      // policy would otherwise let another shop's rows through.
      expect(url.searchParams.get('shop_id')).toBe(`eq.${SHOP_A}`)
      expect(url.searchParams.get('select')).toBe('*')
      expect(url.searchParams.get('order')).toBe('id.asc')
      expect(url.searchParams.get('limit')).toBe('1000')
      const headers = init.headers as Record<string, string>
      expect(headers.authorization).toBe('Bearer owner-token')
      expect(headers.apikey).toBe('anon-key')
      expect(headers.accept).toBe('application/json')
    }
    expect(calls.map(([input]) => new URL(input).searchParams.get('offset'))).toEqual(['0', '1000'])
  })

  it('maps a row to the domain movement, including a deactivated impact', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(
      jsonResponse([
        row({
          active: false,
          delta_qty: -3,
          note: 'Retour',
          created_at: '2026-01-03T09:00:00.000Z',
          deactivated_by: 'cancel',
        }),
        row({
          id: 'row-2',
          stock_id: 'stock1',
          delta_qty: -4,
          kind: 'transfert',
          to_stock_id: 'stock2',
        }),
        // A newer client wrote a reason this version does not know: null.
        row({ id: 'row-3', kind: 'reception', delta_qty: 2, deactivated_by: 'stale' }),
        // The V3 bed order, delivered by the employee from his own app.
        row({
          id: 'row-4',
          kind: 'commande',
          delta_qty: 1,
          active: false,
          deactivated_by: 'delivered',
        }),
      ]),
    )

    const movements = await fetchLinkedStock(SHOP_A)

    expect(movements?.[0]).toEqual({
      id: 'row-1',
      stockId: 'stock1',
      variantId: VARIANT,
      deltaQty: -3,
      kind: 'vente',
      active: false,
      deactivatedBy: 'cancel',
      saleId: 'sale-1',
      saleLineId: 'line-1',
      toStockId: null,
      note: 'Retour',
      createdAt: '2026-01-03T09:00:00.000Z',
      businessDate: '2026-01-02',
    })
    expect(movements?.[1]).toMatchObject({
      kind: 'transfert',
      stockId: 'stock1',
      toStockId: 'stock2',
      deltaQty: -4,
      deactivatedBy: null,
    })
    expect(movements?.[2]).toMatchObject({ kind: 'reception', deactivatedBy: null })
    // A mirrored pending order keeps both its nature and its close reason: the
    // owner must see a delivered bed, never a cancelled sale.
    expect(movements?.[3]).toMatchObject({
      id: 'row-4',
      kind: 'commande',
      deltaQty: 1,
      active: false,
      deactivatedBy: 'delivered',
    })
  })

  it('drops a row it cannot trust instead of counting a guessed quantity', async () => {
    const good = row({ id: 'good' })
    adapter.fetchWithTimeout.mockResolvedValue(
      jsonResponse([
        good,
        row({ id: 'no-stock', stock_id: 'stock3' }),
        row({ id: 'no-kind', kind: 'vol' }),
        row({ id: 'text-delta', delta_qty: '3' }),
        row({ id: undefined }),
        row({ id: 'bad-active', active: 'yes' }),
        row({ id: 'no-variant', variant_id: null }),
        // A transfer must name its destination; other kinds must not.
        row({ id: 'transfer-no-dest', kind: 'transfert', to_stock_id: null }),
        row({ id: 'sale-with-dest', kind: 'vente', to_stock_id: 'stock2' }),
        row({ id: 'no-date', created_at: null }),
      ]),
    )

    const movements = await fetchLinkedStock(SHOP_A)

    expect(movements?.map((movement) => movement.id)).toEqual(['good'])
  })

  it('reads an empty ledger as "nothing there yet", not as a failure', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse([]))
    await expect(fetchLinkedStock(SHOP_A)).resolves.toEqual([])
  })

  it('returns null on a missing endpoint (migration 007 not applied yet)', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse({ message: 'not found' }, 404))
    await expect(fetchLinkedStock(SHOP_A)).resolves.toBeNull()
  })

  it('returns null when the cloud fails, so the previous mirror survives', async () => {
    adapter.fetchWithTimeout.mockResolvedValueOnce(jsonResponse({ message: 'boom' }, 500))
    await expect(fetchLinkedStock(SHOP_A)).resolves.toBeNull()

    adapter.fetchWithTimeout.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(fetchLinkedStock(SHOP_A)).resolves.toBeNull()

    adapter.fetchWithTimeout.mockResolvedValueOnce(jsonResponse({ not: 'an array' }))
    await expect(fetchLinkedStock(SHOP_A)).resolves.toBeNull()
  })

  it('needs the owner session and never calls the network without it', async () => {
    adapter.getSession.mockResolvedValue(null)

    await expect(fetchLinkedStock(SHOP_A)).resolves.toBeNull()
    expect(adapter.fetchWithTimeout).not.toHaveBeenCalled()
  })

  it('refuses a linked id that is not a uuid without interpolating it', async () => {
    await expect(fetchLinkedStock('shop-b",x')).resolves.toBeNull()
    expect(adapter.fetchWithTimeout).not.toHaveBeenCalled()
  })
})

describe('mergeReceivedAt (ADR 0017)', () => {
  const base = {
    stockId: 'stock1' as const,
    variantId: VARIANT,
    deltaQty: -1,
    kind: 'vente' as const,
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    businessDate: '2026-01-02',
  }

  it('stamps first-seen rows once and preserves the stamp on later syncs', () => {
    const first = mergeReceivedAt(
      [{ ...base, id: 'm-1', createdAt: '2026-01-02T09:00:00.000Z' }],
      new Map(),
      '2026-01-02T11:00:00.000Z',
    )
    expect(first[0]?.receivedAt).toBe('2026-01-02T11:00:00.000Z')

    // Same id flipped inactive later: the FIRST receipt time is kept, so a
    // movement received after a count stays provably late.
    const second = mergeReceivedAt(
      [{ ...base, id: 'm-1', active: false, createdAt: '2026-01-02T09:00:00.000Z' }],
      new Map(first.map((m) => [m.id, m.receivedAt ?? m.createdAt])),
      '2026-01-02T12:00:00.000Z',
    )
    expect(second[0]?.receivedAt).toBe('2026-01-02T11:00:00.000Z')
    expect(second[0]?.active).toBe(false)
  })
})

describe('applyLinkedStock', () => {
  it('replaces the mirror in its own store and leaves the outbox untouched', async () => {
    const db = await getDb()
    await db.put('linkedStock', {
      id: 'old-row',
      stockId: 'stock1',
      variantId: VARIANT,
      deltaQty: -1,
      kind: 'vente',
      active: true,
      saleId: null,
      saleLineId: null,
      toStockId: null,
      note: null,
      createdAt: '2026-01-01T10:00:00.000Z',
      businessDate: '2026-01-01',
    })

    const movements = [
      {
        id: 'new-1',
        stockId: 'stock2' as const,
        variantId: VARIANT,
        deltaQty: -1,
        kind: 'vente' as const,
        active: true,
        saleId: null,
        saleLineId: null,
        toStockId: null,
        note: null,
        createdAt: '2026-01-03T10:00:00.000Z',
        businessDate: '2026-01-03',
      },
    ]

    await applyLinkedStock(movements)

    // Rows are stored verbatim plus their first-receipt stamp (ADR 0017).
    const loaded = await loadLinkedStock()
    expect(loaded).toHaveLength(1)
    expect(loaded[0]).toMatchObject(movements[0] as object)
    expect(typeof loaded[0]?.receivedAt).toBe('string')
    // The mirror is a read-only cache: applying it can never queue a cloud row
    // and can never write into the device's own ledger.
    expect(await db.getAll('outbox')).toHaveLength(0)
    expect(await db.getAll('stockMovements')).toHaveLength(0)
  })
})

describe('syncLinkedStock', () => {
  it('writes the mirror once per TTL window and keeps the throttle visible', async () => {
    servePages([row()])

    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('updated')
    expect(await loadLinkedStock()).toHaveLength(1)

    // Same window: no network round-trip at all.
    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('unchanged')
    expect(adapter.fetchWithTimeout).toHaveBeenCalledTimes(1)

    // Forced: the read happens again, but identical content is not rewritten.
    await expect(syncLinkedStock(SHOP_A, { force: true })).resolves.toBe('unchanged')
    expect(adapter.fetchWithTimeout).toHaveBeenCalledTimes(2)
  })

  it('detects a refund that flips `active` on an existing id', async () => {
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse([row({ active: true })]))
    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('updated')

    // Same id, same quantity, one boolean flipped: a signature that only hashed
    // ids would miss the commonest change there is.
    adapter.fetchWithTimeout.mockResolvedValue(jsonResponse([row({ active: false })]))
    await expect(syncLinkedStock(SHOP_A, { force: true })).resolves.toBe('updated')

    expect((await loadLinkedStock())[0]?.active).toBe(false)
  })

  it('keeps the last mirror when the cloud cannot answer, and never throws', async () => {
    adapter.fetchWithTimeout.mockResolvedValueOnce(jsonResponse([row()]))
    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('updated')

    adapter.fetchWithTimeout.mockResolvedValueOnce(jsonResponse({ message: 'down' }, 503))
    await expect(syncLinkedStock(SHOP_A, { force: true })).resolves.toBe('offline')

    adapter.fetchWithTimeout.mockRejectedValueOnce(new TypeError('offline'))
    await expect(syncLinkedStock(SHOP_A, { force: true })).resolves.toBe('offline')

    // The screen keeps showing the last known quantities instead of a lie.
    expect((await loadLinkedStock()).map((movement) => movement.id)).toEqual(['row-1'])
  })

  it('refreshes immediately when the linked shop changed', async () => {
    adapter.fetchWithTimeout.mockImplementation(async (input) => {
      const shopId = new URL(String(input)).searchParams.get('shop_id')
      return jsonResponse([row({ id: `row-${shopId === `eq.${SHOP_A}` ? 'a' : 'b'}` })])
    })

    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('updated')
    expect((await loadLinkedStock()).map((movement) => movement.id)).toEqual(['row-a'])

    // A different shop invalidates the previous shop's signature and mirror: the
    // TTL must not hide the second boutique's ledger.
    await expect(syncLinkedStock(SHOP_B)).resolves.toBe('updated')
    expect((await loadLinkedStock()).map((movement) => movement.id)).toEqual(['row-b'])
  })

  it('forgets the throttle and the signature through its test hook', async () => {
    servePages([row()])
    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('updated')
    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('unchanged')

    resetLinkedStockTtl()

    await expect(syncLinkedStock(SHOP_A)).resolves.toBe('updated')
    expect(adapter.fetchWithTimeout).toHaveBeenCalledTimes(2)
  })
})
