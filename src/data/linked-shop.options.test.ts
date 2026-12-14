import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const adapter = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetchWithTimeout: vi.fn(),
}))

// The real row mappers must be kept: the linked read has to produce the same
// domain objects as the full snapshot read (shared `toSaleLine`).
vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return { ...actual, getSession: adapter.getSession, fetchWithTimeout: adapter.fetchWithTimeout }
})

import type { SaleLine } from '@/domain/types'

import type { LinkedSnapshot } from './linked-shop'
import {
  clearLinkedCache,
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
  client_name: null,
  client_phone: null,
  note: null,
  order_state: null,
  delivery_date: null,
  canceled_at: null,
  cancel_reason: null,
  updated_at: '2026-02-01T10:00:00.000Z',
}

const OPTION_COLUMNS = {
  option_family: 'Beige',
  option_family_ar: 'بيج',
  option_label: 'Beige sable',
  option_label_ar: 'بيج رملي',
  option_hex: '#D8C3A5',
}

function lineRow(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'line-1',
    sale_id: SALE_ID,
    product_id: null,
    variant_id: null,
    name_fr: 'Niva',
    name_ar: 'نيفا',
    emblem: 'lit',
    size_label: '160×190',
    unit_price_da: 87_000,
    discount_da: 0,
    cost_da: null,
    qty: 1,
    category_id: 'lits',
    ...patch,
  }
}

function stubSnapshotRows(line: Record<string, unknown>): void {
  adapter.fetchWithTimeout.mockImplementation(async (input) => {
    const url = String(input)
    if (url.includes('/rest/v1/sales?')) return jsonResponse([SALE_ROW])
    if (url.includes('/rest/v1/sale_lines?')) return jsonResponse([line])
    if (url.includes('/rest/v1/sale_payments?')) return jsonResponse([])
    return jsonResponse([], 200)
  })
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
  clearLinkedCache()
})

describe('Boutique 2 tickets keep their shade (R-BLK-3, §4.4)', () => {
  it('maps the five snapshots of a migrated sale line', async () => {
    stubSnapshotRows(lineRow(OPTION_COLUMNS))
    const snapshot = await fetchLinkedSnapshot(SHOP_ID, {
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(snapshot?.lines[0]).toMatchObject({
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    })
  })

  it('leaves the properties absent for a line read from a 007 base', async () => {
    stubSnapshotRows(lineRow())
    const snapshot = await fetchLinkedSnapshot(SHOP_ID, {
      from: '2026-02-01',
      to: '2026-02-28',
    })
    const line = snapshot?.lines[0]
    expect(line).toBeDefined()
    expect(line && 'optionFamily' in line).toBe(false)
    expect(line && 'optionLabel' in line).toBe(false)
  })

  it('keeps the colour snapshots in the offline cache, version 1 unchanged', async () => {
    const cached: LinkedSnapshot = {
      from: '2026-02-01',
      to: '2026-02-01',
      sales: [],
      lines: [
        {
          ...lineRow(OPTION_COLUMNS),
          id: 'line-1',
          saleId: SALE_ID,
          productId: null,
          variantId: null,
          nameFr: 'Niva',
          nameAr: 'نيفا',
          emblem: 'lit',
          sizeLabel: '160×190',
          unitPriceDa: 87_000,
          discountDa: 0,
          costDa: null,
          qty: 1,
          categoryId: 'lits',
          optionFamily: 'Beige',
          optionFamilyAr: 'بيج',
          optionLabel: 'Beige sable',
          optionLabelAr: 'بيج رملي',
          optionHex: '#D8C3A5',
        },
      ],
      payments: [],
      fetchedAt: 'now',
    }
    writeLinkedCache({ id: SHOP_ID, label: 'Atelier', shopName: null }, cached)

    const read = readLinkedCache()
    expect(read?.snapshot.lines[0]?.optionLabel).toBe('Beige sable')
    // CACHE_VERSION is still 1: a cache written before V4 stays readable, its
    // old tickets simply carry no shade (R-MIN-1).
    const stored = JSON.parse(localStorage.getItem('drahmi.linked.v1') ?? '{}') as {
      version?: number
    }
    expect(stored.version).toBe(1)
  })

  it('reads a cache written before V4: its old tickets carry no shade at all', () => {
    // A cache written by the previous release has no `option*` key on its lines.
    // Reading it back must not crash and must not invent a colour: the ticket
    // keeps its historical payload (SPEC §6 E12).
    const legacyLine: SaleLine = {
      id: 'line-legacy',
      saleId: SALE_ID,
      productId: null,
      variantId: null,
      nameFr: 'Niva',
      nameAr: 'نيفا',
      emblem: 'lit',
      sizeLabel: '160×190',
      unitPriceDa: 87_000,
      discountDa: 0,
      costDa: null,
      qty: 1,
      categoryId: 'lits',
    }
    writeLinkedCache(
      { id: SHOP_ID, label: 'Atelier', shopName: null },
      {
        from: '2026-02-01',
        to: '2026-02-01',
        sales: [],
        lines: [legacyLine],
        payments: [],
        fetchedAt: 'now',
      },
    )

    const read = readLinkedCache()
    expect(read?.snapshot.lines[0]).toMatchObject({
      id: 'line-legacy',
      sizeLabel: '160×190',
      nameFr: 'Niva',
    })
    expect(read?.snapshot.lines[0] && 'optionFamily' in read.snapshot.lines[0]).toBe(false)
    expect(read?.snapshot.lines[0]?.optionLabel).toBeUndefined()
    const stored = JSON.parse(localStorage.getItem('drahmi.linked.v1') ?? '{}') as {
      version?: number
    }
    expect(stored.version).toBe(1)
  })
})
