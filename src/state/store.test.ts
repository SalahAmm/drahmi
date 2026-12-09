import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { OfflineUnlockError, type PushResult, type RemoteSnapshot } from '@/data/adapter'
import { getDb, SETTINGS_KEY } from '@/data/db'
import { clearPinVerifier, hasPinVerifier, storePinVerifier } from '@/data/pin-verifier'
import { createSale, loadSnapshot, markOutboxSynced } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { seedCatalog } from '@/data/seed-runner'
import type { NewSaleInput, OutboxItem } from '@/domain/types'

const adapterMocks = vi.hoisted(() => ({
  verifyPin: vi.fn<(pin: string) => Promise<boolean>>(),
  pushOutbox: vi.fn<(items: OutboxItem[]) => Promise<PushResult>>(),
  fetchAll: vi.fn<() => Promise<RemoteSnapshot | null>>(),
  changePin:
    vi.fn<(currentPin: string, newPin: string) => Promise<{ ok: boolean; reason?: string }>>(),
}))

vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return {
    ...actual,
    adapter: {
      kind: 'supabase' as const,
      label: 'Supabase',
      verifyPin: adapterMocks.verifyPin,
      pushOutbox: adapterMocks.pushOutbox,
      fetchAll: adapterMocks.fetchAll,
      changePin: adapterMocks.changePin,
    },
  }
})

// Imported after the mock so the store binds to the fake cloud adapter.
import { useAppStore } from './store'

const PIN = '123456'
const OTHER_PIN = '7654321'
const SESSION_KEY = 'drahmi.session.v1'
const CLOUD_SESSION_KEY = 'drahmi.supabase.session'
const LOCK_KEY = 'drahmi.lock.v1'

function saleInput(): NewSaleInput {
  return {
    lines: [
      {
        productId: null,
        variantId: null,
        nameFr: 'Matelas Ortho Confort',
        nameAr: 'مرتبة طبية مريحة',
        emblem: 'ortho',
        sizeLabel: '160×190',
        unitPriceDa: 38_000,
        discountDa: 0,
        costDa: 28_000,
        qty: 1,
        categoryId: 'autre',
      },
    ],
    clientName: 'Karim',
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: 0,
    paymentKind: 'avance',
  }
}

function outboxItem(id: string): OutboxItem {
  return {
    id,
    entity: 'product',
    entityId: `product-${id}`,
    op: 'upsert',
    payload: { id: `product-${id}` },
    createdAt: '2026-01-01T10:00:00.000Z',
    attempts: 0,
    lastError: null,
    syncedAt: null,
  }
}

function remoteSnapshot(): RemoteSnapshot {
  const now = '2026-12-01T10:00:00.000Z'
  return {
    settings: { ...DEFAULT_SETTINGS, shopName: 'Cloud Shop', onboarded: true, createdAt: now },
    products: [
      {
        id: 'remote-product',
        nameFr: 'Matelas Cloud',
        nameAr: 'مرتبة سحابية',
        family: 'matelas',
        emblem: 'ortho',
        pinned: false,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
    ],
    variants: [
      {
        id: 'remote-variant',
        productId: 'remote-product',
        sizeLabel: '160×190',
        sellPriceDa: 40_000,
        costPriceDa: 30_000,
        availability: 'stock',
        isDefault: true,
        sortOrder: 0,
        updatedAt: now,
      },
    ],
    sales: [
      {
        id: 'remote-sale',
        createdAt: now,
        businessDate: '2026-12-01',
        clientName: 'Client Cloud',
        clientPhone: null,
        note: null,
        orderState: null,
        deliveryDate: null,
        canceledAt: null,
        cancelReason: null,
        updatedAt: now,
      },
    ],
    lines: [],
    payments: [],
    movements: [],
    closings: [],
  }
}

/**
 * A cloud snapshot whose settings are exactly the shipped defaults: without the
 * `remoteImportedAt` marker it would look pristine (and importable) forever.
 */
function defaultSettingsSnapshot(): RemoteSnapshot {
  return {
    ...remoteSnapshot(),
    settings: { ...DEFAULT_SETTINGS },
    sales: [],
  }
}

/** Lets the local-first unlock's background import run before asserting on it. */
function waitForBackground(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 150))
}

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
  ])
  await tx.done
}

async function markEverythingSynced(): Promise<void> {
  const db = await getDb()
  const items = await db.getAll('outbox')
  await markOutboxSynced(items.filter((item) => item.syncedAt == null).map((item) => item.id))
}

