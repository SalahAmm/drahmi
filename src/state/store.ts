import { create } from 'zustand'

import { adapter } from '@/data/adapter'
import { getDb } from '@/data/db'
import * as repo from '@/data/repo'
import { ensureSeeded } from '@/data/seed-runner'
import { DEFAULT_SETTINGS } from '@/data/seed'
import type {
  Closing,
  Movement,
  MovementCategory,
  NewSaleInput,
  Payment,
  PaymentKind,
  Product,
  Sale,
  SaleLine,
  Settings,
  Variant,
} from '@/domain/types'

const SESSION_KEY = 'drahmi.session.v1'
const LOCK_KEY = 'drahmi.lock.v1'

interface LockState {
  attempts: number
  until: number
}

function readLock(): LockState {
  try {
    const raw = localStorage.getItem(LOCK_KEY)
    if (!raw) return { attempts: 0, until: 0 }
    const parsed = JSON.parse(raw) as Partial<LockState>
    return { attempts: parsed.attempts ?? 0, until: parsed.until ?? 0 }
  } catch {
    return { attempts: 0, until: 0 }
  }
}

function writeLock(state: LockState): void {
  try {
    localStorage.setItem(LOCK_KEY, JSON.stringify(state))
  } catch {
    // Storage may be unavailable; the session still works in memory.
  }
}

export interface AppState {
  ready: boolean
  loadError: string | null
  settings: Settings
  products: Product[]
  variants: Variant[]
  sales: Sale[]
  lines: SaleLine[]
  payments: Payment[]
  movements: Movement[]
  closings: Closing[]
  outboxPending: number
  unlocked: boolean
  lock: LockState
  adminUntil: number | null
  adapterKind: 'local' | 'supabase'
  syncing: boolean

  init: () => Promise<void>
  refresh: () => Promise<void>
  unlock: (pin: string) => Promise<boolean>
  lockNow: () => void
  unlockAdmin: (pin: string) => Promise<boolean>
  lockAdmin: () => void
  isAdmin: () => boolean
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  createSale: (input: NewSaleInput) => Promise<string>
  addPayment: (
    saleId: string,
    amountDa: number,
    kind: PaymentKind,
    note?: string | null,
  ) => Promise<void>
  addMovement: (input: {
    category: MovementCategory
    amountDa: number
    note: string | null
    saleId?: string | null
    marginDeltaDa?: number | null
  }) => Promise<void>
  cancelSale: (saleId: string, refundDa: number, note: string) => Promise<void>
  updateSale: (saleId: string, patch: Partial<Sale>) => Promise<void>
  setLineCost: (lineId: string, costDa: number | null) => Promise<void>
  updateLine: (
    lineId: string,
    patch: Partial<Pick<SaleLine, 'sizeLabel' | 'unitPriceDa' | 'costDa' | 'qty' | 'discountDa'>>,
  ) => Promise<void>
  closeDay: (input: {
    businessDate: string
    countedDa: number
    expectedDa: number
    note: string | null
  }) => Promise<void>
  saveProduct: (product: Product, variants: Variant[]) => Promise<void>
  deleteProduct: (productId: string) => Promise<void>
  syncNow: () => Promise<void>
  exportBackup: () => Promise<string>
  importBackup: (raw: string) => Promise<void>
  resetData: () => Promise<void>
}

function applyRemoteSnapshot(remote: Awaited<ReturnType<typeof adapter.fetchAll>>): Promise<void> {
  if (!remote) return Promise.resolve()
  return repo.importBackup(JSON.stringify({ app: 'drahmi', ...remote }))
}

