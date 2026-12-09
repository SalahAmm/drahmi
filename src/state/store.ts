import { create } from 'zustand'

import {
  adapter,
  isOfflineUnlockError,
  type ChangePinResult,
  type RemoteSnapshot,
} from '@/data/adapter'
import { getDb, SETTINGS_KEY } from '@/data/db'
import {
  clearPinVerifier,
  hasPinVerifier,
  storePinVerifier,
  verifyPinLocally,
} from '@/data/pin-verifier'
import * as repo from '@/data/repo'
import type { Snapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { ensureSeeded, mergeCatalogue } from '@/data/seed-runner'
import { syncVendeurCatalogue } from '@/data/vendeur-catalogue'
import { categoriesAreDefault } from '@/domain/categories'
import { isVendeur } from '@/lib/role'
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
/** How long the admin gate stays open once the code has been proven. */
const ADMIN_WINDOW_MS = 5 * 60_000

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

/** How the PIN was accepted; a rejection never unlocks anything. */
type UnlockOutcome = 'online' | 'local'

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
    settings.onboarded === DEFAULT_SETTINGS.onboarded &&
    categoriesAreDefault(settings.categories)
  )
}

function canAutoImportRemote(snapshot: Snapshot): boolean {
  return (
    snapshot.outboxPending === 0 &&
    snapshot.sales.length === 0 &&
    // `remoteImportedAt` is stamped on every imported snapshot: a device that
    // already pulled once must never pull again just because the cloud settings
    // still look untouched (e.g. a shop that kept every default).
    !snapshot.settings.remoteImportedAt &&
    settingsUntouched(snapshot.settings)
  )
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * A vendeur device starts with no catalogue at all: the only prices it may ever
 * show are the owner's, delivered by the `linked_catalogue()` mirror. Seeding
 * the bundled catalogue here would let the employee sell at a stale price, and
 * queueing it would create catalogue rows in the linked shop.
 */
async function initVendeurDevice(): Promise<void> {
  const db = await getDb()
  const existing = await db.get('settings', SETTINGS_KEY)
  if (existing) return
  const preferred = import.meta.env.VITE_DEFAULT_LANGUAGE
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    ...(preferred === 'ar' || preferred === 'fr' ? { language: preferred } : {}),
  }
  await db.put('settings', settings, SETTINGS_KEY)
}

