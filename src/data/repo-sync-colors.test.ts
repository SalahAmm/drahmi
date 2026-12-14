import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_CATEGORIES } from '@/domain/categories'
import { optionSnapshotOf, type OptionFields } from '@/domain/options'
import type {
  NewSaleInput,
  OutboxItem,
  Product,
  Sale,
  SaleLine,
  Settings,
  Variant,
} from '@/domain/types'

import { SupabaseAdapter } from './adapter'
import { getDb, SETTINGS_KEY } from './db'
import { createSale, importBackup, loadSnapshot } from './repo'
import { DEFAULT_SETTINGS } from './seed'

/**
 * Non-régression des deux P2 de l'audit sync (`.scratch/quality/sync.md`) :
 * - S-1 — un pull cloud d'avant la migration 008 fusionne les couleurs locales
 *   mais doit les **ré-empiler** : sans cela, elles n'atteignent jamais le cloud
 *   et le vendeur ne les reçoit jamais.
 * - S-2 — une restauration de sauvegarde utilisateur (`requeue: true`) doit
 *   matérialiser cinq `null` sur les enregistrements sans clé de couleur, sinon
 *   l'upsert PostgREST conserve les couleurs du cloud (« le fichier gagne » est
 *   alors faux côté cloud).
 * - Point d'attention 2 — un refus 409 (FK 23503 / unique 23505) doit être isolé
 *   par ligne comme le repli 400, sans casser le chemin de succès par lot.
 *
 * Chaque scénario est prouvé de bout en bout : état IndexedDB, contenu de
 * l'outbox, puis corps réel des POST envoyés par `SupabaseAdapter`.
 */

const SUPABASE_URL = 'https://supabase.test'
const SESSION_KEY = 'drahmi.supabase.session'

const PRODUCT: Product = {
  id: 'product-niva',
  nameFr: 'Niva',
  nameAr: 'نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const BEIGE: OptionFields = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Beige sable',
  optionLabelAr: 'بيج رملي',
  optionHex: '#D8C3A5',
}

/** The five cloud column names of migration 008. */
const OPTION_COLUMNS = [
  'option_family',
  'option_family_ar',
  'option_label',
  'option_label_ar',
  'option_hex',
] as const

function variant(patch: Partial<Variant> & { id: string; sizeLabel: string }): Variant {
  return {
    productId: PRODUCT.id,
    sellPriceDa: 87_000,
    costPriceDa: 60_000,
    availability: 'stock',
    isDefault: false,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...patch,
  }
}

function settings(): Settings {
  return { ...DEFAULT_SETTINGS, categories: [...DEFAULT_CATEGORIES] }
}

function saleInput(line: Partial<NewSaleInput['lines'][number]> = {}): NewSaleInput {
  return {
    lines: [
      {
        productId: PRODUCT.id,
        variantId: 'variant-beige',
        nameFr: PRODUCT.nameFr,
        nameAr: PRODUCT.nameAr,
        emblem: PRODUCT.emblem,
        sizeLabel: '160×190',
        unitPriceDa: 87_000,
        discountDa: 0,
        costDa: 60_000,
        qty: 1,
        categoryId: 'lits',
        stockId: 'stock1',
        ...line,
      },
    ],
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: 87_000,
    paymentKind: 'total',
  }
}

function legacyLine(id: string, saleId: string): SaleLine {
  // A line restored from a backup written before V4: no `option*` key at all.
  return {
    id,
    saleId,
    productId: PRODUCT.id,
    variantId: 'variant-beige',
    nameFr: PRODUCT.nameFr,
    nameAr: PRODUCT.nameAr,
    emblem: PRODUCT.emblem,
    sizeLabel: '160×190',
    unitPriceDa: 87_000,
    discountDa: 0,
    costDa: 60_000,
    qty: 1,
    categoryId: 'lits',
  }
}

function legacySale(id: string): Sale {
  return {
    id,
    createdAt: '2026-01-01T00:00:00.000Z',
    businessDate: '2026-01-01',
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    canceledAt: null,
    cancelReason: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'settings',
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'stockMovements',
      'linkedStock',
      'outbox',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('settings').clear(),
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
    tx.objectStore('outbox').clear(),
  ])
  await tx.done
}

interface Posted {
  table: string
  rows: Record<string, unknown>[]
}

/** Stubs `fetch` and records the exact JSON rows each POST carries. */
function capturePosts(): Posted[] {
  const posts: Posted[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
      posts.push({
        table: new URL(String(input)).pathname.split('/').pop() ?? '',
        rows: Array.isArray(body) ? (body as Record<string, unknown>[]) : [],
      })
      return { ok: true, status: 200, json: async () => [] } as unknown as Response
    }),
  )
  return posts
}

function seedSession(): void {
  localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'shop-1' },
    }),
  )
}

