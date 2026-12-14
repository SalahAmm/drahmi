# src/state/

## Responsibility

The device's entire in-memory application state, and the only place a screen is allowed to
talk to persistence.

Three files, two independent zustand stores:

- `store.ts` — `useAppStore`: the operator's own shop (products, variants, sales, lines,
  payments, movements, closings, stock ledger), the settings, the sync/outbox counters, and the
  whole authentication surface (unlock, lockout, admin gate, PIN rotation, cloud restore).
- `hooks.ts` — read-only projections over that store (`useSaleViews`, `usePeriodMetrics`,
  `useTopEntries`, `useStockIndex`, `useBedOrders`). Pure derivation; never writes, never reads
  IndexedDB.
- `linked-shop.ts` — `useLinkedShopStore`: the read-only mirror of the second shop ("Boutique 2"),
  deliberately a separate store so nothing from that shop can reach the owner's IndexedDB or
  outbox.

Everything here is client-side: no JSX, no Tailwind, no copy. Money stays integer DA (values
come from the repository/domain untouched).

## Design

**Store as a facade over `src/data/repo`.** Every mutating action is a thin, typed wrapper:
call the matching `repo.*` function (which writes IndexedDB in one transaction and appends the
idempotent outbox row), then `refresh()` to reload the snapshot. The store itself performs no
HTTP except authentication (`adapter.verifyPinDetail` / `changePin`), the outbox push
(`adapter.pushOutbox`), and a full cloud read (`adapter.fetchAll`). Screens never import `repo`.

**Snapshot reload, not patching.** `reload()` = `repo.loadSnapshot()` → `set(snapshot)`.
`linkedStock` / `stockSyncedAt` are intentionally _not_ in the snapshot (they are a derived
cache, never queued, never backed up), so the shallow `set` leaves the current mirror in place.

**Local-first writes with throttled auto-sync.** A write never awaits the network. `autoSync()`
is fired after each successful write path (`refresh`), guarded by:

- `adapterKind === 'supabase'`, `outboxPending > 0`, not already `syncing`;
- a 15 s cooldown (`AUTO_SYNC_COOLDOWN_MS`) so a _failing_ queue cannot hammer the network;
- an escape hatch: `outboxPending > lastAttemptPending` means brand-new work, which bypasses the
  cooldown; `autoSync(true)` forces it.
  Module-level `lastAutoSyncAt`, `lastAttemptPending`, `syncRetryTimer` implement this; a single
  retry is scheduled 15 s after a partially failed push so failed rows do not wait for the next
  gesture. `resetAutoSyncState()` exists only for tests.

**Three-state PIN verdict.** `PinVerdict = 'accepted' | 'rejected' | 'unavailable'`; the internal
`PinCheck` adds `'wrong'` and `'unavailable'`. A dead network is _never_ a failed attempt.

**Layered unlock, local fast path.** The PBKDF2 verifier in `@/data/pin-verifier` decides in
milliseconds; the cloud is asked in the background to refresh the session and detect a rotation.

- verifier accepts → `local` unlock immediately, `watchForRotatedPin` fires and forgets a
  refused (`rejected`) code;
- verifier refuses → one cloud check (`adoptRotatedPin`) because the code may have rotated on
  another device; acceptance rewrites the verifier;
- no verifier (fresh device) → the first unlock must be proven online.

**Lockout escalation** lives in `localStorage` (`drahmi.lock.v1`): 5 failures → 30 s,
10 failures → 5 min, and the 10th failure's history survives a lockout expiry
(`normalizeLock` keeps `attempts: 4`). The admin gate (`unlockAdmin`) shares the same lockout so
neither gate can be used to brute-force.

**Unlock state** is `localStorage['drahmi.session.v1'] === '1'`; `markUnlocked()` is synchronous
on purpose so opening the shop never waits on storage/crypto/network.