beforeEach(async () => {
  localStorage.clear()
  clearPinVerifier()
  await clearDatabase()
  await seedCatalog()

  adapterMocks.verifyPin.mockReset()
  adapterMocks.pushOutbox.mockReset()
  adapterMocks.fetchAll.mockReset()
  adapterMocks.verifyPin.mockResolvedValue(false)
  adapterMocks.pushOutbox.mockResolvedValue({ syncedIds: [], failures: [] })
  adapterMocks.fetchAll.mockResolvedValue(null)

  useAppStore.setState({
    ready: false,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: [],
    variants: [],
    sales: [],
    lines: [],
    payments: [],
    movements: [],
    closings: [],
    outboxPending: 0,
    lastSyncedAt: null,
    syncError: null,
    unlocked: false,
    lock: { attempts: 0, until: 0 },
    adminUntil: null,
    adapterKind: 'supabase',
    syncing: false,
  })
})

describe('offline unlock', () => {
  it('creates the verifier only after an online unlock, then accepts it offline', async () => {
    adapterMocks.verifyPin.mockResolvedValueOnce(true)
    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(true)
    expect(useAppStore.getState().unlocked).toBe(true)
    expect(localStorage.getItem(SESSION_KEY)).toBe('1')
    expect(hasPinVerifier()).toBe(true)

    useAppStore.getState().lockNow()
    expect(hasPinVerifier()).toBe(true)

    adapterMocks.verifyPin.mockRejectedValue(new OfflineUnlockError())
    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(true)
    expect(useAppStore.getState().unlocked).toBe(true)
    expect(useAppStore.getState().lock).toEqual({ attempts: 0, until: 0 })
  })

  it('never accepts an offline PIN when no verifier exists, even with a cloud session', async () => {
    localStorage.setItem(
      CLOUD_SESSION_KEY,
      JSON.stringify({
        access_token: 'token',
        refresh_token: 'refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: 'shop-user' },
      }),
    )
    adapterMocks.verifyPin.mockRejectedValue(new OfflineUnlockError())

    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(false)
    expect(useAppStore.getState().unlocked).toBe(false)
    expect(useAppStore.getState().lock.attempts).toBe(1)
  })

  it('rejects an offline PIN that does not match the verifier and counts the failure', async () => {
    adapterMocks.verifyPin.mockResolvedValueOnce(true)
    await useAppStore.getState().unlock(PIN)
    useAppStore.getState().lockNow()

    adapterMocks.verifyPin.mockRejectedValue(new OfflineUnlockError())
    await expect(useAppStore.getState().unlock(OTHER_PIN)).resolves.toBe(false)
    expect(useAppStore.getState().unlocked).toBe(false)
    expect(useAppStore.getState().lock.attempts).toBe(1)
    expect(hasPinVerifier()).toBe(true)
  })

  it('does not create a verifier from a PIN the cloud rejected', async () => {
    adapterMocks.verifyPin.mockResolvedValue(false)

    await expect(useAppStore.getState().unlock(OTHER_PIN)).resolves.toBe(false)
    expect(hasPinVerifier()).toBe(false)
    expect(useAppStore.getState().lock.attempts).toBe(1)
  })
})

describe('local-first unlock', () => {
  it('opens from the verifier without waiting on the cloud', async () => {
    await storePinVerifier(PIN)
    // A dead cloud: the verify request never resolves. The unlock must not
    // await it — the local verifier already proved the code.
    adapterMocks.verifyPin.mockReturnValue(new Promise<boolean>(() => {}))

    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(true)

    expect(useAppStore.getState().unlocked).toBe(true)
    expect(localStorage.getItem(SESSION_KEY)).toBe('1')
    expect(useAppStore.getState().lock).toEqual({ attempts: 0, until: 0 })
    // The session refresh is attempted in the background, not awaited.
    expect(adapterMocks.verifyPin).toHaveBeenCalled()
  })

  it('rejects a wrong PIN against the verifier without touching the network', async () => {
    await storePinVerifier(PIN)

    await expect(useAppStore.getState().unlock(OTHER_PIN)).resolves.toBe(false)

    expect(adapterMocks.verifyPin).not.toHaveBeenCalled()
    expect(useAppStore.getState().unlocked).toBe(false)
    expect(useAppStore.getState().lock.attempts).toBe(1)
    expect(hasPinVerifier()).toBe(true)
  })

  it('opens the admin gate from the verifier without network, session or import', async () => {
    await storePinVerifier(PIN)

    await expect(useAppStore.getState().unlockAdmin(PIN)).resolves.toBe(true)

    expect(useAppStore.getState().isAdmin()).toBe(true)
    expect(useAppStore.getState().lock).toEqual({ attempts: 0, until: 0 })
    // Local verifier only: no cloud check, no cloud pull, no session write.
    expect(adapterMocks.verifyPin).not.toHaveBeenCalled()
    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
  })
})

