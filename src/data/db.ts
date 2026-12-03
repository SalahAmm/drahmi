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
}

let database: Promise<IDBPDatabase<DrahmiDB>> | null = null

export function getDb(): Promise<IDBPDatabase<DrahmiDB>> {
  database ??= openDB<DrahmiDB>('drahmi', 1, {
    upgrade(db) {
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
    },
  })
  return database
}

export const SETTINGS_KEY = 'app'