**Pristine-device import guard.** `canAutoImportRemote()` allows _automatic_ pull only when the
device was never used: no pending outbox row, no sale, no stock movement, `remoteImportedAt`
absent, and every operator-editable setting still at `DEFAULT_SETTINGS` (`settingsUntouched`,
including `categoriesAreDefault`). Import is re-checked on a fresh snapshot after the network
answer, so a sale typed during the pull is never overwritten. Explicit
`restoreFromCloud()` is the operator-confirmed escape hatch.

**Vendeur build divergence.** `init()` branches on `isVendeur()`: no bundled seeding, no cloud
snapshot import, no catalogue merge — only local default settings (`initVendeurDevice`, honouring
`VITE_DEFAULT_LANGUAGE`) plus a forced `syncVendeurCatalogue()` mirror refresh in the background.
Prices may only ever come from the owner.

**Admin window.** `adminUntil` is `Date.now() + 5 min`; `isAdmin()` is a polled predicate, not
reactive state (components re-render on the actions that set it).

### State fields (`AppState`, 22 fields)

| Field                        | Meaning                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `ready`                      | Initial `repo` load finished (gates the splash)                                                 |
| `loadError`                  | Fatal boot error message, shown by `App`'s `LoadError`                                          |
| `settings`                   | Full `Settings` (shop name, language, theme, currency, day start, float, onboarded, categories) |
| `products`, `variants`       | Catalogue; a variant is model × size × shade                                                    |
| `sales`, `lines`, `payments` | Immutable sale ledger                                                                           |
| `movements`                  | Drawer movements (sorties, refunds, adjustments)                                                |
| `closings`                   | Day closures                                                                                    |
| `stockMovements`             | This device's stock ledger (quantity = sum of rows)                                             |
| `linkedStock`                | Read-only mirror of the linked shop's ledger; derived cache, never queued/backed up             |
| `stockSyncedAt`              | ISO timestamp of the last successful mirror check; `null` = never                               |
| `outboxPending`              | Rows still waiting for the cloud                                                                |
| `lastSyncedAt`               | ISO timestamp of the last acknowledged row                                                      |
| `syncError`                  | Last push error, surfaced by `StatusPill`                                                       |
| `unlocked`                   | Session flag, restored from `localStorage` at boot                                              |
| `lock`                       | `{ attempts, until }` lockout escalation                                                        |
| `authNotice`                 | `'network' \| 'changed' \| null` — why the last unlock did not simply open                      |
| `adminUntil`                 | End of the 5 min admin window (`null` = locked)                                                 |
| `adapterKind`                | `'local' \| 'supabase'` (snapshot of `adapter.kind` at boot)                                    |
| `syncing`                    | A push is in flight                                                                             |

### Actions (30)

