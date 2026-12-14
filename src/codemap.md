# src/

## Responsibility

The application's root of `src/`: the HTML entry chain, the global stylesheet that defines every
design token and utility, the Vite environment typings — and one stale file (`src/App.tsx`) that is
kept as a historical placeholder.

Everything an operator sees is downstream of `main.tsx` → `index.css` → `app/App`.

## Design

**Entry chain (three files, one direction).**

`index.html` (repo root) → `<script type="module" src="/src/main.tsx">` → `src/main.tsx`:

1. `@fontsource-variable/alexandria` and `@fontsource-variable/plus-jakarta-sans` — the two
   self-hosted variable fonts (Arabic and Latin). Self-hosted, so Arabic copy renders offline on
   the very first launch.
2. `./index.css` — the single global stylesheet (Tailwind v4 entry + all tokens).
3. `<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>` mounted on `#root`, with an
   explicit throw when `#root` is missing (a broken deploy fails loudly instead of a blank page).

`index.html` itself sets `lang="fr"`, `viewport-fit=cover` (iOS safe areas), light/dark
`theme-color`, the `apple-mobile-web-app-*` set (standalone, black-translucent status bar, title
`Drahmi`), `format-detection: telephone=no`, icons and `<div id="root">`.

**`index.css` is the design system in code** (Tailwind v4 CSS-first: no `tailwind.config.js`).

| Block                                                            | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@import 'tailwindcss'` + `@custom-variant dark (&:is(.dark *))` | Engine + a class-based dark variant (the app toggles `.dark` on `<html>`, not the media query alone)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `:root`                                                          | Canvas/surfaces (`--background`, `--card`, `--popover`, `--surface-sunken/-raised`, `--ink-surface`), text hierarchy (`--foreground`, `--muted-foreground`, `--faint-foreground`), brand actions (`--primary`, `--primary-bright`, `--secondary`, `--accent`, `--shimmer-highlight`), **semantic money roles** (`--fayda`, `--capital`, `--perte`, each with `-bright` and `-soft`), controls (`--border`, `--input`, `--ring`, `--destructive`), native chrome (`--dock` translucent, `--hairline`, `--overlay`), radii scale (`--radius` … `--radius-sheet`), elevation (`--shadow-card/-float/-press`), motion (`--duration-fast/base/slow`, `--ease-out-quart`, `--ease-in-out-soft`) |
| `.dark`                                                          | The same token names re-valued (emerald/amber/crimson brightened, `--dock` darker, shadows deepened, `color-scheme: dark`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@theme inline`                                                  | Maps tokens to utilities (`bg-primary`, `text-fayda`, `border-hairline`, `bg-dock`…), defines `--font-sans` (Plus Jakarta Sans) and `--font-arabic` (Alexandria), the type scale `display/h1/h2/h3/body/body-lg/sm/caption/micro` with line-height/letter-spacing/weight, radii, shadows, easings, `--animate-shimmer` and the four toast animations, plus their `@keyframes`                                                                                                                                                                                                                                                                                                             |
| `@layer base`                                                    | Box-sizing, tap-highlight removal, `html[lang='ar']` font switch, body (`tabular-nums` globally — every figure is tabular), Arabic uppercase/tracking neutralisation, form controls inheriting font/colour, `::selection`, `:focus-visible` ring                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Unlayered Arabic reset                                           | `html[lang='ar'] body, html[lang='ar'] body * { letter-spacing: 0 }` — deliberately outside `@layer`, because Tailwind's `.tracking-*` utilities and the `--text-*` letter-spacing tokens live in the utilities layer and would otherwise win; tracking breaks Arabic cursive joins                                                                                                                                                                                                                                                                                                                                                                                                       |
| `@utility`                                                       | `safe-top`, `safe-bottom`, `pb-dock` (`env(safe-area-inset-bottom) + 6.25rem` so content clears the floating dock), `no-scrollbar`, `rail-fade` (mask for horizontal rails), `hairline`, `shimmer` (transform-only sweep, disabled under `prefers-reduced-motion`), `text-balance`, `text-pretty`                                                                                                                                                                                                                                                                                                                                                                                         |
| Plain rules                                                      | Toast viewport lifted above the dock (`bottom: env(...) + 5.75rem`), scroll-area scrollbar hidden, chart buckets as focusable buttons (`[data-chart-bucket]:focus-visible > rect`), toast popup inked (`--ink-surface`) with emerald success / crimson error icons                                                                                                                                                                                                                                                                                                                                                                                                                        |

Token naming is semantic, never decorative: emerald = Fayda/success, amber = Prix d'achat / avance,
crimson only for a loss or a drawer exit. `DESIGN_SYSTEM.md` documents the intent; this file is the
implementation, and new tokens must be added here (never inline hex in components).

