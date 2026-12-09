import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const role = vi.hoisted(() => ({ vendeur: true }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

import { getDb } from './db'
import { deleteProduct, saveProduct } from './repo'

const PRODUCT = {
  id: 'p1',
  nameFr: 'Ortho',
  nameAr: 'أورتو',
  family: 'matelas',
  emblem: 'matelas' as const,
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const VARIANT = {
  id: 'v1',
  productId: 'p1',
  sizeLabel: '160×190',
  sellPriceDa: 38_000,
  costPriceDa: null,
  availability: 'stock' as const,
  isDefault: true,
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
}

beforeEach(async () => {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants', 'outbox'], 'readwrite')
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('outbox').clear(),
  ])
  await tx.done
})

describe('linked-shop catalogue is read-only', () => {
  it('refuses to save a product and queues nothing', async () => {
    await expect(saveProduct(PRODUCT, [VARIANT])).rejects.toThrow(/lecture seule/)

    const db = await getDb()
    expect(await db.getAll('products')).toHaveLength(0)
    expect(await db.getAll('outbox')).toHaveLength(0)
  })

  it('refuses to delete a product', async () => {
    await expect(deleteProduct('p1')).rejects.toThrow(/lecture seule/)
    const db = await getDb()
    expect(await db.getAll('outbox')).toHaveLength(0)
  })
})