| Action                                                             | Behaviour                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `init()`                                                           | Boot. Owner: `ensureSeeded()` → `loadSnapshot()` → guarded `fetchAll()` import → `mergeCatalogue()` → `loadLinkedStock()` → `set(... ready, unlocked from localStorage, lock from localStorage)` → `autoSync()` if unlocked. Vendeur: `initVendeurDevice()` → snapshot → same `set` → background forced catalogue mirror. Any throw → `ready: true` + `loadError`. |
| `refresh()`                                                        | `reload()` then `autoSync()`. The universal "after write" step.                                                                                                                                                                                                                                                                                                    |
| `unlock(pin)`                                                      | Lockout gate → `checkPin` → wrong: clear notice + register failure; unavailable: `authNotice = 'network'`, no failure counted; success: `markUnlocked()` then `postUnlock` (awaited for an online first unlock, background for a local one). Returns `boolean`.                                                                                                    |
| `changePin(current, newPin)`                                       | `adapter.changePin` → on `ok`, rewrite the local verifier, reset lock. Returns `ChangePinResult`.                                                                                                                                                                                                                                                                  |
| `changeLinkedPin(current, newPin)`                                 | Owner changes the employee's code; `cloud_required` when the adapter has no second shop. Deliberately leaves this device's verifier/session/lock untouched.                                                                                                                                                                                                        |
| `lockNow()`                                                        | Removes the session key, `unlocked: false`, drops the admin window.                                                                                                                                                                                                                                                                                                |
| `unlockAdmin(pin)`                                                 | Same lockout; local verifier fast path (no network, no import, no PBKDF2 re-store) → `grantAdmin()`; stale verifier → one cloud check; no verifier → online proof + `postUnlock` + `grantAdmin`.                                                                                                                                                                   |
| `lockAdmin()`                                                      | `adminUntil = null`.                                                                                                                                                                                                                                                                                                                                               |
| `isAdmin()`                                                        | `adminUntil > Date.now()`.                                                                                                                                                                                                                                                                                                                                         |
| `updateSettings(patch)`                                            | Optimistic merge + `repo.saveSettings`.                                                                                                                                                                                                                                                                                                                            |
| `createSale(input)`                                                | `repo.createSale(input, settings)` → refresh; returns the new sale id.                                                                                                                                                                                                                                                                                             |
| `addPayment(saleId, amountDa, kind, note)`                         | `repo.addPayment` → refresh.                                                                                                                                                                                                                                                                                                                                       |
| `addMovement({category, amountDa, note, saleId?, marginDeltaDa?})` | Drawer exit / adjustment → refresh.                                                                                                                                                                                                                                                                                                                                |
| `cancelSale(saleId, refundDa, note)`                               | Traceable cancellation (never a hard delete) → refresh.                                                                                                                                                                                                                                                                                                            |
| `voidMistakenSale(saleId)`                                         | Marks `cancel_kind = 'mistake'`: leaves totals and drawer, stays in the Journal, restorable.                                                                                                                                                                                                                                                                       |
| `restoreVoidedSale(saleId)`                                        | Puts it back into totals and drawer.                                                                                                                                                                                                                                                                                                                               |
| `markSaleDelivered(saleId)`                                        | `repo.deliverSale` with the shop's `dayStartHour`; releases the pending bed and writes the `delivered` stock row in one local transaction (idempotent).                                                                                                                                                                                                            |
| `updateSale(saleId, patch)`                                        | Partial sale patch (client, delivery state…) → refresh.                                                                                                                                                                                                                                                                                                            |
| `setLineCost(lineId, costDa)`                                      | Resolves a pending purchase price; the historical snapshot of other sales is untouched.                                                                                                                                                                                                                                                                            |
| `updateLine(lineId, patch, options?)`                              | Size/price/qty/discount/variant/colours/shade patch; the store injects `dayStartHour` so the repo can date any stock impact.                                                                                                                                                                                                                                       |
| `closeDay({businessDate, countedDa, expectedDa, note})`            | `repo.addClosing` → refresh.                                                                                                                                                                                                                                                                                                                                       |
| `saveProduct(product, variants)`                                   | Upsert a model with its variants (also the first- colour adoption path) → refresh.                                                                                                                                                                                                                                                                                 |
| `deleteProduct(productId)`                                         | Soft delete of a model (a variant with history is never deleted) → refresh.                                                                                                                                                                                                                                                                                        |
| `countStock({variantId, stockId, countedQty, note?})`              | Writes an `inventaire` adjustment row; returns the `StockMovement`.                                                                                                                                                                                                                                                                                                |
| `receiveStock({variantId, stockId, qty, note?})`                   | Positive `reception`; the first entry on a cell also counts it.                                                                                                                                                                                                                                                                                                    |
| `moveStock({variantId, fromStockId, toStockId, qty, note?})`       | `transfert` between both reserves (both must be counted).                                                                                                                                                                                                                                                                                                          |
| `syncStock({force?})`                                              | Owner only, linked shop only: `syncLinkedStock`; `offline` keeps the old mirror and timestamp, `updated` reloads, `unchanged` only bumps `stockSyncedAt`. Never throws.                                                                                                                                                                                            |
| `syncNow()`                                                        | Drains the outbox: read unsynced rows → `adapter.pushOutbox` → mark acknowledged/failed per row → `loadOutboxMeta` → schedule retry if anything is left. Defensive `catch` marks the whole batch failed.                                                                                                                                                           |
| `flushNow()`                                                       | `syncNow()` with the cooldown bypassed (wired to `online` and foreground). No-op unless supabase + pending.                                                                                                                                                                                                                                                        |
| `restoreFromCloud()`                                               | Destructive, caller-confirmed: `fetchAll` → `importBackup(requeue:false)` → refresh → drop the linked mirror. Returns `false` (with `syncError`) when the cloud holds no products.                                                                                                                                                                                 |
| `exportBackup()`                                                   | `repo.exportBackup()` JSON string, no refresh.                                                                                                                                                                                                                                                                                                                     |
| `importBackup(raw)`                                                | `repo.importBackup` → refresh → drop the linked mirror.                                                                                                                                                                                                                                                                                                            |
| `resetData()`                                                      | `repo.resetEverything` → **clears the PIN verifier and the remembered stock source** (next unlock must be proven online) → refresh → drop the mirror.                                                                                                                                                                                                              |

