import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const role = vi.hoisted(() => ({ vendeur: false }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

const stockLink = vi.hoisted(() => ({
  syncLinkedStock: vi.fn(),
  loadLinkedStock: vi.fn(),
}))

// The mirror's network client is replaced: these tests cover what the store does
// with its verdicts, not how they are fetched.
vi.mock('@/data/stock-link', () => ({
  syncLinkedStock: stockLink.syncLinkedStock,
  loadLinkedStock: stockLink.loadLinkedStock,
}))

const adapterMocks = vi.hoisted(() => ({
  fetchAll: vi.fn(),
  pushOutbox: vi.fn(),
  verifyPin: vi.fn(),
  changePin: vi.fn(),
}))

vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return {
    ...actual,
    adapter: {
      // Local mode keeps the asynchronous auto-sync out of these assertions;
      // `restoreFromCloud` reads `fetchAll` whatever the adapter kind.
      kind: 'local' as const,
      label: 'Local',
      verifyPin: adapterMocks.verifyPin,
      pushOutbox: adapterMocks.pushOutbox,
      fetchAll: adapterMocks.fetchAll,
      changePin: adapterMocks.changePin,
    },
  }
})

import { adapter, type RemoteSnapshot } from '@/data/adapter'
import { resetMonotonicClock } from '@/data/clock'
import { getDb, SETTINGS_KEY } from '@/data/db'
import { createSale, type LinePatch } from '@/data/repo'
import { CATALOGUE_VERSION, DEFAULT_SETTINGS } from '@/data/seed'
import { businessDateOf } from '@/domain/dates'
import { stockQtyOf } from '@/domain/stock'
import type {
  NewSaleInput,
  Product,
  StockMovement,
  StockMovementKind,
  Variant,
} from '@/domain/types'
import { STOCK_SOURCE_KEY } from '@/lib/stock-source'
import { useLinkedShopStore } from '@/state/linked-shop'

import { useAppStore } from './store'

const settings = { ...DEFAULT_SETTINGS, dayStartHour: 0 }

const PRODUCT: Product = {
  id: 'product-1',
  nameFr: 'Matelas Ortho',
  nameAr: 'مرتبة طبية',
  family: 'matelas',
  emblem: 'ortho',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function variant(
  id: string,
  sortOrder: number,
  availability: Variant['availability'] = 'stock',
): Variant {
  return {
    id,
    productId: PRODUCT.id,
    sizeLabel: sortOrder === 0 ? '160×190' : '180×200',
    sellPriceDa: 38_000,
    costPriceDa: 28_000,
    availability,
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const VARIANT_A = variant('variant-a', 0)
const VARIANT_B = variant('variant-b', 1)
/** A bed: a sale enters a pending order instead of taking pieces out. */
const BED_VARIANT = variant('variant-bed', 2, 'commande')

function mirrorMovement(patch: Partial<StockMovement> = {}): StockMovement {
  return {
    id: 'mirror-1',
    stockId: 'stock2',
    variantId: VARIANT_A.id,
    deltaQty: -1,
    kind: 'vente' as StockMovementKind,
    active: true,
    saleId: 'remote-sale',
    saleLineId: 'remote-line',
    toStockId: null,
    note: null,
    createdAt: '2026-01-02T10:00:00.000Z',
    businessDate: '2026-01-02',
    ...patch,
  }
}

/** A cloud snapshot that would be imported on a pristine device. */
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
    variants: [],
    sales: [],
    lines: [],
    payments: [],
    movements: [],
    closings: [],
    stockMovements: [],
  }
}

function saleInput(): NewSaleInput {
  return {
    lines: [
      {
        productId: PRODUCT.id,
        variantId: VARIANT_A.id,
        nameFr: PRODUCT.nameFr,
        nameAr: PRODUCT.nameAr,
        emblem: 'ortho',
        sizeLabel: VARIANT_A.sizeLabel,
        unitPriceDa: 38_000,
        discountDa: 0,
        costDa: 28_000,
        qty: 1,
        categoryId: 'matelas',
      },
    ],
    clientName: null,
    clientPhone: null,
    note: null,
    orderState: null,
    deliveryDate: null,
    paymentDa: 0,
    paymentKind: 'total',
  }
}

/** A bed sale: one pending order in Stock 2. */
function bedSaleInput(): NewSaleInput {
  const input = saleInput()
  input.lines = [
    {
      ...input.lines[0]!,
      variantId: BED_VARIANT.id,
      sizeLabel: BED_VARIANT.sizeLabel,
      stockId: 'stock2',
    },
  ]
  input.orderState = 'ordered'
  return input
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
      'stockMovements',
      'linkedStock',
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
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
  ])
  await tx.done
}