describe('one-time post-unlock import', () => {
  it('imports the cloud snapshot on the first-ever unlock and stamps it', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    adapterMocks.fetchAll.mockResolvedValue(defaultSettingsSnapshot())

    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(true)

    expect(adapterMocks.fetchAll).toHaveBeenCalledTimes(1)
    const state = useAppStore.getState()
    expect(state.settings.remoteImportedAt).toBeTruthy()
    expect(state.products.map((product) => product.id)).toContain('remote-product')
    expect(hasPinVerifier()).toBe(true)
  })

  it('does not pull again on a later unlock once the snapshot was imported', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    // Settings identical to the defaults: only `remoteImportedAt` can stop the
    // second pull.
    adapterMocks.fetchAll.mockResolvedValue(defaultSettingsSnapshot())
    await useAppStore.getState().unlock(PIN)
    expect(adapterMocks.fetchAll).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().settings.remoteImportedAt).toBeTruthy()
    // The catalogue completion queued rows; drain them so the outbox is not the
    // reason the pull is skipped.
    await markEverythingSynced()

    useAppStore.getState().lockNow()
    adapterMocks.fetchAll.mockClear()

    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(true)
    await waitForBackground()

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
    expect(useAppStore.getState().settings.remoteImportedAt).toBeTruthy()
  })

  it('never imports over a sale recorded while the cloud was answering', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    let resolveFetch!: (snapshot: RemoteSnapshot | null) => void
    adapterMocks.fetchAll.mockReturnValue(
      new Promise<RemoteSnapshot | null>((resolve) => {
        resolveFetch = resolve
      }),
    )

    const unlocking = useAppStore.getState().unlock(PIN)
    await vi.waitFor(() => expect(adapterMocks.fetchAll).toHaveBeenCalled())

    // The shop is already interactive: the operator records his first sale
    // while the cloud is still answering. The import must not wipe it.
    await createSale(saleInput(), { ...DEFAULT_SETTINGS, dayStartHour: 0 })
    await useAppStore.getState().refresh()

    resolveFetch(remoteSnapshot())
    await unlocking

    expect(useAppStore.getState().sales).toHaveLength(1)
    expect(useAppStore.getState().settings.remoteImportedAt).toBeUndefined()
  })

  it('stamps an empty cloud snapshot so a catalogue-only device stops pulling', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    const empty: RemoteSnapshot = {
      ...defaultSettingsSnapshot(),
      products: [],
      variants: [],
    }
    adapterMocks.fetchAll.mockResolvedValue(empty)

    await useAppStore.getState().unlock(PIN)

    expect(adapterMocks.fetchAll).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().settings.remoteImportedAt).toBeTruthy()

    useAppStore.getState().lockNow()
    adapterMocks.fetchAll.mockClear()

    await useAppStore.getState().unlock(PIN)
    await waitForBackground()

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
  })

  it('never auto-imports over custom categories', async () => {
    const db = await getDb()
    await db.put(
      'settings',
      {
        ...DEFAULT_SETTINGS,
        categories: [
          ...(DEFAULT_SETTINGS.categories ?? []),
          { id: 'salon', nameFr: 'Salon', nameAr: 'صالون', sortOrder: 3 },
        ],
      },
      SETTINGS_KEY,
    )
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
    expect(useAppStore.getState().settings.categories).toHaveLength(4)
  })
})

describe('unlock lockout', () => {
  it('locks the keypad after five failed attempts and stops asking the cloud', async () => {
    adapterMocks.verifyPin.mockResolvedValue(false)

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await useAppStore.getState().unlock(OTHER_PIN)
    }

    const lock = useAppStore.getState().lock
    expect(lock.attempts).toBe(5)
    expect(lock.until).toBeGreaterThan(Date.now())
    const persisted = JSON.parse(localStorage.getItem(LOCK_KEY) ?? '{}') as { until?: number }
    expect(persisted.until).toBe(lock.until)

    const callsBefore = adapterMocks.verifyPin.mock.calls.length
    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(false)
    expect(adapterMocks.verifyPin.mock.calls.length).toBe(callsBefore)
  })

  it('escalates to the five-minute lockout on the tenth failure', async () => {
    useAppStore.setState({ lock: { attempts: 9, until: 0 } })
    adapterMocks.verifyPin.mockResolvedValue(false)

    await useAppStore.getState().unlock(OTHER_PIN)

    const lock = useAppStore.getState().lock
    expect(lock.attempts).toBe(10)
    expect(lock.until - Date.now()).toBeGreaterThan(4 * 60_000)
  })

  it('applies the same lockout to the admin gate', async () => {
    useAppStore.setState({ lock: { attempts: 6, until: Date.now() + 30_000 } })

    await expect(useAppStore.getState().unlockAdmin(PIN)).resolves.toBe(false)
    expect(adapterMocks.verifyPin).not.toHaveBeenCalled()
  })
})

