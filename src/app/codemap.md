# src/app/

## Responsibility

The root composition of the application: the boot gate ladder that decides _which_ surface the
operator sees (splash → load error → iOS install gate → lock screen → onboarding → shell), the
shell itself (sticky header, tab dock, lazily mounted screens, settings overlay), and the last
line of defence against a white screen (`ErrorBoundary`).

No data access lives here beyond store wiring, `seedDemoData`, the linked-shop discovery call and
the vendeur catalogue mirror.

## Design

**One screen at a time, decided by an ordered gate ladder.** `App` renders exactly one of:

1. `!ready` → `Splash` (brand mark + shimmer line),
2. `loadError` → `LoadError` (`t('toast.error')`, the raw message, a full reload button),
3. `needsInstall` → `InstallGate` (`isIosDevice() && !isStandalone() && !preview`),
4. `!unlocked` → `LockScreen`,
5. `!settings.onboarded && !vendeur` → `Onboarding` (the vendeur build never onboards — the owner
   configures it from his phone),
6. otherwise → `AppShell`.

`preview` comes from `readPreviewFlag()` (`?preview=1` or `?demo=1`) and is a local `useState`
that `InstallGate.onPreview` can flip, so desktop QA and the demo seed can run in a Safari tab.
The flag is also why `needsInstall` is `false` under `?demo=1`.

**Provider order** (`MotionConfig reducedMotion="user"` → `ToastProvider position="bottom-center"`
→ `I18nProvider language={settings.language}`) puts toasts inside i18n so toast copy is
translated, and honours the iOS "Reduce Motion" setting for every `motion` animation.

**Global effects, called after the store exists:**

| Hook                | Effect                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `useThemeEffect`    | Toggles `dark` on `<html>` for `theme === 'dark'`, or `'system'` + `prefers-color-scheme`; re-applies on media change        |
| `useLanguageEffect` | Sets `<html lang>` and `<html dir>` (`ar` → `rtl`); the Arabic stylesheet rules in `src/index.css` key off `html[lang='ar']` |

Plus four effects inside `App`:

- `init()` once (the whole boot);
- `loadLink()` once `ready && unlocked && !vendeur` (owner-only surface: discovery failure just
  hides the tab);
- `seedDemoData(...)` once when `?demo=1` and owner (guarded by a `useRef`, followed by
  `refresh()`);
- `online` + `visibilitychange` → `flushNow()` (bypasses the 15 s cooldown) and, on the vendeur
  build, `syncVendeurCatalogue()` → `refresh()` when the mirror changed. Listeners are removed on
  unmount.

**Shell composition (`AppShell`).** Sticky blurred header (`safe-top`, `Wordmark compact`,
`StatusPill`, settings gear for the owner only — with `onPointerDown` preload), a `<main>` with
`pb-dock`, the floating dock, and an animated full-screen settings overlay. The dock is
`pointer-events-none` on the wrapper (so it never blocks scroll under it) and
`pointer-events-auto` on the pill.

**Tabs are mounted once, then only toggled.** `mounted: Partial<Record<Tab, boolean>>` starts with
`sell: true`; `selectTab` adds the tab and scrolls to top. Each screen lives in a
`<div hidden={tab !== id}>`, so switching tabs preserves scroll position, drafts and chart state
instead of remounting (and remounting metrics). `Tab = 'sell' | 'journal' | 'insights' | 'stock' |
'linked'`.

**Code-splitting + memoisation.** `SellScreen` is imported eagerly (first paint), every other
screen via `lazy()`. Roots are wrapped in `memo(...)`, so a tab switch re-renders only the shell.
Warming is staged: settings chunk at 300 ms (also on gear `onPointerDown`), journal/insights/stock
chunks at 1500 ms — skipped entirely on the vendeur build, which must never download owner
chunks. `Suspense` fallbacks are purpose-shaped skeletons (`TabSkeleton`, `SettingsSkeleton`).

**Error isolation is selective.** `ErrorBoundary` wraps only the Stock tab, the linked tab and the
settings panel — the three surfaces most likely to receive malformed data — so a broken ledger
projection or remote payload cannot white out the sale screen. Sell/Journal/Insights are not
wrapped; the root boundary in `main.tsx` catches those.

**Role branching is a pure function call**, `isVendeur()` read at render time (never cached), so
tests can flip `VITE_ROLE`.

### Role differences in the dock

| Build   | Tabs                                                                                                                                                   | Settings gear |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| owner   | Vendre, Journal, Bilans, Stock, plus **Boutique 2** only when `useLinkedShopStore.link` exists (label = `link.label` when set, else `t('nav.linked')`) | yes           |
| vendeur | Vendre, Mes ventes (`VendeurSalesScreen` rendered inside the journal slot)                                                                             | no            |

The Journal slot resolves at render time: `vendeur ? <VendeurSalesTab /> : <JournalTab />`.