async function seedCatalogue(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['products', 'variants', 'settings'], 'readwrite')
  tx.objectStore('products').put(PRODUCT)
  tx.objectStore('variants').put(VARIANT_A)
  tx.objectStore('variants').put(VARIANT_B)
  tx.objectStore('variants').put(BED_VARIANT)
  tx.objectStore('settings').put(settings, SETTINGS_KEY)
  await tx.done
}

function resetStores(): void {
  role.vendeur = false
  adapter.kind = 'local'
  localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState())
  useAppStore.setState({
    ready: true,
    loadError: null,
    settings: { ...settings },
    adapterKind: 'local',
    syncing: false,
  })
  useLinkedShopStore.setState({
    link: null,
    snapshot: null,
    loading: false,
    stale: false,
    error: false,
    discovered: false,
  })
}

beforeEach(async () => {
  resetStores()
  await clearDatabase()
  await seedCatalogue()
  stockLink.syncLinkedStock.mockReset()
  stockLink.loadLinkedStock.mockReset()
  stockLink.syncLinkedStock.mockResolvedValue('unchanged')
  stockLink.loadLinkedStock.mockResolvedValue([])
  adapterMocks.fetchAll.mockReset()
  adapterMocks.fetchAll.mockResolvedValue(null)
  adapterMocks.pushOutbox.mockReset()
  adapterMocks.pushOutbox.mockResolvedValue({ syncedIds: [], failures: [] })
})