export const useAppStore = create<AppState>()((set, get) => ({
  ready: false,
  loadError: null,
  settings: DEFAULT_SETTINGS,
  products: [],
  variants: [],
  sales: [],
  lines: [],
  payments: [],
  movements: [],
  closings: [],
  outboxPending: 0,
  unlocked: false,
  lock: { attempts: 0, until: 0 },
  adminUntil: null,
  adapterKind: adapter.kind,
  syncing: false,

  init: async () => {
    try {
      await ensureSeeded()
      let snapshot = await repo.loadSnapshot()
      if (adapter.kind === 'supabase') {
        const remote = await adapter.fetchAll().catch(() => null)
        if (remote && remote.products.length > 0 && snapshot.sales.length === 0) {
          await applyRemoteSnapshot(remote)
          snapshot = await repo.loadSnapshot()
        }
      }
      set({
        ...snapshot,
        ready: true,
        loadError: null,
        unlocked: localStorage.getItem(SESSION_KEY) === '1',
        lock: readLock(),
        adapterKind: adapter.kind,
      })
    } catch (error) {
      set({
        ready: true,
        loadError: error instanceof Error ? error.message : 'Erreur de chargement',
      })
    }
  },

  refresh: async () => {
    const snapshot = await repo.loadSnapshot()
    set(snapshot)

    // Local-first: the UI never waits on the network. When the cloud is
    // configured, the outbox drains as soon as data is persisted locally.
    const { adapterKind, outboxPending, syncing } = get()
    if (adapterKind === 'supabase' && outboxPending > 0 && !syncing) {
      void get()
        .syncNow()
        .catch(() => undefined)
    }
  },

  unlock: async (pin) => {
    let current = get().lock
    if (current.until > 0 && Date.now() > current.until) {
      // Keep the escalation history: the 10th failure earns the long lockout.
      current = {
        attempts: current.attempts >= 10 ? 4 : current.attempts,
        until: 0,
      }
      writeLock(current)
    }
    if (current.until > Date.now()) return false

    const valid = await adapter.verifyPin(pin)
    if (valid) {
      try {
        localStorage.setItem(SESSION_KEY, '1')
      } catch {
        // ignore storage errors
      }
      set({ unlocked: true, lock: { attempts: 0, until: 0 } })
      writeLock({ attempts: 0, until: 0 })
      if (adapter.kind === 'supabase') {
        const remote = await adapter.fetchAll().catch(() => null)
        if (remote) {
          const local = await repo.loadSnapshot()
          if (local.sales.length === 0 && remote.products.length > 0) {
            await applyRemoteSnapshot(remote)
            await get().refresh()
          }
        }
      }
      return true
    }

    const attempts = current.attempts + 1
    const until = attempts >= 10 ? Date.now() + 5 * 60_000 : attempts >= 5 ? Date.now() + 30_000 : 0
    const next = { attempts, until }
    set({ lock: next })
    writeLock(next)
    return false
  },

  lockNow: () => {
    try {
      localStorage.removeItem(SESSION_KEY)
    } catch {
      // ignore
    }
    set({ unlocked: false, adminUntil: null })
  },

  unlockAdmin: async (pin) => {
    const valid = await adapter.verifyPin(pin)
    if (valid) {
      set({ adminUntil: Date.now() + 5 * 60_000 })
      return true
    }
    return false
  },

  lockAdmin: () => set({ adminUntil: null }),

  isAdmin: () => {
    const until = get().adminUntil
    return until != null && until > Date.now()
  },

  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch }
    set({ settings: next })
    await repo.saveSettings(next)
  },

  createSale: async (input) => {
    const id = await repo.createSale(input, get().settings)
    await get().refresh()
    return id
  },

  addPayment: async (saleId, amountDa, kind, note = null) => {
    await repo.addPayment(saleId, amountDa, kind, get().settings, note)
    await get().refresh()
  },

  addMovement: async (input) => {
    await repo.addMovement(input, get().settings)
    await get().refresh()
  },

  cancelSale: async (saleId, refundDa, note) => {
    await repo.cancelSale(saleId, refundDa, note, get().settings)
    await get().refresh()
  },

  updateSale: async (saleId, patch) => {
    await repo.updateSale(saleId, patch)
    await get().refresh()
  },

  setLineCost: async (lineId, costDa) => {
    await repo.setLineCost(lineId, costDa)
    await get().refresh()
  },

  updateLine: async (lineId, patch) => {
    await repo.updateLine(lineId, patch)
    await get().refresh()
  },

  closeDay: async (input) => {
    await repo.addClosing(input)
    await get().refresh()
  },

  saveProduct: async (product, variants) => {
    await repo.saveProduct(product, variants)
    await get().refresh()
  },

  deleteProduct: async (productId) => {
    await repo.deleteProduct(productId)
    await get().refresh()
  },

  syncNow: async () => {
    if (get().syncing) return
    set({ syncing: true })
    const db = await getDb()
    const items = (await db.getAll('outbox')).filter((item) => item.syncedAt == null)
    try {
      await adapter.pushOutbox(items)
      await repo.markOutboxSynced(items.map((item) => item.id))
      set({ syncing: false })
      await get().refresh()
    } catch (error) {
      await repo.markOutboxFailed(
        items.map((item) => item.id),
        error instanceof Error ? error.message : 'Sync failed',
      )
      set({ syncing: false })
      await get().refresh()
      throw error
    }
  },

  exportBackup: () => repo.exportBackup(),

  importBackup: async (raw) => {
    await repo.importBackup(raw)
    await get().refresh()
  },
  resetData: async () => {
    await repo.resetEverything(get().settings)
    await get().refresh()
  },
}))