describe('automatic pull gating', () => {
  it('imports the cloud snapshot on a pristine device', async () => {
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    const state = useAppStore.getState()
    expect(state.ready).toBe(true)
    expect(adapterMocks.fetchAll).toHaveBeenCalledTimes(1)
    expect(state.products.map((product) => product.id)).toContain('remote-product')
    expect(state.sales.map((sale) => sale.id)).toEqual(['remote-sale'])
    expect(state.settings.shopName).toBe('Cloud Shop')
    // The import replaced the local catalogue, so the bundled models it lacked
    // are merged back and queued — but the imported rows themselves must never
    // echo back into the outbox.
    const db = await getDb()
    const queued = (await db.getAll('outbox')).filter((item) => item.syncedAt == null)
    expect(
      queued.some((item) => item.entityId === 'remote-product' || item.entityId === 'remote-sale'),
    ).toBe(false)
    expect(state.products).toHaveLength(31)
    expect(state.products.filter((product) => product.family === 'lits')).toHaveLength(18)
    expect(state.outboxPending).toBe(144)
  })

  it('completes a cloud snapshot that predates the bed catalogue', async () => {
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()
    // A second boot must not duplicate the models the first one completed.
    await useAppStore.getState().init()

    const state = useAppStore.getState()
    expect(adapterMocks.fetchAll).toHaveBeenCalledTimes(1)
    expect(state.products).toHaveLength(31)
    expect(state.products.filter((product) => product.family === 'lits')).toHaveLength(18)
    expect(state.products.find((product) => product.nameFr === 'Niva')?.id).toBe(
      '00000000-0000-4000-8000-000000000113',
    )
  })

  it('never pulls while the outbox has pending local work', async () => {
    const db = await getDb()
    await db.put('outbox', outboxItem('pending-1'))
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
    expect(useAppStore.getState().products).toHaveLength(30)
    expect(useAppStore.getState().sales).toHaveLength(0)
  })

  it('never pulls over local sales', async () => {
    await createSale(saleInput(), { ...DEFAULT_SETTINGS, dayStartHour: 0 })
    await markEverythingSynced()
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
    expect(useAppStore.getState().sales).toHaveLength(1)
  })

  it('never pulls over settings the operator modified', async () => {
    const db = await getDb()
    await db.put('settings', { ...DEFAULT_SETTINGS, shopName: 'Ma Boutique' }, SETTINGS_KEY)
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
    expect(useAppStore.getState().settings.shopName).toBe('Ma Boutique')
  })

  it('imports the cloud snapshot on a pristine first online unlock', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().unlock(PIN)

    expect(adapterMocks.fetchAll).toHaveBeenCalled()
    expect(useAppStore.getState().products.length).toBeGreaterThan(0)
  })

  it('never pulls the cloud over a local sale on unlock', async () => {
    await createSale(saleInput(), { ...DEFAULT_SETTINGS, dayStartHour: 0 })
    adapterMocks.verifyPin.mockResolvedValue(true)
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().unlock(PIN)

    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
  })
})

describe('changePin', () => {
  it('updates the offline verifier only after the server accepts the new code', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    await useAppStore.getState().unlock(PIN)
    expect(hasPinVerifier()).toBe(true)

    adapterMocks.changePin.mockResolvedValue({ ok: true })
    const result = await useAppStore.getState().changePin(PIN, '654321')
    expect(result.ok).toBe(true)

    adapterMocks.verifyPin.mockRejectedValue(new OfflineUnlockError())
    await useAppStore.getState().lockNow()
    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(false)
    await expect(useAppStore.getState().unlock('654321')).resolves.toBe(true)
  })

  it('keeps the old offline verifier when the server rejects the change', async () => {
    adapterMocks.verifyPin.mockResolvedValue(true)
    await useAppStore.getState().unlock(PIN)

    adapterMocks.changePin.mockResolvedValue({ ok: false, reason: 'invalid_code' })
    const result = await useAppStore.getState().changePin(PIN, '654321')
    expect(result.ok).toBe(false)

    adapterMocks.verifyPin.mockRejectedValue(new OfflineUnlockError())
    await useAppStore.getState().lockNow()
    await expect(useAppStore.getState().unlock(PIN)).resolves.toBe(true)
    await expect(useAppStore.getState().unlock('654321')).resolves.toBe(false)
  })
})