function rowOf(posts: Posted[], table: string): Record<string, unknown> {
  const row = posts.find((post) => post.table === table)?.rows[0]
  if (!row) throw new Error(`Missing POST to ${table}`)
  return row
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('S-1 — a cloud pull that keeps local colours re-queues them', () => {
  beforeEach(async () => {
    await clearDatabase()
    const db = await getDb()
    await db.put('settings', settings(), SETTINGS_KEY)
    await db.put('products', PRODUCT)
    // The device knows a shade the 007 cloud does not.
    await db.put('variants', variant({ id: 'variant-beige', sizeLabel: '160×190', ...BEIGE }))
    // A colourless variant on both sides: it must never be re-queued.
    await db.put('variants', variant({ id: 'variant-plain', sizeLabel: '180×200', sortOrder: 1 }))
  })

  it('preserves the colours and queues exactly the merged variant and line', async () => {
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())
    const local = await loadSnapshot()
    const localSale = local.sales.find((sale) => sale.id === saleId)
    const localLine = local.lines.find((line) => line.saleId === saleId)
    if (!localSale || !localLine) throw new Error('local sale missing')

    // The cloud rows of a base 007: same ids, NO colour key at all (absent).
    const remoteLine: SaleLine = {
      ...legacyLine(localLine.id, saleId),
      variantId: localLine.variantId,
    }
    const remoteOnlyLine = legacyLine('line-remote-only', 'sale-remote-only')

    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        products: [PRODUCT],
        variants: [
          variant({ id: 'variant-beige', sizeLabel: '160×190' }),
          variant({ id: 'variant-plain', sizeLabel: '180×200', sortOrder: 1 }),
          variant({ id: 'variant-remote-only', sizeLabel: '200×200', sortOrder: 2 }),
        ],
        sales: [localSale],
        lines: [remoteLine, remoteOnlyLine],
      }),
      { requeue: false },
    )

    const db = await getDb()
    // 1. The local shades survived the pull (garde anti-écrasement).
    const variantAfter = await db.get('variants', 'variant-beige')
    expect(variantAfter).toMatchObject(BEIGE)
    const lineAfter = await db.get('lines', localLine.id)
    expect(lineAfter).toMatchObject(BEIGE)

    // 2. Only the two merged rows are re-queued — untouched and remote-only
    //    rows are not echoed back to the cloud (S-1, no outbox noise).
    const queued = await db.getAll('outbox')
    expect(queued.map((item) => `${item.entity}:${item.entityId}`).sort()).toEqual(
      [`sale_line:${localLine.id}`, 'variant:variant-beige'].sort(),
    )
    const variantItem = queued.find((item) => item.entity === 'variant')
    const lineItem = queued.find((item) => item.entity === 'sale_line')
    expect(variantItem?.payload).toMatchObject({ id: 'variant-beige', ...BEIGE })
    expect(lineItem?.payload).toMatchObject({ id: localLine.id, ...BEIGE })

    // 3. End-to-end: the queued payload serializes the five `option_*` columns,
    //    so once migration 008 is applied the shades really reach the cloud.
    seedSession()
    const posts = capturePosts()
    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(queued)
    expect(result.failures).toEqual([])
    expect(result.syncedIds).toHaveLength(2)

    const variantWire = rowOf(posts, 'variants')
    const lineWire = rowOf(posts, 'sale_lines')
    expect(variantWire).toMatchObject({
      id: 'variant-beige',
      option_family: 'Beige',
      option_family_ar: 'بيج',
      option_label: 'Beige sable',
      option_label_ar: 'بيج رملي',
      option_hex: '#D8C3A5',
    })
    expect(lineWire).toMatchObject({
      id: localLine.id,
      option_family: 'Beige',
      option_label: 'Beige sable',
    })
  })

  it('does not re-queue a snapshot it fully owns', async () => {
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        products: [PRODUCT],
        variants: [
          variant({ id: 'variant-plain', sizeLabel: '180×200', sortOrder: 1 }),
          variant({ id: 'variant-remote-only', sizeLabel: '200×200', sortOrder: 2 }),
        ],
        sales: [],
        lines: [],
      }),
      { requeue: false },
    )

    const db = await getDb()
    expect(await db.getAll('outbox')).toEqual([])
  })

  it('does not re-queue once the cloud snapshot already carries the colour', async () => {
    // After migration 008 the arrival row has the keys: it is authoritative and
    // nothing needs to be echoed back.
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        products: [PRODUCT],
        variants: [
          variant({ id: 'variant-beige', sizeLabel: '160×190', ...BEIGE }),
          variant({ id: 'variant-plain', sizeLabel: '180×200', sortOrder: 1 }),
        ],
        sales: [],
        lines: [],
      }),
      { requeue: false },
    )

    const db = await getDb()
    expect(await db.getAll('outbox')).toEqual([])
  })
})

