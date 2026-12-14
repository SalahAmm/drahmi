import { create } from 'zustand'

import { adapter, type ChangePinResult, type PinVerdict, type RemoteSnapshot } from '@/data/adapter'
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
import { loadLinkedStock, syncLinkedStock } from '@/data/stock-link'
import { syncVendeurCatalogue } from '@/data/vendeur-catalogue'
import { categoriesAreDefault } from '@/domain/categories'
import { isVendeur } from '@/lib/role'
import { clearStockSource } from '@/lib/stock-source'
import { useLinkedShopStore } from '@/state/linked-shop'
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
  StockCountScope,
  StockId,
  StockMovement,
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
/** Size of the queue at the last attempted push: new work bypasses the cooldown. */
let lastAttemptPending = 0
/** One pending retry: failed rows must not wait for the next user gesture. */
let syncRetryTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Test hook: forgets the cooldown and any scheduled retry, so a suite can start
 * from a clean scheduler. Never called by the application.
 */
export function resetAutoSyncState(): void {
  lastAutoSyncAt = 0
  lastAttemptPending = 0
  if (syncRetryTimer !== null) {
    clearTimeout(syncRetryTimer)
    syncRetryTimer = null
  }
}

interface LockState {
  attempts: number
  until: number
}

/** How the PIN was accepted; a rejection never unlocks anything. */
type UnlockOutcome = 'online' | 'local'

/**
 * Internal result of a PIN check. `unavailable` is not a wrong code: the cloud
 * gave no verdict, so it must never be counted as a failed attempt.
 */
type PinCheck = UnlockOutcome | 'wrong' | 'unavailable'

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
    // A local stock ledger would be wiped by an import that replaces the whole
    // database: treat it as local data, exactly like a sale.
    snapshot.stockMovements.length === 0 &&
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

/**
 * Operator-facing explanation of the last unlock outcome, read by the lock
 * screen:
 * - `network`: the code could not be checked — this device has no trusted
 *   verifier yet (or the cloud refused to judge it) and the cloud is
 *   unreachable. No failed attempt is counted.
 * - `changed`: the cloud refused a code this device still accepted locally, so
 *   the code was rotated elsewhere; the stale verifier has been dropped.
 */
export type AuthNotice = 'network' | 'changed'

/** What `countStock` needs: the quantity really on the shelf of one reserve. */
export interface CountStockInput {
  variantId: string
  stockId: StockId
  countedQty: number
  note?: string | null
  /** ADR 0014: shelf pieces or pending orders. Omitted = variant default. */
  countScope?: StockCountScope
}

/** What `receiveStock` needs: a positive quantity entering one reserve. */
export interface ReceiveStockInput {
  variantId: string
  stockId: StockId
  qty: number
  note?: string | null
}

/** What `moveStock` needs: a positive quantity leaving one reserve for the other. */
export interface MoveStockInput {
  variantId: string
  fromStockId: StockId
  toStockId: StockId
  qty: number
  note?: string | null
}

/** What `removeStock` needs: a positive quantity leaving a shelf (damage, loss). */
export interface RemoveStockInput {
  variantId: string
  stockId: StockId
  qty: number
  note?: string | null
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
  /** The device's own stock ledger. Quantities are the sum of these rows. */
  stockMovements: StockMovement[]
  /**
   * Read-only mirror of the linked shop's ledger. Derived cache: never queued,
   * never written back to that shop and never part of a backup.
   */
  linkedStock: StockMovement[]
  /** ISO timestamp of the last mirror refresh; null while never synced. */
  stockSyncedAt: string | null
  outboxPending: number
  /** ISO timestamp of the last row the cloud acknowledged, if any. */
  lastSyncedAt: string | null
  /** Last sync error, shown by the UI; null when the last push fully succeeded. */
  syncError: string | null
  unlocked: boolean
  lock: LockState
  /** Why the last unlock did not simply open the shop; null after a success. */
  authNotice: AuthNotice | null
  adminUntil: number | null
  adapterKind: 'local' | 'supabase'
  syncing: boolean

