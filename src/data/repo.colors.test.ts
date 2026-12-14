import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_CATEGORIES } from '@/domain/categories'
import { clearedOptionFields, optionSnapshotOf } from '@/domain/options'
import { cellQtyOf } from '@/domain/stock'
import type {
  NewSaleInput,
  Product,
  Sale,
  SaleLine,
  Settings,
  StockMovement,
  Variant,
} from '@/domain/types'

import { SupabaseAdapter, toSaleLine, toVariant } from './adapter'
import { getDb, SETTINGS_KEY } from './db'
import {
  createSale,
  exportBackup,
  importBackup,
  loadSnapshot,
  saveProduct,
  updateLine,
} from './repo'
import { DEFAULT_SETTINGS } from './seed'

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

const BEIGE = {
  optionFamily: 'Beige',
  optionFamilyAr: 'بيج',
  optionLabel: 'Beige sable',
  optionLabelAr: 'بيج رملي',
  optionHex: '#D8C3A5',
}
const BLEU = {
  optionFamily: 'Bleu',
  optionFamilyAr: 'أزرق',
  optionLabel: 'Bleu nuit',
  optionLabelAr: 'أزرق ليلي',
  optionHex: '#1F3A5F',
}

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

function movement(
  patch: Partial<StockMovement> & { id: string; variantId: string },
): StockMovement {
  return {
    stockId: 'stock1',
    deltaQty: 1,
    kind: 'inventaire',
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    businessDate: '2026-01-01',
    ...patch,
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

async function seedCatalogue(variants: Variant[]): Promise<void> {
  const db = await getDb()
  await db.put('settings', settings(), SETTINGS_KEY)
  await db.put('products', PRODUCT)
  for (const item of variants) await db.put('variants', item)
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

function deletedVariantIds(outbox: { entity: string; entityId: string; op: string }[]): string[] {
  return outbox
    .filter((item) => item.entity === 'variant' && item.op === 'delete')
    .map((item) => item.entityId)
}

describe('sale line colour snapshots', () => {
  beforeEach(async () => {
    await clearDatabase()
    // The variant carries a colour in the catalogue: the line must snapshot it.
    await seedCatalogue([
      variant({ id: 'variant-beige', sizeLabel: '160×190', isDefault: true, ...BEIGE }),
    ])
  })

  it('copies the five snapshots onto the ticket', async () => {
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    expect(line?.optionFamily).toBe('Beige')
    expect(line?.optionFamilyAr).toBe('بيج')
    expect(line?.optionLabel).toBe('Beige sable')
    expect(line?.optionLabelAr).toBe('بيج رملي')
    expect(line?.optionHex).toBe('#D8C3A5')
  })

  it('keeps the ticket shade after a catalogue edit', async () => {
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())
    // The operator renames the shade later: the sold ticket never moves.
    const db = await getDb()
    await db.put('variants', variant({ id: 'variant-beige', sizeLabel: '160×190', ...BLEU }))
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    expect(line?.optionLabel).toBe('Beige sable')
  })

  it('leaves a colourless line with no option key at all (historical payload)', async () => {
    const saleId = await createSale(
      saleInput({ variantId: null, productId: null, categoryId: 'autre', stockId: null }),
      settings(),
    )
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    expect(line).toBeDefined()
    expect('optionFamily' in (line as SaleLine)).toBe(false)
    expect('optionLabel' in (line as SaleLine)).toBe(false)
  })
})

describe('saveProduct stock-history guard (R-BLK-2)', () => {
  beforeEach(async () => {
    await clearDatabase()
  })

  it('adopts the existing variant for the first shade and keeps its stock cell', async () => {
    const base = variant({ id: 'variant-base', sizeLabel: '160×190', isDefault: true })
    await seedCatalogue([base])
    const db = await getDb()
    const counted = movement({ id: 'count-1', variantId: base.id, deltaQty: 5, kind: 'inventaire' })
    await db.put('stockMovements', counted)

    const adopted: Variant = { ...base, ...optionSnapshotOf(BEIGE) }
    await saveProduct(PRODUCT, [adopted])

    const snapshot = await loadSnapshot()
    const stored = snapshot.variants.find((item) => item.id === base.id)
    expect(stored?.optionLabel).toBe('Beige sable')
    // The stock cell is still readable on the shade: same variant id, same rows.
    const movements = await db.getAll('stockMovements')
    expect(cellQtyOf(movements, base.id, 'stock1')).toMatchObject({ qty: 5, counted: true })
    expect(deletedVariantIds(await db.getAll('outbox'))).toEqual([])
  })

  it('keeps a shade that has stock history and queues no delete', async () => {
    const keep = variant({ id: 'variant-historic', sizeLabel: '160×190', ...BEIGE })
    const other = variant({ id: 'variant-free', sizeLabel: '160×190', sortOrder: 1 })
    await seedCatalogue([keep, other])
    const db = await getDb()
    await db.put('stockMovements', movement({ id: 'count-1', variantId: keep.id, deltaQty: 2 }))

    // The operator removes both shades from the model (payload has none).
    await saveProduct(PRODUCT, [])

    const snapshot = await loadSnapshot()
    expect(snapshot.variants.map((item) => item.id)).toEqual([keep.id])
    // The kept shade is untouched (its labels included) and never re-pushed: it
    // simply was not part of the payload.
    expect(snapshot.variants[0]?.optionLabel).toBe('Beige sable')
    expect(deletedVariantIds(await db.getAll('outbox'))).toEqual([other.id])
    expect(
      (await db.getAll('outbox')).filter(
        (item) => item.entity === 'variant' && item.entityId === keep.id,
      ),
    ).toEqual([])
  })

  it('keeps a shade that only moved in the linked-shop mirror', async () => {
    const mirrored = variant({ id: 'variant-mirror', sizeLabel: '160×190' })
    const free = variant({ id: 'variant-free', sizeLabel: '180×200', sortOrder: 1 })
    await seedCatalogue([mirrored, free])
    const db = await getDb()
    await db.put(
      'linkedStock',
      movement({ id: 'linked-count', variantId: mirrored.id, stockId: 'stock2', deltaQty: 3 }),
    )

    await saveProduct(PRODUCT, [])

    const snapshot = await loadSnapshot()
    expect(snapshot.variants.map((item) => item.id)).toEqual([mirrored.id])
    expect(deletedVariantIds(await db.getAll('outbox'))).toEqual([free.id])
  })

  it('deletes a shade that never moved and queues the cloud delete', async () => {
    const base = variant({ id: 'variant-base', sizeLabel: '160×190' })
    await seedCatalogue([base])

    await saveProduct(PRODUCT, [])

    const db = await getDb()
    expect(await db.get('variants', base.id)).toBeUndefined()
    expect(deletedVariantIds(await db.getAll('outbox'))).toEqual([base.id])
  })

  it('refuses two variants with the same F2 key and writes nothing', async () => {
    const base = variant({ id: 'variant-base', sizeLabel: '160×190' })
    await seedCatalogue([base])
    const first = variant({ id: 'variant-1', sizeLabel: '160×190', ...BEIGE })
    const second = variant({ id: 'variant-2', sizeLabel: '160 x 190', ...BEIGE })

    await expect(saveProduct(PRODUCT, [first, second])).rejects.toThrow(/Nuance en double/)

    const db = await getDb()
    expect((await db.getAll('variants')).map((item) => item.id)).toEqual([base.id])
    expect((await db.getAll('outbox')).filter((item) => item.entity === 'variant')).toEqual([])
  })
})

describe('line exchange carries the shade (R-BLK-4)', () => {
  beforeEach(async () => {
    await clearDatabase()
    await seedCatalogue([
      variant({ id: 'variant-beige', sizeLabel: '160×190', isDefault: true, ...BEIGE }),
      variant({ id: 'variant-bleu', sizeLabel: '160×190', ...BLEU }),
      variant({
        id: 'variant-nude',
        sizeLabel: '160×190',
        availability: 'commande',
        sortOrder: 1,
      }),
    ])
  })

  it('moves the stock impact and the five snapshots together', async () => {
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Line missing')

    await updateLine(
      line.id,
      {
        variantId: 'variant-bleu',
        ...optionSnapshotOf(BLEU),
      },
      { stockId: 'stock1' },
    )

    const db = await getDb()
    const updated = await db.get('lines', line.id)
    expect(updated?.variantId).toBe('variant-bleu')
    expect(updated?.optionFamily).toBe('Bleu')
    expect(updated?.optionLabel).toBe('Bleu nuit')
    const impact = await db.get('stockMovements', line.id)
    expect(impact).toMatchObject({ variantId: 'variant-bleu', kind: 'vente', deltaQty: -1 })
  })

  it('clears the snapshots when exchanging toward a colourless size', async () => {
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())
    const snapshot = await loadSnapshot()
    const line = snapshot.lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Line missing')

    await updateLine(
      line.id,
      { variantId: 'variant-nude', ...clearedOptionFields() },
      { stockId: 'stock1' },
    )

    const db = await getDb()
    const updated = await db.get('lines', line.id)
    // Keys present at null: « colour removed », not « never coloured ».
    expect(updated && 'optionFamily' in updated).toBe(true)
    expect(updated?.optionFamily).toBeNull()
    expect(updated?.optionLabel).toBeNull()
    // The nature follows the new variant: a bed size becomes a pending order.
    const impact = await db.get('stockMovements', line.id)
    expect(impact).toMatchObject({ variantId: 'variant-nude', kind: 'commande', deltaQty: 1 })
  })
})

describe('backup and cloud import keep the tri-state (R-BLK-1)', () => {
  beforeEach(async () => {
    await clearDatabase()
    await seedCatalogue([variant({ id: 'variant-beige', sizeLabel: '160×190', ...BEIGE })])
  })

  it('round-trips the colours through a version-2 backup', async () => {
    const backup = await exportBackup()
    expect(JSON.parse(backup)).toMatchObject({ app: 'drahmi', version: 2 })
    expect(backup).toContain('"optionFamily": "Beige"')
    expect(backup).toContain('"optionLabel": "Beige sable"')

    const db = await getDb()
    // A later local edit removes the colour, then the operator restores.
    await db.put('variants', variant({ id: 'variant-beige', sizeLabel: '160×190' }))
    await importBackup(backup)

    const restored = await db.get('variants', 'variant-beige')
    expect(restored?.optionLabel).toBe('Beige sable')
  })

  it('round-trips a coloured ticket through a version-2 backup', async () => {
    // The shade snapshot lives on the sale line too: a backup that forgot it
    // would restore a ticket without its colour after any catalogue edit.
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())
    const backup = await exportBackup()
    expect(JSON.parse(backup)).toMatchObject({ app: 'drahmi', version: 2 })

    const db = await getDb()
    await importBackup(backup)

    const restored = (await db.getAll('lines')).find((line) => line.saleId === saleId)
    expect(restored).toMatchObject({
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    })
  })

  it('imports a pre-V4 backup that has no colour key anywhere', async () => {
    // A file written by the previous release (V3) carries no `option*` key at
    // all: importing it must succeed, restore the historical payload, and never
    // invent a colour (SPEC §6 E13).
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        settings: settings(),
        products: [PRODUCT],
        variants: [variant({ id: 'variant-legacy', sizeLabel: '160×190' })],
        sales: [],
        lines: [],
      }),
    )

    const db = await getDb()
    const restored = await db.get('variants', 'variant-legacy')
    expect(restored).toBeDefined()
    // S-2: a user restore is authoritative. An old file without any colour
    // key must still clear the cloud columns explicitly, so the five keys are
    // materialised at null (tri-state: absent = never coloured, null = removed).
    expect(restored && 'optionFamily' in restored).toBe(true)
    expect(restored?.optionFamily).toBeNull()
    expect(restored?.optionLabel).toBeNull()
  })

  it('preserves local colours when a cloud snapshot predates migration 008', async () => {
    const db = await getDb()
    const saleId = 'sale-remote'
    const remoteSale: Sale = {
      id: saleId,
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
    const remoteLine: SaleLine = {
      id: 'line-remote',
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
    // The local ticket already carries its shade.
    await db.put('sales', remoteSale)
    await db.put('lines', { ...remoteLine, ...optionSnapshotOf(BEIGE) })
    // The cloud row of a 007 base: NO colour key at all (not null — absent).
    const remoteVariant = variant({ id: 'variant-beige', sizeLabel: '160×190' })

    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        products: [PRODUCT],
        variants: [remoteVariant],
        sales: [remoteSale],
        lines: [remoteLine],
      }),
      { requeue: false },
    )

    const variantAfter = await db.get('variants', 'variant-beige')
    expect(variantAfter?.optionLabel).toBe('Beige sable')
    const lineAfter = await db.get('lines', 'line-remote')
    expect(lineAfter?.optionLabel).toBe('Beige sable')
    // S-1: the merged shades are re-queued so they reach the cloud once
    // migration 008 lands (the pull itself must not echo untouched rows).
    const queued = await db.getAll('outbox')
    expect(queued.filter((item) => item.entity === 'variant').map((item) => item.entityId)).toEqual(
      ['variant-beige'],
    )
    expect(
      queued.filter((item) => item.entity === 'sale_line').map((item) => item.entityId),
    ).toEqual(['line-remote'])
  })

  it('lets an authoritative cloud row clear a colour (keys present at null)', async () => {
    const db = await getDb()
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        products: [PRODUCT],
        variants: [
          { ...variant({ id: 'variant-beige', sizeLabel: '160×190' }), ...clearedOptionFields() },
        ],
        sales: [],
        lines: [],
      }),
      { requeue: false },
    )

    const after = await db.get('variants', 'variant-beige')
    expect(after && 'optionLabel' in after).toBe(true)
    expect(after?.optionLabel).toBeNull()
  })

  it('does not merge on a user restore (requeue: true): the file wins', async () => {
    const db = await getDb()
    await importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        products: [PRODUCT],
        variants: [variant({ id: 'variant-beige', sizeLabel: '160×190' })],
        sales: [],
        lines: [],
      }),
    )

    const after = await db.get('variants', 'variant-beige')
    // The file wins, and it clears the cloud explicitly: keys present at null.
    expect(after && 'optionFamily' in after).toBe(true)
    expect(after?.optionFamily).toBeNull()
    expect(after?.optionLabel).toBeNull()
  })
})

