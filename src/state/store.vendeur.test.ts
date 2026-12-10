import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const role = vi.hoisted(() => ({ vendeur: true }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

const catalogue = vi.hoisted(() => ({ syncVendeurCatalogue: vi.fn() }))

vi.mock('@/data/vendeur-catalogue', () => ({
  syncVendeurCatalogue: catalogue.syncVendeurCatalogue,
}))

vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return {
    ...actual,
    adapter: {
      kind: 'supabase' as const,
      label: 'Supabase',
      verifyPin: vi.fn(),
      pushOutbox: vi.fn(async () => ({ syncedIds: [], failures: [] })),
      fetchAll: vi.fn(async () => null),
      changePin: vi.fn(),
    },
  }
})

import { getDb, SETTINGS_KEY } from '@/data/db'
import { DEFAULT_SETTINGS } from '@/data/seed'

import { useAppStore } from './store'

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'outbox',
      'settings',
      'stockMovements',
      'linkedStock',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

beforeEach(async () => {
  role.vendeur = true
  localStorage.clear()
  await clearDatabase()
  catalogue.syncVendeurCatalogue.mockReset()
  catalogue.syncVendeurCatalogue.mockResolvedValue('offline')
  useAppStore.setState({ ready: false, unlocked: false, products: [], variants: [], sales: [] })
})

describe('vendeur startup', () => {
  it('never seeds the bundled catalogue: prices must come from the owner', async () => {
    await useAppStore.getState().init()

    const db = await getDb()
    expect(await db.getAll('products')).toHaveLength(0)
    expect(await db.getAll('variants')).toHaveLength(0)
    expect(useAppStore.getState().ready).toBe(true)
  })

  it('queues nothing: the linked shop must not own catalogue rows', async () => {
    await useAppStore.getState().init()

    const db = await getDb()
    expect(await db.getAll('outbox')).toHaveLength(0)
  })

  it('writes local defaults so the mirror can merge into them', async () => {
    await useAppStore.getState().init()

    const db = await getDb()
    const settings = await db.get('settings', SETTINGS_KEY)
    expect(settings?.shopName).toBe(DEFAULT_SETTINGS.shopName)
    expect(settings?.dayStartHour).toBe(DEFAULT_SETTINGS.dayStartHour)
  })

  it('fetches the catalogue mirror in the background, forcing the first read', async () => {
    await useAppStore.getState().init()

    expect(catalogue.syncVendeurCatalogue).toHaveBeenCalledWith({ force: true })
  })

  it('still opens the shop when the mirror fails', async () => {
    catalogue.syncVendeurCatalogue.mockRejectedValue(new Error('offline'))

    await useAppStore.getState().init()

    expect(useAppStore.getState().ready).toBe(true)
    expect(useAppStore.getState().loadError).toBeNull()
  })
})
