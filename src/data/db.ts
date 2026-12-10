import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

import type {
  Closing,
  Movement,
  OutboxItem,
  Payment,
  Product,
  Sale,
  SaleLine,
  Settings,
  StockMovement,
  Variant,
} from '@/domain/types'

interface DrahmiDB extends DBSchema {
  settings: { key: string; value: Settings }
  products: { key: string; value: Product }
  variants: {
    key: string
    value: Variant
    indexes: { 'by-product': string }
  }
  sales: {
    key: string
    value: Sale
    indexes: { 'by-date': string }
  }
  lines: {
    key: string
    value: SaleLine
    indexes: { 'by-sale': string }
  }
  payments: {
    key: string
    value: Payment
    indexes: { 'by-sale': string; 'by-date': string }
  }
  movements: {
    key: string
    value: Movement
    indexes: { 'by-date': string }
  }
  closings: {
    key: string
    value: Closing
    indexes: { 'by-date': string }
  }
  outbox: {
    key: string
    value: OutboxItem
    indexes: { 'by-synced': string }
  }
  /**
   * The device's own stock ledger. Every row is queued for the cloud in the
   * same transaction that writes it.
   */
  stockMovements: {
    key: string
    value: StockMovement
    indexes: { 'by-variant': string; 'by-date': string }
  }
  /**
   * The linked shop's stock ledger, read-only. Deliberately a separate store:
   * a mirror row can never be picked up by the outbox or requeued by a backup.
   */
  linkedStock: {
    key: string
    value: StockMovement
    indexes: { 'by-variant': string }
  }
}

/** Bumped from 1 when the stock ledger arrived. One-way door: never downgrade. */
export const DB_VERSION = 2

let database: Promise<IDBPDatabase<DrahmiDB>> | null = null

function openDatabase(): Promise<IDBPDatabase<DrahmiDB>> {
  const opening = openDB<DrahmiDB>('drahmi', DB_VERSION, {
    /**
     * `upgrade` also runs on the iPhone's already-deployed version-1 database,
     * where every legacy store already exists. Each `if (oldVersion …)` branch
     * keeps the existing rows untouched: re-creating a store would throw
     * `ConstraintError`, abort the versionchange transaction and leave the app
     * unable to open its own data. The `contains` checks are a second belt for
     * a future version 3 that must not recreate anything a version 2 created.
     */
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings')
        if (!db.objectStoreNames.contains('products')) {
          db.createObjectStore('products', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('variants')) {
          const variants = db.createObjectStore('variants', { keyPath: 'id' })
          variants.createIndex('by-product', 'productId')
        }
        if (!db.objectStoreNames.contains('sales')) {
          const sales = db.createObjectStore('sales', { keyPath: 'id' })
          sales.createIndex('by-date', 'businessDate')
        }
        if (!db.objectStoreNames.contains('lines')) {
          const lines = db.createObjectStore('lines', { keyPath: 'id' })
          lines.createIndex('by-sale', 'saleId')
        }
        if (!db.objectStoreNames.contains('payments')) {
          const payments = db.createObjectStore('payments', { keyPath: 'id' })
          payments.createIndex('by-sale', 'saleId')
          payments.createIndex('by-date', 'businessDate')
        }
        if (!db.objectStoreNames.contains('movements')) {
          const movements = db.createObjectStore('movements', { keyPath: 'id' })
          movements.createIndex('by-date', 'businessDate')
        }
        if (!db.objectStoreNames.contains('closings')) {
          const closings = db.createObjectStore('closings', { keyPath: 'id' })
          closings.createIndex('by-date', 'businessDate')
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const outbox = db.createObjectStore('outbox', { keyPath: 'id' })
          outbox.createIndex('by-synced', 'syncedAt')
        }
      }

      if (oldVersion < 2) {
        if (!db.objectStoreNames.contains('stockMovements')) {
          const stock = db.createObjectStore('stockMovements', { keyPath: 'id' })
          stock.createIndex('by-variant', 'variantId')
          stock.createIndex('by-date', 'businessDate')
        }
        if (!db.objectStoreNames.contains('linkedStock')) {
          const linked = db.createObjectStore('linkedStock', { keyPath: 'id' })
          linked.createIndex('by-variant', 'variantId')
        }
      }
    },
    /**
     * Another tab or an older service worker wants to upgrade this database:
     * this connection is the one blocking it, so close it. The next `getDb`
     * reopens at the new version.
     */
    blocking() {
      if (!database) return
      void database
        .then((db) => db.close())
        .catch(() => undefined)
        .finally(() => {
          database = null
        })
    },
  })

  // The reverse case: a newer context upgraded the database while this page
  // still held a version-1 connection. Close so it is not blocked forever.
  void opening
    .then((db) => {
      db.addEventListener('versionchange', () => {
        db.close()
        database = null
      })
    })
    .catch(() => undefined)

  return opening
}

export function getDb(): Promise<IDBPDatabase<DrahmiDB>> {
  database ??= openDatabase()
  return database
}

export const SETTINGS_KEY = 'app'