### Derived read hooks (`hooks.ts`)

| Hook                                         | Source                                                       | Output                                                                                                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useSaleViews()`                             | `sales`, `lines`, `payments`                                 | `buildSaleViews(...)`, memoised on the three arrays                                                                                                                                                 |
| `usePeriodMetrics(period)`                   | sale views, `payments`, `movements`, `settings`              | current + previous `PeriodMetrics` and the `range`; month comparison is calendar-month based, other periods use `previousRange`                                                                     |
| `useTopEntries(period, 'product' \| 'size')` | sale views, `settings`                                       | `computeTop(...)` ranking for the period                                                                                                                                                            |
| `useStockIndex()`                            | `stockMovements` + `linkedStock`                             | `buildStockIndex` (both reserves, deduplicated by id)                                                                                                                                               |
| `useBedOrders(variantId, stockId)`           | own and linked stock movements, own and mirrored lines/sales | `{ orders, namedQty, unnamedQty, pendingQty, counted }`; named orders sorted oldest-first, the remainder clamped at 0, `counted: false` for an uncounted cell, empty payload for `variantId = null` |

### Linked shop store (`linked-shop.ts`)

Fields: `link: LinkedShop | null`, `snapshot: LinkedSnapshot | null`, `loading`, `stale` (last
refresh failed but cached tickets are shown), `error` (nothing to show and the read failed),
`discovered` (discovery ran at least once; a failed one only hides the tab).

| Action           | Behaviour                                                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadLink()`     | Renders the cache first, then `fetchLinkedShop()`: `none` → clear cache and the link (tab disappears), `error` → keep the cached tab, success → set the shop and invalidate the snapshot when the id changed                                |
| `refresh(range)` | Numbered request (`refreshSequence`), newest wins; a late answer for a superseded request is dropped; a link change mid-read discards the answer; on failure keeps the last window flagged `stale`, or `error` when there is nothing cached |
| `reset()`        | Clears cache and every field                                                                                                                                                                                                                |

## Flow

**Boot (owner).** `App` mounts → `useEffect(init)` →
`ensureSeeded` (bundled Algerian catalogue, only on a fresh DB) → `loadSnapshot` (IndexedDB →
`Snapshot`) → optional guarded cloud import → `mergeCatalogue` (models added to the bundle since
this device was seeded; queued to the outbox, never blocking) → `loadLinkedStock` (cached mirror
so the Stock screen paints before any network) → `set({...snapshot, ready: true})` → `autoSync`
if the session was already unlocked. Vendeur boot skips seeding/import/merge entirely.

**Write path (e.g. a sale).** `SaleSheet` → `createSale` → `repo.createSale` (one IndexedDB
transaction: sale + lines + payments + stock rows + outbox) → `refresh()` → `set(snapshot)` →
`autoSync()` (`supabase` only) → `syncNow()` → push → per-row acknowledgement →
`loadOutboxMeta` → `StatusPill` turns from "En attente" to "Synchronisé".