describe('manual stock actions', () => {
  it('counts a reserve, refreshes the state and queues the row', async () => {
    const movement = await useAppStore
      .getState()
      .countStock({ variantId: VARIANT_A.id, stockId: 'stock1', countedQty: 6 })

    expect(movement.kind).toBe('inventaire')
    expect(movement.deltaQty).toBe(6)
    const state = useAppStore.getState()
    expect(state.stockMovements).toEqual([movement])
    expect(stockQtyOf(state.stockMovements, VARIANT_A.id, 'stock1')).toBe(6)
    expect(state.outboxPending).toBeGreaterThanOrEqual(1)

    const db = await getDb()
    const queued = (await db.getAll('outbox')).filter((item) => item.entity === 'stock_movement')
    expect(queued.map((item) => item.entityId)).toEqual([movement.id])
  })

  it('receives goods into a counted reserve', async () => {
    await useAppStore
      .getState()
      .countStock({ variantId: VARIANT_A.id, stockId: 'stock1', countedQty: 6 })

    const movement = await useAppStore
      .getState()
      .receiveStock({ variantId: VARIANT_A.id, stockId: 'stock1', qty: 2 })

    expect(movement).toMatchObject({ kind: 'reception', deltaQty: 2 })
    const state = useAppStore.getState()
    expect(state.stockMovements).toHaveLength(2)
    expect(stockQtyOf(state.stockMovements, VARIANT_A.id, 'stock1')).toBe(8)
  })

  it('moves pieces between both counted reserves', async () => {
    await useAppStore
      .getState()
      .countStock({ variantId: VARIANT_A.id, stockId: 'stock1', countedQty: 5 })
    await useAppStore
      .getState()
      .countStock({ variantId: VARIANT_A.id, stockId: 'stock2', countedQty: 1 })

    const movement = await useAppStore.getState().moveStock({
      variantId: VARIANT_A.id,
      fromStockId: 'stock1',
      toStockId: 'stock2',
      qty: 2,
    })

    expect(movement).toMatchObject({ kind: 'transfert', deltaQty: -2, toStockId: 'stock2' })
    const state = useAppStore.getState()
    expect(state.stockMovements).toHaveLength(3)
    expect(stockQtyOf(state.stockMovements, VARIANT_A.id, 'stock1')).toBe(3)
    expect(stockQtyOf(state.stockMovements, VARIANT_A.id, 'stock2')).toBe(3)
  })

  it('propagates a refused operation and writes nothing', async () => {
    await expect(
      useAppStore.getState().moveStock({
        variantId: VARIANT_A.id,
        fromStockId: 'stock1',
        toStockId: 'stock2',
        qty: 1,
      }),
    ).rejects.toThrow('Comptez les deux stocks avant de déplacer.')

    expect(useAppStore.getState().stockMovements).toHaveLength(0)
    expect(await (await getDb()).count('stockMovements')).toBe(0)
  })

  it('forwards the reserve of a size exchange to the repository', async () => {
    const saleId = await createSale(saleInput(), settings)
    await useAppStore.getState().refresh()
    const line = useAppStore.getState().lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')

    await useAppStore
      .getState()
      .updateLine(
        line.id,
        { variantId: VARIANT_B.id, sizeLabel: VARIANT_B.sizeLabel, qty: 2 },
        { stockId: 'stock2' },
      )

    const state = useAppStore.getState()
    expect(state.lines.find((item) => item.id === line.id)?.variantId).toBe(VARIANT_B.id)
    expect(state.stockMovements).toEqual([
      expect.objectContaining({
        id: line.id,
        stockId: 'stock2',
        variantId: VARIANT_B.id,
        deltaQty: -2,
        kind: 'vente',
      }),
    ])
  })

  it('mirrors the repository `LinePatch`: the five colour snapshots reach the line', async () => {
    const saleId = await createSale(saleInput(), settings)
    await useAppStore.getState().refresh()
    const line = useAppStore.getState().lines.find((item) => item.saleId === saleId)
    if (!line) throw new Error('Sale line missing')

    // The store's `updateLine` patch is a structural mirror of the repository's
    // `LinePatch`: if it ever drops one of the five fields, this file no longer
    // compiles (that is the guard, not a runtime assertion).
    const patch: LinePatch = {
      variantId: VARIANT_B.id,
      sizeLabel: VARIANT_B.sizeLabel,
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Beige sable',
      optionLabelAr: 'بيج رملي',
      optionHex: '#D8C3A5',
    }
    await useAppStore.getState().updateLine(line.id, patch, { stockId: 'stock2' })

    const state = useAppStore.getState()
    expect(state.lines.find((item) => item.id === line.id)).toMatchObject(patch)
    // The outbox row the repository queued carries the same snapshots. The sale
    // creation left its own row for the line: the last write is the exchange.
    const db = await getDb()
    const queued = (await db.getAll('outbox')).filter(
      (item) => item.entity === 'sale_line' && item.entityId === line.id,
    )
    expect(queued.map((item) => item.payload)).toContainEqual(expect.objectContaining(patch))
    // The stock impact follows the new variant on the chosen reserve.
    expect(state.stockMovements.find((movement) => movement.id === line.id)).toMatchObject({
      variantId: VARIANT_B.id,
      stockId: 'stock2',
    })
  })
})

