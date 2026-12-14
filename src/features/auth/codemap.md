# src/features/auth/

## Responsibility

The first screen of the owner's app after the install gate: a 6-digit code screen that opens the shop. It owns **presentation and input only** — the code is verified by `src/state/store.ts` (`unlock`), which is the single owner of the offline verifier, the cloud session, the failed-attempt counter and the lockout deadline. This folder exists so that `App` has one component to mount when `!unlocked`, and so that the operator always gets an explicit, non-misleading explanation for every refusal (wrong code vs. no network vs. code rotated on another device vs. countdown).

Nothing here writes to IndexedDB, reads Supabase, or persists a session. The PIN itself is never stored; only its derived verifier (elsewhere) survives.

## Design

- **Export surface**: exactly one component, `LockScreen()` — no props. It is a route-level screen, not a reusable control.
- **State split** (deliberate):
  - _Component-local_: `pin` (string of digits), `error` (wrong-code flash, auto-cleared after 1 500 ms), `submitting` (a code is being checked), `now` (tick used to compute the countdown).
  - _Store_: `unlock(pin): Promise<boolean>`, `lock` (shared `{ attempts, until }` lockout, persisted by the store in `localStorage['drahmi.lock.v1']`), `adapterKind` (`'local' | 'supabase'`), `authNotice` via the dedicated selector `selectAuthNotice` (`'network' | 'changed' | null`).
- **Constant**: `PIN_LENGTH = 6` (module-local; `PinGate` repeats its own `6`, there is no shared token). Arabic-Indic digits are not accepted: only `PinPad` keys feed the state.
- **Local-first unlock contract** (implemented in the store, rendered here):
  - a device that has an offline PBKDF2 verifier unlocks in milliseconds and asks the cloud in the background (session refresh + rotation detection);
  - a device with no verifier must be proven online on its first unlock;
  - a refusal caused by an unreachable cloud is **not** counted as a failed attempt and is explained, not blamed on the code.
- **`firstOnline`** = `adapterKind === 'supabase' && !hasPinVerifier()`. It is computed from `src/data/pin-verifier` at render so the footer can say "this first unlock needs the network" before the operator wastes five tries.
- **Five mutually exclusive status states**, in priority order, inside one `min-h-5` aria-live slot: `submitting` (a thin `Skeleton` line + `sr-only` "checking", never a spinner wheel), active lockout countdown (`auth.locked` with `{ s }`), wrong code (`role="alert"`, crimson), `authNotice === 'changed'`, `authNotice === 'network'`. A wrong-code flash wins over notices only when no notice is set; the store clears `authNotice` on a real rejection.
- **Countdown**: `lockedFor = ceil((lock.until - now) / 1000)`; a 500 ms `setInterval` runs only while `lockedFor > 0` and is cleared when it reaches zero, so the pad re-enables itself without a remount.
- **Submit trigger** is the length effect, not a button: when `pin.length === 6` the effect sets `submitting`, calls `unlock(pin)`, and on `false` reads `useAppStore.getState().authNotice` **after** the call (a state snapshot, not the render closure) to decide between the notice text and the shake/error flash. A `cancelled` flag drops a stale resolution.
- **Input guards**: digits ignored while `submitting` or locked out; backspace ignored while `submitting`; `PinPad` receives `disabled={submitting || lockedFor > 0}`.
- **Visual language**: emerald (`fayda`) dots for entered digits, crimson (`perte`) dots + horizontal shake (`motion`, x keyframes) for a wrong code, soft emerald glow behind the wordmark, `safe-top` / `safe-bottom` for iPhone insets. The PIN pad is the shared `PinPad` control (LTR keypad even in Arabic RTL — covered by `PinGate.test.tsx`).
- **No "forgot code" affordance by design**: recovery is a cloud restore / admin path elsewhere, never a bypass on this screen.

## Flow

1. `App` finished `init()` (`ready`), no install gate needed, `settings.onboarded` irrelevant: `!unlocked` → `<LockScreen />`.
2. Biometrics/auto-unlock do not exist; the operator must type. Each digit appends until length 6.
3. On the 6th digit the effect calls `store.unlock(pin)`:
   - store normalises the lockout → if still locked, returns `false` without touching the PIN;
   - `checkPin`: no verifier → cloud verdict (`online` / `wrong` / `unavailable`); verifier present → `verifyPinLocally`; accepted → `local` + background cloud watch; refused → one cloud re-check to adopt a rotated code;
   - `wrong` → `registerFailure` (5th failure = 30 s, 10th = 5 min), screen clears the field and flashes `auth.wrong`;
   - `unavailable` → `authNotice = 'network'`, no failure counted, screen shows `auth.needNetwork`;
   - accepted → `markUnlocked()` writes `localStorage['drahmi.session.v1'] = '1'` and resets the lock, then `postUnlock(pin)` stores the verifier (only if cloud-accepted) and runs the one-time pristine-device cloud import in the background for the `local` path.
4. `unlocked` flips → `App` leaves the lock screen (→ `Onboarding` if `!settings.onboarded`, else `AppShell`). `LockScreen` unmounts; all local state is discarded.
5. `authNotice === 'changed'` appears when a locally accepted code was refused by the cloud in the background (code rotated on another device); the stale verifier has already been dropped by the store.

## Integration

- **Upstream**: `src/app/App.tsx` (route decision, `MotionConfig`, `ToastProvider`, `I18nProvider`), `src/lib/device.ts` / `isStandalone` for the install gate that precedes it.
- **Store**: `src/state/store.ts` — `unlock`, `lock` (the same attempt counter/lockout `PinGate` renders), `adapterKind`, `selectAuthNotice`, `AuthNotice` type.
- **Crypto/offline**: `src/data/pin-verifier.ts` — `hasPinVerifier()` here; `storePinVerifier` / `verifyPinLocally` / `clearPinVerifier` inside the store. PBKDF2-SHA256, 210 000 iterations, salted, constant-time compare, fail-closed.
- **Adapters**: `src/data/adapter.ts` — `verifyPinDetail` (Supabase) vs. the local adapter's `123456`; a thrown/`unavailable` verdict is the "no network" path.
- **UI kit**: `@/components/controls` `PinPad`, `@/components/brand` `Wordmark`, `@/components/ui/skeleton`, `motion/react`.
- **i18n**: `auth.title`, `auth.subtitle`, `auth.checking`, `auth.locked` (`{s}`), `auth.wrong`, `auth.changed`, `auth.needNetwork`, `auth.brand`, `auth.firstOnline`, `auth.localHint`. Arabic RTL comes from `document.documentElement.dir`, the keypad stays LTR.
- **Observability**: no `data-*` hooks on this screen; QA reaches it by locking the app from Settings (`settings.lockNow`) or via a fresh session.

## File inventory

| File                  | Exports      | Role                                                                                                                                                                                                          |
| --------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LockScreen.tsx`      | `LockScreen` | The 6-digit unlock screen: keypad, dot row, shake/flash, lockout countdown, `authNotice` explanations, offline/cloud/first-online hints, local-adapter test-PIN badge. Reads the store, never writes storage. |
| `LockScreen.test.tsx` | — (test)     | Coverage: auth notices only — network refusal explained instead of blaming the code; rotated-code notice; nothing extra when there is no notice.                                                              |