**Dock animation.** The active pill is a `motion.span` with `layoutId="dock-active"` (spring
480/36/0.7) behind the icon; the icon turns `text-fayda` with a heavier stroke and the label goes
`text-foreground`; `aria-current="page"` marks the active tab and the `<nav>` carries
`t('nav.label')`.

**`ErrorBoundary`** is a class component: `getDerivedStateFromError` flips `hasError`,
`componentDidCatch` logs only `message` + the first 400 chars of the component stack (never a
stack trace, PIN or customer data), and the fallback is a bilingual card (French + Arabic `dir="rtl"`)
with a full reload button — deliberately hard-coded text, not `t()`, because it may render when
i18n or the store is the thing that broke. It asserts that local sales are safe in IndexedDB.

## Flow

```
index.html
  └─ /src/main.tsx  (fonts, index.css, StrictMode, ErrorBoundary)
       └─ app/App
            ├─ useEffect → useAppStore.init()        ← src/state/store.ts
            │     owner:   ensureSeeded → loadSnapshot → guarded cloud import
            │              → mergeCatalogue → loadLinkedStock → set({ready})
            │     vendeur: initVendeurDevice → loadSnapshot → background catalogue mirror
            ├─ ready && unlocked && owner → useLinkedShopStore.loadLink()
            ├─ ?demo=1 && owner → seedDemoData + refresh
            ├─ online / visibilitychange → flushNow() (+ vendeur catalogue mirror)
            ├─ theme effect  → <html class="dark">
            ├─ language effect → <html lang dir>
            └─ gate ladder → Splash | LoadError | InstallGate | LockScreen | Onboarding | AppShell
                                                                                     │
   AppShell: header (Wordmark, StatusPill, gear) ─ main (Sell | Journal/VendeurSales |      │
   Insights | Stock | Linked, mounted lazily, hidden when inactive) ─ floating dock ─       │
   settings overlay (owner, AnimatePresence, lazy SettingsScreen with onClose)              │
```

Tab click → `selectTab(next)` → `setTab` + mark mounted + `window.scrollTo({top: 0})`. Gear press
→ `setSettingsOpen(true)` → overlay mounts `LazySettings` inside `ErrorBoundary` + `Suspense`;
`onClose` unmounts it (and drops unsaved panel state, which is the panel's own concern).

## Integration

- `@/state/store` — `init`, `ready`, `loadError`, `settings` (whole object, so any settings change
  re-renders `App`), `unlocked`, `flushNow`, `getState().refresh`.
- `@/state/linked-shop` — `loadLink`, `link` (dock visibility + label).
- `@/i18n` — `I18nProvider`, `useI18n`, `I18nKey` (tab labels).
- `@/features/*` — `auth/LockScreen`, `install/InstallGate` (`showPreview`, `onPreview`),
  `onboarding/Onboarding`, `sell/SellScreen`, `journal/JournalScreen`,
  `journal/VendeurSalesScreen`, `insights/InsightsScreen`, `stock/StockScreen`,
  `linked/LinkedShopScreen`, `settings/SettingsScreen` (`onClose`).
- `@/components` — `brand` (`BrandMark`, `Wordmark`), `controls` (`StatusPill`), `ui/skeleton`,
  `ui/toast` (`ToastProvider`).
- `@/data/demo` (`seedDemoData`), `@/data/vendeur-catalogue` (`syncVendeurCatalogue`).
- `@/lib/device` (`isIosDevice`, `isStandalone`, `readPreviewFlag`), `@/lib/role` (`isVendeur`),
  `@/lib/utils` (`cn`).
- Styling contract consumed here: `safe-top`, `pb-dock`, `bg-dock`, `border-hairline`,
  `shadow-float`, `bg-fayda` come from `src/index.css`.

## File inventory

| File                | Exports                                                                                              | Role                                                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `App.tsx`           | `App` (`useThemeEffect` and `useLanguageEffect` are module-private; `Splash`, `LoadError` are local) | Root component: boot effects, providers, the six-step gate ladder, splash and fatal-load screens                                        |
| `AppShell.tsx`      | `AppShell`                                                                                           | Sticky header + status pill + owner gear, role-driven lazy tab dock, mounted-once tab bodies, settings overlay, staged chunk preloading |
| `ErrorBoundary.tsx` | `ErrorBoundary` (class)                                                                              | Render-failure fallback: sanitised log, bilingual recoverable card, full reload                                                         |
| `codemap.md`        | —                                                                                                    | This document                                                                                                                           |

Test coverage (filenames only): `AppShell.test.tsx` (owner dock order incl. Stock and conditional
"Boutique 2", vendeur's two tabs with no gear/stock), `ErrorBoundary.test.tsx` (recoverable
fallback instead of a blank screen). `App.tsx` has no direct test. All are non-production files.