describe('syncStock', () => {
  it('is inert on the linked shop device: the employee never owns the stock', async () => {
    role.vendeur = true
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      discovered: true,
    })

    await expect(useAppStore.getState().syncStock({ force: true })).resolves.toBeUndefined()

    expect(stockLink.syncLinkedStock).not.toHaveBeenCalled()
    expect(useAppStore.getState().linkedStock).toEqual([])
  })

  it('is a silent no-op without a linked shop', async () => {
    await expect(useAppStore.getState().syncStock({ force: true })).resolves.toBeUndefined()
    expect(stockLink.syncLinkedStock).not.toHaveBeenCalled()
  })

  it('loads the mirror and stamps the last refresh when it changed', async () => {
    const rows = [mirrorMovement()]
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      discovered: true,
    })
    stockLink.syncLinkedStock.mockResolvedValue('updated')
    stockLink.loadLinkedStock.mockResolvedValue(rows)

    await useAppStore.getState().syncStock({ force: true })

    expect(stockLink.syncLinkedStock).toHaveBeenCalledWith('linked-shop', { force: true })
    const state = useAppStore.getState()
    expect(state.linkedStock).toEqual(rows)
    expect(state.stockSyncedAt).toBeTruthy()
    expect(Date.parse(state.stockSyncedAt ?? '')).not.toBeNaN()
  })

  it('keeps the current mirror when there is nothing new', async () => {
    const rows = [mirrorMovement()]
    useAppStore.setState({ linkedStock: rows, stockSyncedAt: null })
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      discovered: true,
    })
    stockLink.syncLinkedStock.mockResolvedValue('unchanged')

    await useAppStore.getState().syncStock()

    // A successful check (even `unchanged`) moves the freshness caption; the
    // mirror itself is untouched and nothing is re-read.
    expect(stockLink.loadLinkedStock).not.toHaveBeenCalled()
    expect(useAppStore.getState().linkedStock).toEqual(rows)
    expect(useAppStore.getState().stockSyncedAt).not.toBeNull()
  })

  it('keeps the last known mirror when the cloud is offline, and never throws', async () => {
    const rows = [mirrorMovement()]
    useAppStore.setState({ linkedStock: rows })
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      discovered: true,
    })

    stockLink.syncLinkedStock.mockResolvedValue('offline')
    await expect(useAppStore.getState().syncStock({ force: true })).resolves.toBeUndefined()
    expect(useAppStore.getState().linkedStock).toEqual(rows)

    stockLink.syncLinkedStock.mockRejectedValue(new Error('boom'))
    await expect(useAppStore.getState().syncStock({ force: true })).resolves.toBeUndefined()
    expect(useAppStore.getState().linkedStock).toEqual(rows)
    expect(useAppStore.getState().loadError).toBeNull()
  })
})

describe('mirror lifecycle', () => {
  it('loads the stored mirror on a cold start before any network call', async () => {
    const rows = [mirrorMovement()]
    stockLink.loadLinkedStock.mockResolvedValue(rows)

    await useAppStore.getState().init()

    expect(stockLink.loadLinkedStock).toHaveBeenCalled()
    expect(useAppStore.getState().linkedStock).toEqual(rows)
    expect(useAppStore.getState().ready).toBe(true)
  })

  it('drops the mirror after importing a backup', async () => {
    useAppStore.setState({ linkedStock: [mirrorMovement()], stockSyncedAt: '2026-01-02T10:00:00Z' })

    await useAppStore.getState().importBackup(
      JSON.stringify({
        app: 'drahmi',
        version: 2,
        settings,
        products: [],
        variants: [],
        stockMovements: [],
      }),
    )

    const state = useAppStore.getState()
    expect(state.linkedStock).toEqual([])
    expect(state.stockSyncedAt).toBeNull()
    expect(state.stockMovements).toEqual([])
  })

  it('drops the mirror on a data reset, and forgets the remembered reserve', async () => {
    await useAppStore
      .getState()
      .countStock({ variantId: VARIANT_A.id, stockId: 'stock1', countedQty: 3 })
    useAppStore.setState({ linkedStock: [mirrorMovement()], stockSyncedAt: 'now' })
    localStorage.setItem(STOCK_SOURCE_KEY, 'stock2')

    await useAppStore.getState().resetData()

    const state = useAppStore.getState()
    expect(state.stockMovements).toEqual([])
    expect(state.linkedStock).toEqual([])
    expect(state.stockSyncedAt).toBeNull()
    // A full reset is not a new device: the memorised reserve goes with the data.
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBeNull()
  })

  it('drops the mirror after an explicit cloud restore', async () => {
    useAppStore.setState({ linkedStock: [mirrorMovement()], stockSyncedAt: 'now' })
    adapterMocks.fetchAll.mockResolvedValue({
      settings: { ...settings },
      products: [PRODUCT],
      variants: [VARIANT_A],
      sales: [],
      lines: [],
      payments: [],
      movements: [],
      closings: [],
      stockMovements: [],
    })

    await expect(useAppStore.getState().restoreFromCloud()).resolves.toBe(true)

    const state = useAppStore.getState()
    expect(state.linkedStock).toEqual([])
    expect(state.stockSyncedAt).toBeNull()
  })
})