describe('end-to-end wire round trip (R-BLK-3)', () => {
  beforeEach(async () => {
    await clearDatabase()
  })

  it('never loses a colour field between the repository and the cloud readers', async () => {
    localStorage.setItem(
      'drahmi.supabase.session',
      JSON.stringify({
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: 'shop-1' },
      }),
    )
    const posts: { table: string; body: Record<string, unknown>[] }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : []
        posts.push({
          table: new URL(String(input)).pathname.split('/').pop() ?? '',
          body: Array.isArray(body) ? (body as Record<string, unknown>[]) : [],
        })
        return { ok: true, status: 200, json: async () => [] } as unknown as Response
      }),
    )

    // 1. A real catalogue write: the variant adopts the colour.
    await saveProduct(PRODUCT, [variant({ id: 'variant-beige', sizeLabel: '160×190', ...BEIGE })])
    // 2. A real sale: the line snapshots the colour.
    const saleId = await createSale(saleInput({ ...optionSnapshotOf(BEIGE) }), settings())

    // 3. The outbox rows (what the repository really queued) go through the
    //    Supabase serializer: an optional field forgotten in one of the hand
    //    written mappers must fail this test.
    const db = await getDb()
    const queued = (await db.getAll('outbox')).filter(
      (item) => item.entity === 'variant' || item.entity === 'sale_line',
    )
    const adapter = new SupabaseAdapter('https://supabase.test')
    const result = await adapter.pushOutbox(queued)
    expect(result.failures).toEqual([])

    const variantWire = posts
      .find((post) => post.table === 'variants')
      ?.body.find((row) => row.id === 'variant-beige')
    const lineWire = posts.find((post) => post.table === 'sale_lines')?.body[0]
    if (!variantWire || !lineWire) throw new Error('Wire rows missing')

    // 4. The cloud readers rebuild the exact same domain objects.
    expect(toVariant(variantWire)).toMatchObject({
      id: 'variant-beige',
      ...BEIGE,
      costPriceDa: 60_000,
    })
    expect(toSaleLine(lineWire)).toMatchObject({ saleId, ...BEIGE })
  })
})