describe('restoreFromCloud', () => {
  it('wipes local data and imports the cloud snapshot when explicitly asked', async () => {
    await createSale(saleInput(), { ...DEFAULT_SETTINGS, dayStartHour: 0 })
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    const restored = await useAppStore.getState().restoreFromCloud()

    expect(restored).toBe(true)
    const state = useAppStore.getState()
    expect(state.sales.map((sale) => sale.id)).toEqual(['remote-sale'])
    expect(state.products.map((product) => product.id)).toEqual(['remote-product'])
    expect(state.outboxPending).toBe(0)
    expect(state.syncError).toBeNull()
  })

  it('keeps local data when no cloud copy is available', async () => {
    await createSale(saleInput(), { ...DEFAULT_SETTINGS, dayStartHour: 0 })
    adapterMocks.fetchAll.mockResolvedValue(null)

    const restored = await useAppStore.getState().restoreFromCloud()

    expect(restored).toBe(false)
    expect(useAppStore.getState().syncError).toBeTruthy()
    expect((await loadSnapshot()).sales).toHaveLength(1)
  })
})

describe('syncNow', () => {
  it('marks only acknowledged rows and retries the failed ones later', async () => {
    const db = await getDb()
    await db.put('outbox', outboxItem('good'))
    await db.put('outbox', outboxItem('bad'))
    adapterMocks.pushOutbox.mockResolvedValueOnce({
      syncedIds: ['good'],
      failures: [{ id: 'bad', error: 'Envoi products refusé (400)' }],
    })

    await useAppStore.getState().syncNow()

    let outbox = await db.getAll('outbox')
    expect(outbox.find((item) => item.id === 'good')?.syncedAt).toBeTruthy()
    expect(outbox.find((item) => item.id === 'bad')?.syncedAt).toBeNull()
    expect(outbox.find((item) => item.id === 'bad')?.attempts).toBe(1)
    expect(outbox.find((item) => item.id === 'bad')?.lastError).toContain('400')
    expect(useAppStore.getState().syncing).toBe(false)
    expect(useAppStore.getState().syncError).toContain('400')
    expect(useAppStore.getState().lastSyncedAt).toBeTruthy()
    expect(useAppStore.getState().outboxPending).toBe(1)

    adapterMocks.pushOutbox.mockResolvedValueOnce({ syncedIds: ['bad'], failures: [] })
    await useAppStore.getState().syncNow()

    outbox = await db.getAll('outbox')
    expect(outbox.every((item) => item.syncedAt != null)).toBe(true)
    expect(useAppStore.getState().syncError).toBeNull()
    expect(useAppStore.getState().outboxPending).toBe(0)
    expect(adapterMocks.pushOutbox).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'bad' }),
    ])
  })

  it('does not throw when every row fails, and records the error for the UI', async () => {
    const db = await getDb()
    await db.put('outbox', outboxItem('first'))
    adapterMocks.pushOutbox.mockResolvedValue({
      syncedIds: [],
      failures: [{ id: 'first', error: 'Hors ligne' }],
    })

    await expect(useAppStore.getState().syncNow()).resolves.toBeUndefined()

    expect(useAppStore.getState().syncError).toBe('Hors ligne')
    expect(useAppStore.getState().lastSyncedAt).toBeNull()
    expect((await db.get('outbox', 'first'))?.attempts).toBe(1)
  })
})

describe('mistake deletion', () => {
  it('marks the sale deleted, then restores it, through the store', async () => {
    const saleId = await createSale(saleInput(), { ...DEFAULT_SETTINGS, dayStartHour: 0 })
    await useAppStore.getState().refresh()
    expect(useAppStore.getState().sales).toHaveLength(1)

    await useAppStore.getState().voidMistakenSale(saleId)

    const voided = useAppStore.getState().sales[0]
    expect(voided?.id).toBe(saleId)
    expect(voided?.cancelKind).toBe('mistake')
    expect(voided?.canceledAt).toBeTruthy()

    await useAppStore.getState().restoreVoidedSale(saleId)

    const restored = useAppStore.getState().sales[0]
    expect(restored?.id).toBe(saleId)
    expect(restored?.cancelKind).toBeNull()
    expect(restored?.canceledAt).toBeNull()
  })
})