  init: () => Promise<void>
  refresh: () => Promise<void>
  unlock: (pin: string) => Promise<boolean>
  changePin: (currentPin: string, newPin: string) => Promise<ChangePinResult>
  /**
   * Owner-initiated change of the linked shop's employee code. Deliberately
   * inert on this device: the employee unlocks elsewhere, so the owner's
   * verifier, session, lock and `authNotice` must not move.
   */
  changeLinkedPin: (currentPin: string, newPin: string) => Promise<ChangePinResult>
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
  /**
   * Marks an order delivered and releases its pending bed from the stock in one
   * local transaction. Idempotent: an already delivered sale writes nothing.
   */
  markSaleDelivered: (saleId: string) => Promise<void>
  updateSale: (saleId: string, patch: Partial<Sale>) => Promise<void>
  setLineCost: (lineId: string, costDa: number | null) => Promise<void>
  updateLine: (
    lineId: string,
    patch: Partial<
      Pick<
        SaleLine,
        | 'sizeLabel'
        | 'unitPriceDa'
        | 'costDa'
        | 'qty'
        | 'discountDa'
        | 'variantId'
        | 'optionFamily'
        | 'optionFamilyAr'
        | 'optionLabel'
        | 'optionLabelAr'
        | 'optionHex'
        | 'saleNature'
        | 'lineNote'
      >
    >,
    options?: repo.UpdateLineOptions,
  ) => Promise<void>
  closeDay: (input: {
    businessDate: string
    countedDa: number
    expectedDa: number
    note: string | null
  }) => Promise<void>
  saveProduct: (product: Product, variants: Variant[]) => Promise<void>
  deleteProduct: (productId: string) => Promise<void>
  /** Counts a reserve: records the gap between the shelf and the ledger. */
  countStock: (input: CountStockInput) => Promise<StockMovement>
  /** Receives goods into a reserve; always a delta, never a baseline. */
  receiveStock: (input: ReceiveStockInput) => Promise<StockMovement>
  /** Moves pieces between both reserves; both cells must be counted. */
  moveStock: (input: MoveStockInput) => Promise<StockMovement>
  /** Takes counted shelf pieces out (damage, loss, supplier return). */
  removeStock: (input: RemoveStockInput) => Promise<StockMovement>
  /** Undoes the last manual stock action of a variant; null when there is none. */
  undoStock: (movementId: string) => Promise<StockMovement | null>
  /** Writes the missing stock impact of a sold line; null when already there. */
  backfillImpact: (input: { saleLineId: string; stockId: StockId }) => Promise<StockMovement | null>
  /**
   * Refreshes the read-only mirror of the linked shop's stock.
   *
   * Local-first: the screen renders the current mirror and calls this after the
   * first paint. It never throws, and the employee's app never mirrors anything
   * (the shared stock belongs to the owner).
   */
  syncStock: (options?: { force?: boolean }) => Promise<void>
  syncNow: () => Promise<void>
  /**
   * Pushes a pending queue immediately, ignoring the auto-sync cooldown. Wired
   * to the `online` event and to the return to the foreground: the operator must
   * never have to relaunch the app to upload a sale.
   */
  flushNow: () => Promise<void>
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

/** Simple selector for the lock screen: it renders `authNotice` when set. */
export const selectAuthNotice = (state: AppState): AuthNotice | null => state.authNotice

export const useAppStore = create<AppState>()((set, get) => {
  const reload = async (): Promise<Snapshot> => {
    const snapshot = await repo.loadSnapshot()
    // `linkedStock` is not part of the snapshot (it is a derived mirror, not a
    // cloud table): the shallow `set` keeps the current mirror in place.
    set(snapshot)
    return snapshot
  }

  const scheduleSyncRetry = (): void => {
    if (syncRetryTimer !== null) return
    syncRetryTimer = setTimeout(() => {
      syncRetryTimer = null
      autoSync(true)
    }, AUTO_SYNC_COOLDOWN_MS)
  }

  const autoSync = (force = false): void => {
    // Local-first: the UI never waits on the network. When the cloud is
    // configured, pending rows drain after they are persisted locally.
    const { adapterKind, outboxPending, syncing } = get()
    if (adapterKind !== 'supabase' || outboxPending === 0 || syncing) return
    // A cooldown protects a *failing* queue from hammering the network on every
    // keystroke. It must never swallow new work: when the queue grew since the
    // last attempt, the rows are brand new and deserve an immediate push.
    const grew = outboxPending > lastAttemptPending
    if (!force && !grew && Date.now() - lastAutoSyncAt < AUTO_SYNC_COOLDOWN_MS) return
    lastAutoSyncAt = Date.now()
    lastAttemptPending = outboxPending
    if (syncRetryTimer !== null) {
      clearTimeout(syncRetryTimer)
      syncRetryTimer = null
    }
    void get()
      .syncNow()
      .catch(() => undefined)
  }

  /**
   * Asks the cloud to judge the PIN in three states. `verifyPinDetail` is
   * optional: adapters that only implement the historical boolean (the local
   * dev adapter, test doubles) still work — `false` is a refusal, while a
   * thrown offline error means "no answer", never "wrong code".
   */
  const cloudVerdict = async (pin: string): Promise<PinVerdict> => {
    if (adapter.verifyPinDetail) {
      try {
        return await adapter.verifyPinDetail(pin)
      } catch {
        // The contract promises a verdict, never a throw; a broken adapter
        // must still fail closed without counting a failed attempt.
        return 'unavailable'
      }
    }
    try {
      return (await adapter.verifyPin(pin)) ? 'accepted' : 'rejected'
    } catch {
      // `OfflineUnlockError` (offline, timeout, 5xx, 408, 200 without a usable
      // session) — or any other transport failure: the cloud did not judge it.
      return 'unavailable'
    }
  }

  /** First unlock of a device without a verifier: only the cloud can prove it. */
  const checkPinOnline = async (pin: string): Promise<PinCheck> => {
    const verdict = await cloudVerdict(pin)
    if (verdict === 'accepted') return 'online'
    if (verdict === 'rejected') return 'wrong'
    return 'unavailable'
  }

  /**
   * The stored verifier refused the code, but it may be stale: another device
   * changed the code. One cloud check proves the entered code and lets this
   * device adopt it — without this, the new code would be refused forever
   * while the old one kept opening the shop.
   */
  const adoptRotatedPin = async (pin: string): Promise<PinCheck> => {
    const verdict = await cloudVerdict(pin)
    if (verdict === 'accepted') {
      // The server now accepts this code: rewrite the device verifier so the
      // next opening works offline again. A failed write must not leave a
      // stale verifier that refuses the current code.
      const stored = await storePinVerifier(pin)
      if (!stored) clearPinVerifier()
      return 'online'
    }
    if (verdict === 'rejected') return 'wrong'
    return 'unavailable'
  }

  /**
   * A code the local verifier accepted is checked by the cloud in the
   * background. An explicit refusal means the code was rotated elsewhere: drop
   * the stale verifier and tell the operator. `unavailable` is ignored — a dead
   * cloud must never invalidate a working verifier.
   */
  const watchForRotatedPin = (pin: string): void => {
    void cloudVerdict(pin)
      .then((verdict) => {
        if (verdict !== 'rejected') return
        clearPinVerifier()
        set({ authNotice: 'changed' })
      })
      .catch(() => undefined)
  }

  /**
   * Resolves the PIN, local-first when a verifier exists.
   *
   * - The verifier accepts: open immediately (`local`); the cloud is asked in
   *   the background to refresh the session and detect a rotation.
   * - The verifier refuses: the cloud is asked once, because the code may have
   *   rotated; an accepted code rewrites the verifier (`online`).
   * - No verifier: the first unlock of this device must be proven online.
   *
   * `wrong` is a real rejection; `unavailable` means the cloud never answered
   * and must not count as a failed attempt.
   */
  const checkPin = async (pin: string): Promise<PinCheck> => {
    if (!hasPinVerifier()) return checkPinOnline(pin)

    // Local-first: the stored verifier decides in a few milliseconds and never
    // waits on the network (a dead network must not slow the keypad, a
    // rate-limited cloud must not lock the operator out).
    if (!(await verifyPinLocally(pin))) return adoptRotatedPin(pin)

    // Fire-and-forget: this refreshes the stored cloud session and detects a
    // code changed on another device, but nothing about the unlock waits on it.
    watchForRotatedPin(pin)
    return 'local'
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
    set({ unlocked: true, lock: { attempts: 0, until: 0 }, authNotice: null })
    writeLock({ attempts: 0, until: 0 })
  }

  const grantAdmin = (): void => {
    const lock = { attempts: 0, until: 0 }
    set({ adminUntil: Date.now() + ADMIN_WINDOW_MS, lock, authNotice: null })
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
                // The import replaced every table, the linked-shop mirror included.
                set({ linkedStock: [], stockSyncedAt: null })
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
    stockMovements: [],
    linkedStock: [],
    stockSyncedAt: null,
    outboxPending: 0,
    lastSyncedAt: null,
    syncError: null,
    unlocked: false,
    lock: { attempts: 0, until: 0 },
    authNotice: null,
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
        // The linked-shop mirror is a cache, not part of the snapshot: load it
        // so the Stock screen can render the last known quantities before any
        // network round-trip (local-first).
        const linkedStock = await loadLinkedStock()
        set({
          ...snapshot,
          linkedStock,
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
      if (outcome === 'wrong') {
        // A wrong code is a real answer: it replaces any network hint.
        set({ authNotice: null })
        registerFailure(current)
        return false
      }
      if (outcome === 'unavailable') {
        // The cloud could not answer (and this device has no trusted verifier
        // able to accept the code): fail closed, but do not punish the operator
        // for a dead network — no failed attempt, just an explanation.
        set({ authNotice: 'network' })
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

    changeLinkedPin: async (currentPin, newPin) => {
      // Optional on the interface: an adapter that cannot address a second shop
      // says so instead of pretending the employee's code changed.
      if (!adapter.changeLinkedPin) return { ok: false, reason: 'cloud_required' }
      return adapter.changeLinkedPin(currentPin, newPin)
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
        // re-store on this path — opening settings must stay instant and work
        // offline.
        if (await verifyPinLocally(pin)) {
          grantAdmin()
          return true
        }
        // The stored verifier refused the code: it may be stale after a code
        // change. One cloud check lets the new code open the gate too; an
        // unreachable cloud is not a failed attempt.
        const rotated = await adoptRotatedPin(pin)
        if (rotated === 'unavailable') {
          set({ authNotice: 'network' })
          return false
        }
        if (rotated === 'wrong') {
          registerFailure(current)
          return false
        }
        grantAdmin()
        return true
      }

      const outcome = await checkPinOnline(pin)
      if (outcome === 'unavailable') {
        set({ authNotice: 'network' })
        return false
      }
      if (outcome === 'wrong') {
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

    markSaleDelivered: async (saleId) => {
      await repo.deliverSale(saleId, { dayStartHour: get().settings.dayStartHour })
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

    updateLine: async (lineId, patch, options) => {
      // The repo dates any stock impact it creates with today's business day:
      // give it the shop's day boundary without making the UI pass it.
      await repo.updateLine(lineId, patch, {
        dayStartHour: get().settings.dayStartHour,
        ...options,
      })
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

    countStock: async (input) => {
      const movement = await repo.countStock(input, get().settings)
      await get().refresh()
      return movement
    },

    receiveStock: async (input) => {
      const movement = await repo.receiveStock(input, get().settings)
      await get().refresh()
      return movement
    },

    removeStock: async (input) => {
      const movement = await repo.removeStock(input, get().settings)
      await get().refresh()
      return movement
    },

    undoStock: async (movementId) => {
      const movement = await repo.undoStockMovement(movementId)
      if (movement) await get().refresh()
      return movement
    },

    backfillImpact: async (input) => {
      const movement = await repo.backfillStockImpact(input, get().settings)
      if (movement) await get().refresh()
      return movement
    },

    moveStock: async (input) => {
      const movement = await repo.moveStock(input, get().settings)
      await get().refresh()
      return movement
    },

    syncStock: async (options) => {
      // The employee's app never owns the shared stock, and the owner has no
      // mirror to read when no shop is linked: both are silent no-ops.
      if (isVendeur()) return
      const linkedId = useLinkedShopStore.getState().link?.id
      if (!linkedId) return
      try {
        const result = await syncLinkedStock(linkedId, options)
        // `offline` means the server was not reached: keep the previous mirror
        // and its honest timestamp. `unchanged` is a successful check, so the
        // freshness caption must move forward too.
        if (result === 'offline') return
        const linkedStock = result === 'updated' ? await loadLinkedStock() : get().linkedStock
        set({ linkedStock, stockSyncedAt: new Date().toISOString() })
      } catch {
        // A cache refresh must never surface an error: the screen keeps the
        // last mirror and the next call retries.
      }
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
      // Whatever is left is a failure or a dead network: retry on a short timer
      // instead of waiting for the next sale or an app restart.
      if (get().outboxPending > 0 && get().adapterKind === 'supabase') {
        scheduleSyncRetry()
      } else {
        lastAttemptPending = 0
      }
    },

    flushNow: async () => {
      const { adapterKind, outboxPending, syncing } = get()
      if (adapterKind !== 'supabase' || outboxPending === 0 || syncing) return
      await get().syncNow()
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
        // A cloud restore rebuilds every local table: the linked-shop mirror is
        // derived data and will be fetched again.
        set({ linkedStock: [], stockSyncedAt: null })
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
      // The restore replaced the whole database, `linkedStock` included: the
      // mirror is derived data and must be fetched again.
      set({ linkedStock: [], stockSyncedAt: null })
    },
    resetData: async () => {
      await repo.resetEverything(get().settings)
      // A destructive reset drops device-trusted auth material: the next
      // unlock must be confirmed online before offline unlock is available.
      clearPinVerifier()
      clearStockSource()
      await get().refresh()
      set({ linkedStock: [], stockSyncedAt: null })
    },
  }
})