function applyRemoteSnapshot(remote: RemoteSnapshot): Promise<void> {
  // requeue: false — this data comes from the cloud; echoing it back into the
  // outbox would push every remote row again after each pull.
  // `remoteImportedAt` is a purely local marker: it records the import so the
  // same snapshot is never pulled twice (it is never serialized to the cloud).
  const settings = { ...remote.settings, remoteImportedAt: new Date().toISOString() }
  return repo.importBackup(JSON.stringify({ app: 'drahmi', ...remote, settings }), {
    requeue: false,
  })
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
    if (hasPinVerifier()) {
      // Local-first: the stored verifier is authoritative. A wrong code is
      // rejected immediately without a network call (a dead network must not
      // slow the keypad, a rate-limited cloud must not lock the operator out),
      // and a right one opens the shop without waiting for the cloud.
      if (!(await verifyPinLocally(pin))) return null
      // Fire-and-forget: this refreshes the stored cloud session so the outbox
      // can drain, but nothing about the unlock waits on it.
      void adapter.verifyPin(pin).catch(() => undefined)
      return 'local'
    }

    try {
      return (await adapter.verifyPin(pin)) ? 'online' : null
    } catch (error) {
      if (!isOfflineUnlockError(error)) return null
      // The cloud is unreachable. Only the verifier created by a previous
      // online unlock may accept the PIN — never the mere existence of a
      // session.
      return (await verifyPinLocally(pin)) ? 'local' : null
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

  /**
   * Marks the store unlocked. Deliberately synchronous: opening the shop never
   * waits on storage, crypto or the network.
   */
  const markUnlocked = (): void => {
    try {
      localStorage.setItem(SESSION_KEY, '1')
    } catch {
      // ignore storage errors
    }
    set({ unlocked: true, lock: { attempts: 0, until: 0 } })
    writeLock({ attempts: 0, until: 0 })
  }

  const grantAdmin = (): void => {
    const lock = { attempts: 0, until: 0 }
    set({ adminUntil: Date.now() + ADMIN_WINDOW_MS, lock })
    writeLock(lock)
  }

  /**
   * The cloud work that follows a successful unlock. Kept out of the
   * synchronous path: a local-first opening runs it in the background, while
   * the very first online unlock awaits it so a pristine device has its cloud
   * snapshot before the shop opens.
   */
  const postUnlock = async (pin: string): Promise<void> => {
    // Only a code the cloud accepted may create the offline verifier. An
    // existing one already proves the code, and PBKDF2 is deliberately slow:
    // re-deriving it on every opening would tax the instant unlock for nothing.
    if (!hasPinVerifier()) {
      const stored = await storePinVerifier(pin)
      if (!stored) clearPinVerifier()
    }

    // A vendeur device never imports a cloud snapshot and never merges the
    // bundled catalogue: its catalogue is the owner's mirror, and the bundled
    // catalogue carries a seeded catalogue that would end up in the linked
    // shop's outbox. Owner imports stay scoped by shop_id anyway (the adapter
    // filters every read by the session uid — see `SupabaseAdapter.fetchTable`).
    if (!isVendeur()) {
      try {
        // A fresh phone has no cloud session during `init`, so the first online
        // unlock is the safe moment to import a pristine device's cloud snapshot.
        // `remoteImportedAt` then keeps a later unlock from pulling it again.
        const snapshot = await repo.loadSnapshot()
        if (canAutoImportRemote(snapshot)) {
          const remote = await adapter.fetchAll().catch(() => null)
          if (remote) {
            // The shop is already interactive during a local-first unlock: the
            // operator may have completed onboarding or recorded a sale while the
            // cloud was answering. Never import over a local write made during the
            // pull: re-check the guard on a fresh snapshot.
            const fresh = await repo.loadSnapshot()
            if (canAutoImportRemote(fresh)) {
              if (remote.products.length > 0) {
                await applyRemoteSnapshot(remote)
                // The cloud catalogue may predate the bundled one: completing the
                // device here keeps the first online unlock consistent with `init`.
                await mergeCatalogue()
                await reload()
              } else {
                // An empty cloud is still an answer: stamp it so a catalogue-only
                // shop does not pull all eight tables again on every unlock.
                await repo.markRemoteImported()
                await reload()
              }
            }
          }
        }
      } catch {
        // The shop is already open. A failed post-unlock refresh is retried by
        // the next `init`/`refresh`; it must never turn a valid unlock into a
        // failure.
      }
    }

    // A catalogue merge done while the app was locked waits for this moment:
    // the cloud session is proven, so pending rows can finally be pushed.
    if (adapter.kind === 'supabase' && get().outboxPending > 0) {
      void get()
        .syncNow()
        .catch(() => undefined)
    }

    // The linked shop has no bundled catalogue: the owner's mirror is its only
    // source, and that mirror needs the session this unlock just proved. The
    // shop is already interactive (markUnlocked ran first), so this only fills
    // the grid a moment later.
    if (isVendeur()) {
      const result = await syncVendeurCatalogue({ force: true }).catch(() => 'offline' as const)
      if (result === 'updated') await reload()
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
        if (isVendeur()) {
          // Linked shop: no bundled seeding, no cloud snapshot import, no
          // catalogue merge. The catalogue comes from the owner, and only from
          // him — the prices must be the ones he set, never a placeholder.
          await initVendeurDevice()
          const snapshot = await repo.loadSnapshot()
          set({
            ...snapshot,
            ready: true,
            loadError: null,
            unlocked: localStorage.getItem(SESSION_KEY) === '1',
            lock: readLock(),
            adapterKind: adapter.kind,
            syncError: null,
          })
          // Never blocks the start: a slow or dead network only leaves the
          // "catalogue en cours de chargement" state on the sell screen.
          void syncVendeurCatalogue({ force: true })
            .then((result) => {
              if (result === 'updated') void get().refresh()
            })
            .catch(() => undefined)
          if (get().unlocked) autoSync()
          return
        }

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
      // Session, unlock flag and lock reset land before any cloud work: the
      // keypad answers instantly even with a slow or dead network.
      markUnlocked()
      if (outcome === 'online') {
        // First-ever successful unlock: a pristine device imports its cloud
        // snapshot once, before the shop opens.
        await postUnlock(pin)
      } else {
        // The verifier already proved the code: the one-time import and the
        // session refresh run in the background.
        void postUnlock(pin)
      }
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

      if (hasPinVerifier()) {
        // Local-first admin gate: the stored verifier already proves the code.
        // Deliberately no network, no session write, no import and no PBKDF2
        // re-store — opening settings must stay instant and work offline.
        if (!(await verifyPinLocally(pin))) {
          registerFailure(current)
          return false
        }
        grantAdmin()
        return true
      }

      const outcome = await checkPin(pin)
      if (!outcome) {
        registerFailure(current)
        return false
      }
      markUnlocked()
      // First online admin unlock on this device: this is the trusted moment to
      // create the offline verifier and import a pristine cloud snapshot.
      await postUnlock(pin)
      grantAdmin()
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