describe('the linked shop device cannot write the stock', () => {
  it('refuses every manual stock action through the store', async () => {
    role.vendeur = true

    await expect(
      useAppStore
        .getState()
        .countStock({ variantId: VARIANT_A.id, stockId: 'stock2', countedQty: 4 }),
    ).rejects.toThrow(/boutique propriétaire/)
    await expect(
      useAppStore.getState().receiveStock({ variantId: VARIANT_A.id, stockId: 'stock2', qty: 1 }),
    ).rejects.toThrow(/boutique propriétaire/)
    await expect(
      useAppStore.getState().moveStock({
        variantId: VARIANT_A.id,
        fromStockId: 'stock2',
        toStockId: 'stock1',
        qty: 1,
      }),
    ).rejects.toThrow(/boutique propriétaire/)

    expect(await (await getDb()).count('stockMovements')).toBe(0)
  })
})

describe('markSaleDelivered', () => {
  async function createBedSale(): Promise<string> {
    const saleId = await createSale(bedSaleInput(), settings)
    await useAppStore.getState().refresh()
    return saleId
  }

  it('marks the sale delivered and releases the pending order, exactly once', async () => {
    const saleId = await createBedSale()
    expect(
      useAppStore.getState().stockMovements.find((row) => row.saleId === saleId),
    ).toMatchObject({ kind: 'commande', active: true })

    await useAppStore.getState().markSaleDelivered(saleId)

    const state = useAppStore.getState()
    const sale = state.sales.find((item) => item.id === saleId)
    expect(sale?.orderState).toBe('delivered')
    expect(sale?.deliveryDate).toBe(businessDateOf(new Date(), settings.dayStartHour))
    expect(state.stockMovements.filter((row) => row.saleId === saleId)).toEqual([
      expect.objectContaining({
        kind: 'commande',
        active: false,
        deactivatedBy: 'delivered',
      }),
    ])

    // A second tap on « Marquer livré » writes nothing and re-dates nothing.
    const updatedAt = sale?.updatedAt
    await useAppStore.getState().markSaleDelivered(saleId)
    const again = useAppStore.getState()
    expect(again.sales.find((item) => item.id === saleId)?.updatedAt).toBe(updatedAt)
    expect(again.stockMovements.filter((row) => row.saleId === saleId)).toHaveLength(1)
    expect(await (await getDb()).count('stockMovements')).toBe(1)
  })

  it('dates the delivery on the shop day boundary carried by the settings', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      // 01:30 with a 03:00 shop day start: the delivery belongs to yesterday.
      vi.setSystemTime(new Date(2026, 2, 10, 1, 30, 0))
      resetMonotonicClock()
      const saleId = await createBedSale()
      // Set after the refresh: `reload` reads the day start from the settings row.
      useAppStore.setState({ settings: { ...settings, dayStartHour: 3 } })

      await useAppStore.getState().markSaleDelivered(saleId)

      const sale = useAppStore.getState().sales.find((item) => item.id === saleId)
      expect(sale?.deliveryDate).toBe('2026-03-09')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('automatic cloud import guard', () => {
  /** Marks the catalogue as current so `init` never queues catalogue rows. */
  async function markDeviceSeeded(): Promise<void> {
    const db = await getDb()
    await db.put('settings', { ...settings, catalogueVersion: CATALOGUE_VERSION }, SETTINGS_KEY)
  }

  it('refuses to pull over a local stock ledger, even with an idle queue', async () => {
    await markDeviceSeeded()
    const local = mirrorMovement({
      id: 'local-count',
      stockId: 'stock1',
      deltaQty: 4,
      kind: 'inventaire',
      saleId: null,
      saleLineId: null,
    })
    const db = await getDb()
    await db.put('stockMovements', local)
    adapter.kind = 'supabase'
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    // A local count is local data: the import would wipe the whole ledger.
    expect(adapterMocks.fetchAll).not.toHaveBeenCalled()
    expect(useAppStore.getState().stockMovements).toEqual([local])
  })

  it('imports the cloud snapshot on a device with an empty ledger (control)', async () => {
    await markDeviceSeeded()
    adapter.kind = 'supabase'
    adapterMocks.fetchAll.mockResolvedValue(remoteSnapshot())

    await useAppStore.getState().init()

    expect(adapterMocks.fetchAll).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().settings.shopName).toBe('Cloud Shop')
    expect(useAppStore.getState().stockMovements).toEqual([])
  })
})
