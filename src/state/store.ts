import { create } from 'zustand'

import {
  adapter,
  isOfflineUnlockError,
  type ChangePinResult,
  type RemoteSnapshot,
} from '@/data/adapter'
import { getDb } from '@/data/db'
import { clearPinVerifier, storePinVerifier, verifyPinLocally } from '@/data/pin-verifier'
import * as repo from '@/data/repo'
import type { Snapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { ensureSeeded, mergeCatalogue } from '@/data/seed-runner'
import type {
  Closing,
  Movement,
  MovementCategory,
  NewSaleInput,
  OutboxItem,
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

/**
 * Failed outbox rows are retried by the next refresh, but a persistent failure
 * (bad row, Postgres constraint) must not hammer the network on every local
 * write. Retries are throttled to one attempt per window.
 */
const AUTO_SYNC_COOLDOWN_MS = 15_000
let lastAutoSyncAt = 0

interface LockState {
  attempts: number
  until: number
}

type UnlockOutcome = 'online' | 'offline'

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

function normalizeLock(lock: LockState): LockState {
  if (lock.until <= 0 || Date.now() <= lock.until) return lock
  // Keep the escalation history: the 10th failure earns the long lockout.
  return { attempts: lock.attempts >= 10 ? 4 : lock.attempts, until: 0 }
}

function nextFailureLock(lock: LockState): LockState {
  const attempts = lock.attempts + 1
  const until = attempts >= 10 ? Date.now() + 5 * 60_000 : attempts >= 5 ? Date.now() + 30_000 : 0
  return { attempts, until }
}

/**
 * Automatic reconciliation is only allowed on a device that was never used:
 * no pending outbox row (nothing local is waiting to reach the cloud), no local
 * sale, and every operator-editable setting still at its default. Anything
 * else means local data is authoritative — pushing the outbox or restoring a
 * backup must never be silently overwritten by a pull. The explicit escape
 * hatch is `restoreFromCloud()`, confirmed by the operator in the UI.
 */
function settingsUntouched(settings: Settings): boolean {
  return (
    settings.shopName === DEFAULT_SETTINGS.shopName &&
    settings.language === DEFAULT_SETTINGS.language &&
    settings.theme === DEFAULT_SETTINGS.theme &&
    settings.currency === DEFAULT_SETTINGS.currency &&
    settings.dayStartHour === DEFAULT_SETTINGS.dayStartHour &&
    settings.floatDa === DEFAULT_SETTINGS.floatDa &&
    settings.onboarded === DEFAULT_SETTINGS.onboarded
  )
}

function canAutoImportRemote(snapshot: Snapshot): boolean {
  return (
    snapshot.outboxPending === 0 &&
    snapshot.sales.length === 0 &&
    settingsUntouched(snapshot.settings)
  )
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function applyRemoteSnapshot(remote: RemoteSnapshot): Promise<void> {
  // requeue: false — this data comes from the cloud; echoing it back into the
  // outbox would push every remote row again after each pull.
  return repo.importBackup(JSON.stringify({ app: 'drahmi', ...remote }), { requeue: false })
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
  /** ISO timestamp of the last row the cloud acknowledged, if any. */
  lastSyncedAt: string | null
  /** Last sync error, shown by the UI; null when the last push fully succeeded. */
  syncError: string | null
  unlocked: boolean
  lock: LockState
  adminUntil: number | null
  adapterKind: 'local' | 'supabase'
  syncing: boolean

  init: () => Promise<void>
  refresh: () => Promise<void>
  unlock: (pin: string) => Promise<boolean>
  changePin: (currentPin: string, newPin: string) => Promise<ChangePinResult>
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
  /** Deletes a mistaken sale from the totals and the drawer, traceably. */
  voidMistakenSale: (saleId: string) => Promise<void>
  /** Puts a sale deleted by mistake back into the totals and the drawer. */
  restoreVoidedSale: (saleId: string) => Promise<void>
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
  /**
   * Destructive recovery: wipes local data and imports the cloud snapshot.
   * The caller must have asked the operator to confirm (no confirmation is
   * done here, this is the store primitive).
   */
  restoreFromCloud: () => Promise<boolean>
  exportBackup: () => Promise<string>
  importBackup: (raw: string) => Promise<void>
  resetData: () => Promise<void>
}

export const useAppStore = create<AppState>()((set, get) => {
  const reload = async (): Promise<Snapshot> => {
    const snapshot = await repo.loadSnapshot()
    set(snapshot)
    return snapshot
  }

  const autoSync = (): void => {
    // Local-first: the UI never waits on the network. When the cloud is
    // configured, pending rows drain after they are persisted locally.
    const { adapterKind, outboxPending, syncing } = get()
    if (adapterKind !== 'supabase' || outboxPending === 0 || syncing) return
    if (Date.now() - lastAutoSyncAt < AUTO_SYNC_COOLDOWN_MS) return
    lastAutoSyncAt = Date.now()
    void get()
      .syncNow()
      .catch(() => undefined)
  }

  /** How the PIN was accepted; a rejection never unlocks anything. */
  const checkPin = async (pin: string): Promise<UnlockOutcome | null> => {
    try {
      return (await adapter.verifyPin(pin)) ? 'online' : null
    } catch (error) {
      if (!isOfflineUnlockError(error)) return null
      // The cloud is unreachable. Only the verifier created by a previous
      // online unlock may accept the PIN — never the mere existence of a
      // session.
      return (await verifyPinLocally(pin)) ? 'offline' : null
    }
  }

  /** Honours an active lockout without even touching the PIN. */
  const beginAttempt = (): LockState | null => {
    const normalized = normalizeLock(get().lock)
    if (normalized !== get().lock) {
      set({ lock: normalized })
      writeLock(normalized)
    }
    return normalized.until > Date.now() ? null : normalized
  }

  const registerFailure = (current: LockState): void => {
    const next = nextFailureLock(current)
    set({ lock: next })
    writeLock(next)
  }

  const acceptPin = async (pin: string, outcome: UnlockOutcome): Promise<void> => {
    try {
      localStorage.setItem(SESSION_KEY, '1')
    } catch {
      // ignore storage errors
    }
    set({ unlocked: true, lock: { attempts: 0, until: 0 } })
    writeLock({ attempts: 0, until: 0 })
    if (outcome === 'online' && adapter.kind === 'supabase') {
      // Only a code the cloud just accepted may create or replace the offline
      // verifier, so a PIN changed online invalidates the previous one.
      const stored = await storePinVerifier(pin)
      if (!stored) clearPinVerifier()

      // A fresh phone has no cloud session during `init`, so the first online
      // unlock is the safe moment to import a pristine device's cloud snapshot.
      // The same guard as `init` applies: never overwrite local writes.
      const snapshot = await repo.loadSnapshot()
      if (canAutoImportRemote(snapshot)) {
        const remote = await adapter.fetchAll().catch(() => null)
        if (remote && remote.products.length > 0) {
          await applyRemoteSnapshot(remote)
          // The cloud catalogue may predate the bundled one: completing the
          // device here keeps the first online unlock consistent with `init`.
          await mergeCatalogue()
          await reload()
        }
      }
    }
    // A catalogue merge done while the app was locked waits for this moment:
    // the cloud session is proven, so pending rows can finally be pushed.
    if (outcome === 'online' && adapter.kind === 'supabase' && get().outboxPending > 0) {
      void get()
        .syncNow()
        .catch(() => undefined)
    }
  }

  return {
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
    lastSyncedAt: null,
    syncError: null,
    unlocked: false,
    lock: { attempts: 0, until: 0 },
    adminUntil: null,
    adapterKind: adapter.kind,
    syncing: false,

    init: async () => {
      try {
        await ensureSeeded()
        let snapshot = await repo.loadSnapshot()
        if (adapter.kind === 'supabase' && canAutoImportRemote(snapshot)) {
          const remote = await adapter.fetchAll().catch(() => null)
          if (remote && remote.products.length > 0) {
            await applyRemoteSnapshot(remote)
            snapshot = await repo.loadSnapshot()
          }
        }
        // Deliver the models added to the bundled catalogue since this device
        // was seeded. Runs after the import gate so a cloud catalogue that
        // predates the bundled one is completed too, not just a local seed.
        // Local-first: rows land in IndexedDB now, the outbox sends them later.
        if ((await mergeCatalogue()) > 0) {
          snapshot = await repo.loadSnapshot()
        }
        set({
          ...snapshot,
          ready: true,
          loadError: null,
          unlocked: localStorage.getItem(SESSION_KEY) === '1',
          lock: readLock(),
          adapterKind: adapter.kind,
          syncError: null,
        })
        // A merge may have queued catalogue rows; drain them once the operator
        // is already inside the app (a locked start syncs right after unlock).
        if (get().unlocked) autoSync()
      } catch (error) {
        set({
          ready: true,
          loadError: error instanceof Error ? error.message : 'Erreur de chargement',
        })
      }
    },

    refresh: async () => {
      await reload()
      autoSync()
    },

    unlock: async (pin) => {
      const current = beginAttempt()
      if (!current) return false

      const outcome = await checkPin(pin)
      if (!outcome) {
        registerFailure(current)
        return false
      }
      await acceptPin(pin, outcome)
      return true
    },

    changePin: async (currentPin, newPin) => {
      const result = await adapter.changePin(currentPin, newPin)
      if (!result.ok) return result
      // The server now accepts the new code; keep offline unlock in sync.
      const stored = await storePinVerifier(newPin)
      if (!stored) clearPinVerifier()
      set({ lock: { attempts: 0, until: 0 } })
      writeLock({ attempts: 0, until: 0 })
      return result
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
      // The admin gate guards the same secret as the lock screen: share the
      // lockout so neither gate can be used to brute-force the code.
      const current = beginAttempt()
      if (!current) return false

      const outcome = await checkPin(pin)
      if (!outcome) {
        registerFailure(current)
        return false
      }
      await acceptPin(pin, outcome)
      set({ adminUntil: Date.now() + 5 * 60_000 })
      return true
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

    voidMistakenSale: async (saleId) => {
      await repo.voidMistakenSale(saleId)
      await get().refresh()
    },

    restoreVoidedSale: async (saleId) => {
      await repo.restoreVoidedSale(saleId)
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
      let pending: OutboxItem[] = []
      try {
        const db = await getDb()
        pending = (await db.getAll('outbox')).filter((item) => item.syncedAt == null)
        const result = await adapter.pushOutbox(pending)
        // Only rows the cloud acknowledged are marked done; failed rows keep
        // `syncedAt = null` so a later refresh/online event retries them.
        await repo.markOutboxSynced(result.syncedIds)
        await repo.markOutboxFailures(result.failures)
        set({ syncError: result.failures[0]?.error ?? null })
      } catch (error) {
        // Defensive: adapters report failures per item instead of throwing, but
        // a crash must not leave rows stuck forever.
        const message = errorMessage(error, 'Synchronisation impossible')
        if (pending.length > 0) {
          await repo.markOutboxFailed(
            pending.map((item) => item.id),
            message,
          )
        }
        set({ syncError: message })
      }
      set({ syncing: false })
      try {
        // The pushed rows are already in memory; do not reload every table
        // after each upload. Only the lightweight queue state changed.
        const meta = await repo.loadOutboxMeta()
        set(meta)
      } catch {
        // Keep the last known state; the next refresh will reload.
      }
    },

    restoreFromCloud: async () => {
      set({ syncError: null })
      const remote = await adapter.fetchAll().catch(() => null)
      if (!remote || remote.products.length === 0) {
        set({ syncError: 'Aucune copie cloud disponible' })
        return false
      }
      try {
        // Explicit, destructive restore: unsent local rows are discarded with
        // everything else. The caller (UI) must have asked for confirmation.
        await applyRemoteSnapshot(remote)
        await reload()
        return true
      } catch (error) {
        set({ syncError: errorMessage(error, 'Restauration impossible') })
        return false
      }
    },

    exportBackup: () => repo.exportBackup(),

    importBackup: async (raw) => {
      await repo.importBackup(raw)
      await get().refresh()
    },
    resetData: async () => {
      await repo.resetEverything(get().settings)
      // A destructive reset drops device-trusted auth material: the next
      // unlock must be confirmed online before offline unlock is available.
      clearPinVerifier()
      await get().refresh()
    },
  }
})
