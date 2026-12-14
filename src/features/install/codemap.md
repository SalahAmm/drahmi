# src/features/install/

## Responsibility

The iOS installation gate: when the app is opened in **Safari on an iPhone/iPad and not yet installed to the Home Screen**, this screen replaces the whole app and explains the two-step "Add to Home Screen" gesture. Its only job is to prevent the operator (and the designer/QA) from using a browser tab instead of the standalone PWA — which would break the safe-area layout, the service-worker update path, the session/standalone detection and the deliberate "private app on my own phone" model.

It is purely instructional: no store access, no persistence, no permission request.

## Design

- **Export surface**: `InstallGate({ showPreview, onPreview })` plus one internal presentational helper `Step({ index, icon, text })`.
  - `showPreview: boolean` — reveal the escape hatch at the bottom.
  - `onPreview: () => void` — the escape hatch callback.
- **Route-level, not a control**: `App` decides `needsInstall = isIosDevice() && !isStandalone() && !preview` and mounts `<InstallGate />` **before** the lock screen. Nothing inside decides to be visible.
- **Deliberately static copy** (all from i18n, FR default + full AR): title, subtitle, two steps (Share icon → "Share", SquarePlus icon → "Add to Home Screen"), and a "why install" card with an inline check-mark SVG (not a lucide icon, so it reads as a checked rule rather than another action).
- **Icons**: `ShareIcon`, `SquarePlusIcon` from `lucide-react`, `strokeWidth={1.8}`; brand mark `BrandMark` at `size-16` with a blurred emerald halo.
- **Motion**: one container fade+rise (0.5 s, house easing `[0.22, 1, 0.36, 1]`), then the two `Step` cards staggered by `0.08 * index` (0.35 s each). `MotionConfig reducedMotion="user"` in `App` neutralises this for users who ask for it.
- **Layout**: `min-h-svh`, `safe-top`, `px-6`, centered column, cards `max-w-sm`, `shadow-card`, 44 px+ targets on the preview button. No horizontal overflow at 390 × 844.
- **Preview flag contract** (`src/lib/device.ts` `readPreviewFlag`): `?preview=1` or `?demo=1` bypasses the gate. When the flag is on, `App` never renders the gate at all; consequently the internal `showPreview` block is the only consumer of that branch and is currently unreachable from the App route (it passes `showPreview={false}` unconditionally). Keep the prop for tests/storybook-style hosts, but do not expect the gate to offer the link in production.

## Flow

1. `App` computes `needsInstall` after `init()` (so the store can be ready even when gated — data seeding/sync does not wait for install).
2. If true → `InstallGate` renders and **no other screen mounts**: no lock screen, no onboarding, no tabs. The service worker still registers (PWA build) and the settings/language effects still run because they live above the gate in `App`.
3. The operator taps Share → "Sur l'écran d'accueil" in Safari, reopens the Home-Screen icon. `isStandalone()` becomes true (display-mode or `navigator.standalone`) and the next launch falls through to `LockScreen` (or onboarding/shell).
4. If the URL carries `?preview=1`/`?demo=1`, step 1 is skipped entirely (`preview` state, initialised from `readPreviewFlag`), so QA and the designer can review the responsive layout in a desktop browser. `onPreview` only sets that flag in memory; it does not navigate or reload.

## Integration

- **Upstream**: `src/app/App.tsx` — the only caller; `needsInstall`, `preview`, `setPreview`.
- **Detection**: `src/lib/device.ts` — `isIosDevice()` (UA + iPadOS `MacIntel`/touch heuristic), `isStandalone()` (display-mode media query or legacy `navigator.standalone`), `readPreviewFlag()` (`preview=1`/`demo=1`).
- **Brand/i18n**: `@/components/brand` `BrandMark`; `useI18n` keys `install.title`, `install.subtitle`, `install.step1`, `install.step2`, `install.why`, `install.preview`, `install.previewNote`. Arabic renders RTL from the root `dir`; the step icons and numbers stay readable (`tabular-nums` on the index).
- **No coupling** to the store, IndexedDB, Supabase, or the outbox. The gate must keep working on a device whose data failed to load.
- **QA**: `npm run qa` runs with the preview flag forced (per project docs), so this screen is normally not captured; it is pinned by the install-gate copy in `src/i18n`.

## File inventory

| File              | Exports                        | Role                                                                                                                                                                                |
| ----------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InstallGate.tsx` | `InstallGate`; internal `Step` | Full-screen iOS "add to Home Screen" instructions (Share → Add), brand halo, "why install" card, optional preview escape hatch. Purely presentational; visibility decided by `App`. |