describe('S-2 — a user restore without colours clears the cloud columns', () => {
  beforeEach(async () => {
    await clearDatabase()
    const db = await getDb()
    await db.put('settings', settings(), SETTINGS_KEY)
    await db.put('products', PRODUCT)
    // The device currently shows the shade, and so does the cloud: this is the
    // value the restore must be able to remove.
    await db.put('variants', variant({ id: 'variant-beige', sizeLabel: '160×190', ...BEIGE }))
    await db.put('lines', {
      ...legacyLine('line-beige', 'sale-old'),
      ...optionSnapshotOf(BEIGE),
    })
  })

  it('materialises five nulls and pushes an explicit clear, not absent columns', async () => {
    // A backup written before V4 (`requeue` defaults to true = user restore).
    // The file wins: the shades must disappear locally AND in the cloud.
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        settings: settings(),
        products: [PRODUCT],
        variants: [variant({ id: 'variant-beige', sizeLabel: '160×190' })],
        sales: [legacySale('sale-old')],
        lines: [legacyLine('line-beige', 'sale-old')],
      }),
    )

    const db = await getDb()
    // 1. The restored rows carry the five keys at `null`: « colour removed »,
    //    never « never coloured », and the old local shade is not merged back.
    const restoredVariant = await db.get('variants', 'variant-beige')
    const restoredLine = await db.get('lines', 'line-beige')
    for (const record of [restoredVariant, restoredLine]) {
      if (!record) throw new Error('restore missing')
      for (const key of [
        'optionFamily',
        'optionFamilyAr',
        'optionLabel',
        'optionLabelAr',
        'optionHex',
      ] as const) {
        expect(record).toHaveProperty(key)
        expect(record[key]).toBeNull()
      }
    }

    // 2. The re-upload carries the same tri-state, so `serialize` sends the
    //    columns (an absent key would let PostgREST keep the cloud value).
    const queued = await db.getAll('outbox')
    const queuedVariant = queued.find((item) => item.entity === 'variant')
    expect(queuedVariant?.payload).toMatchObject({
      id: 'variant-beige',
      optionFamily: null,
      optionLabel: null,
      optionHex: null,
    })

    // 3. End-to-end: the five columns are PRESENT at null in the POST body.
    seedSession()
    const posts = capturePosts()
    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(queued)
    expect(result.failures).toEqual([])

    const variantWire = rowOf(posts, 'variants')
    const lineWire = rowOf(posts, 'sale_lines')
    for (const column of OPTION_COLUMNS) {
      expect(variantWire).toHaveProperty(column, null)
      expect(lineWire).toHaveProperty(column, null)
    }
  })
})

describe('attention point 2 — a 409 is isolated per row like a 400', () => {
  /** A minimal, realistic outbox row for the `variants` table. */
  function variantItem(id: string, index: number, createdAt: string): OutboxItem {
    return {
      id: `outbox-${id}`,
      entity: 'variant',
      entityId: id,
      op: 'upsert',
      payload: {
        id,
        productId: 'product-niva',
        sizeLabel: '160×190',
        sellPriceDa: 87_000,
        costPriceDa: 60_000,
        availability: 'stock',
        isDefault: false,
        sortOrder: index,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      createdAt,
      attempts: 0,
      lastError: null,
      syncedAt: null,
    }
  }

  it('replays the 409 batch row by row and keeps the valid rows', async () => {
    seedSession()
    const batchSizes: number[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_input, init) => {
        const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
        const rows = Array.isArray(body) ? (body as Record<string, unknown>[]) : []
        batchSizes.push(rows.length)
        // The array POST is refused with 409 (FK or unique violation); the
        // single-row replay succeeds except for the one poison row.
        if (rows.length > 1) return jsonResponse({ message: 'conflict' }, 409)
        const poison = rows[0]?.id === 'poison'
        return jsonResponse(poison ? { message: 'conflict' } : [], poison ? 409 : 200)
      }),
    )

    const items = [
      variantItem('ok-1', 0, '2026-01-01T00:00:01.000Z'),
      variantItem('ok-2', 1, '2026-01-01T00:00:02.000Z'),
      variantItem('poison', 2, '2026-01-01T00:00:03.000Z'),
    ]
    const result = await new SupabaseAdapter(SUPABASE_URL).pushOutbox(items)

    // The batch failed as a whole, then each row was replayed alone: the valid
    // rows are synced and only the poison row is reported, exactly like the 400
    // fallback. The batch success path is untouched (one request for the lot).
    expect(batchSizes).toEqual([3, 1, 1, 1])
    expect(result.syncedIds.sort()).toEqual(['outbox-ok-1', 'outbox-ok-2'])
    expect(result.failures.map((failure) => failure.id)).toEqual(['outbox-poison'])
  })
})
