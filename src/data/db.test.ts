import 'fake-indexeddb/auto'

import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The database version bump is the one change that can brick an iPhone that is
 * already running the app: `upgrade` also runs on an existing version-1
 * database, where every legacy store already exists. These tests open a real
 * version-1 database with rows in it, then load the current `getDb()` and prove
 * that nothing is lost and the new stock stores appear.
 */

const DB_NAME = 'drahmi'

/** The exact stores a version-1 database had, recreated by hand. */
function openVersion1(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('settings')
      db.createObjectStore('products', { keyPath: 'id' })
      const variants = db.createObjectStore('variants', { keyPath: 'id' })
      variants.createIndex('by-product', 'productId')
      const sales = db.createObjectStore('sales', { keyPath: 'id' })
      sales.createIndex('by-date', 'businessDate')
      const lines = db.createObjectStore('lines', { keyPath: 'id' })
      lines.createIndex('by-sale', 'saleId')
      const payments = db.createObjectStore('payments', { keyPath: 'id' })
      payments.createIndex('by-sale', 'saleId')
      payments.createIndex('by-date', 'businessDate')
      const movements = db.createObjectStore('movements', { keyPath: 'id' })
      movements.createIndex('by-date', 'businessDate')
      const closings = db.createObjectStore('closings', { keyPath: 'id' })
      closings.createIndex('by-date', 'businessDate')
      const outbox = db.createObjectStore('outbox', { keyPath: 'id' })
      outbox.createIndex('by-synced', 'syncedAt')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function writeRows(db: IDBDatabase, rows: { product: unknown; sale: unknown }): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['products', 'sales', 'settings'], 'readwrite')
    tx.objectStore('products').put(rows.product)
    tx.objectStore('sales').put(rows.sale)
    tx.objectStore('settings').put({ shopName: 'Literie & Lits' }, 'app')
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** A version-1 device with unsent work: an upgrade must never drop the queue. */
function writeOutbox(db: IDBDatabase, item: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['outbox'], 'readwrite')
    tx.objectStore('outbox').put(item)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

function getAll(db: IDBDatabase, store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(store, 'readonly').objectStore(store).getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const product = {
  id: '11111111-1111-4111-8111-111111111111',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة',
  family: 'matelas',
  emblem: 'matelas',
  pinned: false,
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const sale = {
  id: '22222222-2222-4222-8222-222222222222',
  createdAt: '2026-01-02T10:00:00.000Z',
  businessDate: '2026-01-02',
  clientName: null,
  clientPhone: null,
  note: null,
  orderState: null,
  deliveryDate: null,
  canceledAt: null,
  cancelReason: null,
  updatedAt: '2026-01-02T10:00:00.000Z',
}

afterEach(async () => {
  // The memoized connection keeps fake-indexeddb alive between tests: close it,
  // forget the module state, then drop the whole database so each test starts
  // from the version it declares.
  try {
    const { getDb } = await import('./db')
    ;(await getDb()).close()
  } catch {
    // no connection was opened by this test
  }
  vi.resetModules()
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
})

describe('IndexedDB upgrade', () => {
  it('keeps every version-1 row and adds the stock stores', async () => {
    const v1 = await openVersion1()
    await writeRows(v1, { product, sale })
    v1.close()

    vi.resetModules()
    const { getDb, DB_VERSION } = await import('./db')
    const db = await getDb()

    expect(DB_VERSION).toBe(2)
    expect(db.version).toBe(2)
    const storeNames = Array.from(db.objectStoreNames)
    for (const store of [
      'settings',
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'outbox',
      'stockMovements',
      'linkedStock',
    ]) {
      expect(storeNames, `${store} must exist`).toContain(store)
    }

    const products = (await db.getAll('products')) as unknown[]
    const sales = (await db.getAll('sales')) as unknown[]
    const settings = await db.get('settings', 'app')
    expect(products).toEqual([product])
    expect(sales).toEqual([sale])
    expect(settings).toEqual({ shopName: 'Literie & Lits' })

    // The new ledger is writable and indexed from day one.
    await db.put('stockMovements', {
      id: '33333333-3333-4333-8333-333333333333',
      stockId: 'stock1',
      variantId: '44444444-4444-4444-8444-444444444444',
      deltaQty: 5,
      kind: 'inventaire',
      active: true,
      saleId: null,
      saleLineId: null,
      toStockId: null,
      note: null,
      createdAt: '2026-01-03T00:00:00.000Z',
      businessDate: '2026-01-03',
    })
    expect(
      await db.getAllFromIndex(
        'stockMovements',
        'by-variant',
        '44444444-4444-4444-8444-444444444444',
      ),
    ).toHaveLength(1)

    // A linked-shop mirror row is stored apart and is never read by the ledger
    // queries the owner's own ledger uses.
    await db.put('linkedStock', {
      id: '55555555-5555-4555-8555-555555555555',
      stockId: 'stock2',
      variantId: '44444444-4444-4444-8444-444444444444',
      deltaQty: -1,
      kind: 'vente',
      active: true,
      saleId: null,
      saleLineId: null,
      toStockId: null,
      note: null,
      createdAt: '2026-01-04T00:00:00.000Z',
      businessDate: '2026-01-04',
    })
    expect(await db.getAll('stockMovements')).toHaveLength(1)
    expect(await db.getAll('linkedStock')).toHaveLength(1)
  })

  it('creates every store on a fresh database', async () => {
    vi.resetModules()
    const { getDb } = await import('./db')
    const db = await getDb()
    expect(db.version).toBe(2)
    expect(await db.count('stockMovements')).toBe(0)
    expect(await db.count('linkedStock')).toBe(0)
  })

  it('exposes the two stock stores to raw reads through a plain IDB connection', async () => {
    const v1 = await openVersion1()
    v1.close()

    vi.resetModules()
    const { getDb } = await import('./db')
    const db = await getDb()
    db.close()

    const reopened = await openVersion1Raw()
    expect(await getAll(reopened, 'products')).toEqual([])
    expect(reopened.objectStoreNames.contains('stockMovements')).toBe(true)
    reopened.close()
  })

  it('keeps the version-1 queue and creates both stock indexes', async () => {
    const v1 = await openVersion1()
    await writeRows(v1, { product, sale })
    // Unsent work from the previous version: the upgrade must not clear it.
    await writeOutbox(v1, {
      id: 'outbox-1',
      entity: 'product',
      entityId: product.id,
      op: 'upsert',
      payload: { id: product.id },
      createdAt: '2026-01-02T10:00:00.000Z',
      attempts: 2,
      lastError: 'Hors ligne',
      syncedAt: null,
    })
    v1.close()

    vi.resetModules()
    const { getDb } = await import('./db')
    const db = await getDb()

    const queued = (await db.getAll('outbox')) as { id: string; attempts: number }[]
    expect(queued).toHaveLength(1)
    expect(queued[0]?.id).toBe('outbox-1')
    expect(queued[0]?.attempts).toBe(2)

    // Both indexes exist from day one: the screens read by variant and by date.
    const tx = db.transaction(['stockMovements', 'linkedStock'], 'readonly')
    expect(Array.from(tx.objectStore('stockMovements').indexNames).sort()).toEqual([
      'by-date',
      'by-variant',
    ])
    expect(Array.from(tx.objectStore('linkedStock').indexNames)).toEqual(['by-variant'])
    await tx.done
  })
})

/** Reopens whatever version is on disk, without upgrading anything. */
function openVersion1Raw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