**Typography and direction are decoupled.** Fonts are chosen here (`--font-arabic` for Arabic,
applied by `html[lang='ar']`), while `lang`/`dir` on `<html>` are set by `useLanguageEffect` in
`src/app/App.tsx` and the dark class by `useThemeEffect`.

**Service worker: registered by the build, not by `src`.** There is no `virtual:pwa-register`
import and no registration code in this folder. `vite.config.ts` configures `VitePWA` with
`registerType: 'autoUpdate'`, `includeAssets` (`favicon.svg`, `apple-touch-icon.png`), the manifest
(`id: '/'`, standalone, portrait, `theme_color #0b0c0e`, background `#f6f6f7`, 192/512 + maskable
icons) and Workbox precaching (`**/*.{js,css,html,svg,png,woff2}`, `navigateFallback:
'/index.html'`). With the plugin's default `injectRegister`, the registration snippet is injected
into the built `index.html`; `autoUpdate` swaps the worker and reloads on the next navigation, so
the app has no "new version" prompt UI.

**`src/App.tsx` is dead code.** It is the original Phase-0 bootstrap placeholder
(`<main className="bootstrap">Drahmi…</main>`, named + default export, French comment about the
"30-question grill"). Nothing imports it — `main.tsx` imports `./app/App` — and the `bootstrap`
class does not exist in `index.css`. It must not be confused with the real root,
`src/app/App.tsx`. Flagged, not changed (this document is documentation only).

**`vite-env.d.ts`** augments `ImportMetaEnv` with the five environment variables the app reads:
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ALLOW_LOCAL`, `VITE_ROLE`
(`owner` | `vendeur`, read at call time by `src/lib/role.ts`) and `VITE_DEFAULT_LANGUAGE`
(initial vendeur language). Absent Supabase variables ⇒ the local dev adapter
(`LocalDevAdapter`, PIN `123456`) — the same path visual QA forces.

## Flow

```
index.html  (lang=fr, viewport-fit=cover, apple meta, #root)
   └─ /src/main.tsx
        ├─ fontsource: Alexandria Variable, Plus Jakarta Sans Variable
        ├─ ./index.css  → Tailwind v4 + tokens + utilities  (global, once)
        └─ createRoot(#root).render(
             <StrictMode>
               <ErrorBoundary>        ← src/app/ErrorBoundary.tsx (blank-screen guard)
                 <App />              ← src/app/App.tsx   (NOT src/App.tsx)
               </ErrorBoundary>
             </StrictMode>)

App → useEffect → useAppStore.init() → IndexedDB snapshot + seed/mirror
    → gate ladder → AppShell → tabs
Theme: settings.theme            → <html class="dark">   (src/app/App.tsx)
Lang:  settings.language         → <html lang dir>       → index.css Arabic rules + --font-arabic
```

## Integration

- `src/app/*` — `main.tsx` mounts `app/App` inside `app/ErrorBoundary`; both import their tokens
  (`bg-background`, `safe-top`, `pb-dock`, `shadow-card`, `bg-fayda`…) from this stylesheet.
- `src/state/*` — `init()` is triggered from `app/App`; nothing in the root files reads data.
- `src/i18n/*` — `I18nProvider` (mounted in `app/App`) installs the currency labels; `index.css`
  supplies the Arabic font stack and tracking reset that the Arabic copy depends on.
- `src/features/*`, `src/components/*` — consume the utility/token names defined here; the PWA
  precache list in `vite.config.ts` covers the built CSS/JS/fonts.
- `src/test/setup.ts` (outside this scope) provides the jsdom setup for tests.
- Repo-root context (outside this folder, listed for orientation): `index.html`, `vite.config.ts`,
  `DESIGN_SYSTEM.md`, `GLOSSARY.md`, `.env*`.

## File inventory

| File            | Exports                                              | Role                                                                                                                                                                                                                                      |
| --------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.tsx`      | — (side-effect entry: `createRoot(...).render(...)`) | Imports both variable fonts and `index.css`, mounts `App` inside `ErrorBoundary` + `StrictMode`, throws if `#root` is missing                                                                                                             |
| `App.tsx`       | `App` (named and default)                            | **Dead** Phase-0 bootstrap placeholder (`<main className="bootstrap">`), imported by nothing; the live root is `app/App.tsx`                                                                                                              |
| `index.css`     | — (global stylesheet)                                | Tailwind v4 entry, all light/dark design tokens, `@theme inline` utility mapping, type scale, keyframes, base layer, Arabic tracking reset, `safe-*`/`pb-dock`/`shimmer`/`rail-fade`/`hairline` utilities, toast/scroll/chart adjustments |
| `vite-env.d.ts` | — (ambient `ImportMetaEnv`/`ImportMeta`)             | Types `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ALLOW_LOCAL`, `VITE_ROLE`, `VITE_DEFAULT_LANGUAGE`                                                                                                                             |
| `codemap.md`    | —                                                    | This document                                                                                                                                                                                                                             |

No test files live at the `src/` root.