**Unlock path.** `LockScreen` → `unlock(pin)` → `beginAttempt` (honours an active lockout) →
local verifier or cloud → `markUnlocked()` (session key, `unlocked: true`, lock reset, notice
cleared) → `postUnlock`: create the verifier if absent, one-time pristine import (owner),
then either the pending-push flush or the forced vendeur catalogue mirror.

**Mirror path.** `StockScreen`/`StockSheets` render `linkedStock`/`useStockIndex` immediately and
call `syncStock()` after the first paint; offline keeps the previous mirror and its honest
timestamp.

## Integration

- `@/data/repo` — every persistence call; `Snapshot` is the store's shape source.
- `@/data/adapter` — `adapter.kind`, `verifyPin`/`verifyPinDetail`, `changePin`,
  `changeLinkedPin?`, `pushOutbox`, `fetchAll`; `PinVerdict`, `ChangePinResult`, `RemoteSnapshot`.
- `@/data/db` (`getDb`, `SETTINGS_KEY`), `@/data/pin-verifier`, `@/data/seed-runner`
  (`ensureSeeded`, `mergeCatalogue`), `@/data/stock-link`, `@/data/vendeur-catalogue`,
  `@/data/seed` (`DEFAULT_SETTINGS`).
- `@/domain/*` — metrics, dates, stock, categories, types; no state knowledge.
- `@/lib/role` (`isVendeur`), `@/lib/stock-source` (`clearStockSource`).
- Consumers: `features/auth/LockScreen` (`selectAuthNotice`, `lock`, `unlock`, `adapterKind`),
  `features/insights` (metrics hooks), `features/journal`, `features/sell` (stock index),
  `features/stock` (`useStockIndex`, `useBedOrders`, `syncStock`), `features/settings`
  (`ProductEditor` → `useStockIndex`), `components/controls` (`StatusPill`: `outboxPending`,
  `adapterKind`, `syncError`, `syncing`), `app/App` (`init`, `ready`, `settings`, `unlocked`,
  `flushNow`), `app/AppShell` (linked-shop `link`).
- Subscription style: one selector per field (`useAppStore((s) => s.sales)`); handlers read
  fresh state with `useAppStore.getState()`; tests reset with
  `useAppStore.setState(useAppStore.getInitialState())`.

## File inventory

| File             | Exports                                                                                                                                     | Role                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `store.ts`       | `useAppStore`, `AppState`, `selectAuthNotice`, `resetAutoSyncState`, `AuthNotice`, `CountStockInput`, `ReceiveStockInput`, `MoveStockInput` | The single application store: shop data, settings, sync/outbox, lock/unlock/admin, cloud restore; thin facade over `repo` + auto-sync scheduler |
| `hooks.ts`       | `useSaleViews`, `usePeriodMetrics`, `useTopEntries`, `useStockIndex`, `useBedOrders`                                                        | Memoised pure projections (metrics, rankings, stock index, pending bed queue incl. the linked shop)                                             |
| `linked-shop.ts` | `useLinkedShopStore`                                                                                                                        | Separate read-only store for "Boutique 2": discovery, cached snapshot, newest-wins refresh, stale/error flags; never writes                     |
| `codemap.md`     | —                                                                                                                                           | This document                                                                                                                                   |

Test coverage (filenames only): `store.test.ts` (unlock/PIN rotation/import guard/sync
scheduling), `store.stock.test.ts` (count/receive/move/exchange), `store.vendeur.test.ts`
(vendeur boot), `linked-shop.test.ts` (refresh ordering), `use-bed-orders.test.tsx` (queue
reconciliation). All are non-production files.

## ADR 0013 � stock board hooks + actions (2026-12-14)

New store actions removeStock, undoStock, backfillImpact (repo write + refresh, same pattern). New hooks: useStockBoard (buildStockBoard memoised on index+variants) and useVariantOrders (both-reserve cards via allPendingOrders + board line + orphanLineIds over 90 days). useBedOrders kept for compatibility; StockSheets now reads useVariantOrders.

## ADR 0014 (2026-12-14)

CountStockInput gains countScope; updateLine patch gains saleNature/lineNote. No other store change: nature lives on the sale line, projected by hooks/stock-view.
