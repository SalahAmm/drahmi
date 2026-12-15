# Drahmi — Repository Atlas (root codemap)

**What this is.** Drahmi is a private, local-first iPhone PWA for a single Algerian
bedding shop (_Literie & Lits_). One non-technical operator sells, collects advances
(_Avance_ / _El Baki_), closes the till (_Caisse_) and reads the day's profit
(_Fayda_) in three taps, in simple French or full Arabic RTL, fully offline. The
same repository builds a second, locked-down app for the employee of a linked
second shop (_Boutique 2_ / _vendeur_), who never sees a total, a purchase price
(_Prix d'achat_), the till, or any report.

**Live:** https://drahmi-kappa.vercel.app — Vercel + Supabase, GitHub private repo
`SalahAmm/drahmi`. Local mode (PIN `123456`) runs with no cloud env vars.

> How to use this atlas: read this file for the whole system, then open the
> `codemap.md` of the folder you are about to change. Vocabulary is normative —
> see [`GLOSSARY.md`](GLOSSARY.md). Design tokens live in
> [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md); architecture decisions in
> [`docs/adr/`](docs/adr/README.md) (0001–0012); operating notes in
> [`docs/runbook.md`](docs/runbook.md). Working rules: [`AGENTS.md`](AGENTS.md).

## Stack

| Layer      | Choice                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------ |
| App        | React 19 + TypeScript strict (`noUncheckedIndexedAccess`) + Vite 8 (`vite.config.ts`)            |
| UI         | Tailwind CSS v4, coss primitives on Base UI, Motion, Lucide (chrome) + Hugeicons (products)      |
| Type       | Plus Jakarta Sans (Latin) + Alexandria (Arabic), `tabular-nums` everywhere                       |
| Local data | IndexedDB via `idb` (`src/data/`), Zustand stores (`src/state/`)                                 |
| Cloud      | Supabase Postgres + RLS, Vercel serverless PIN endpoints (`api/`), `supabase/migrations/001…008` |
| PWA        | `vite-plugin-pwa` (`registerType: 'autoUpdate'`, manifest in `vite.config.ts`), iOS standalone   |
| Tests      | Vitest + Testing Library (jsdom), Playwright QA (`npm run qa`, iPhone viewports)                 |

One codebase, two builds: `VITE_ROLE=owner` (default) and `VITE_ROLE=vendeur`
(`npm run build:vendeur`). Role is read at call time in [`src/lib/`](src/lib/codemap.md).

## Architecture at a glance

```
index.html ─▶ src/main.tsx ─▶ app/App.tsx ─▶ gate ladder ─▶ app/AppShell.tsx ─▶ features/* screens
                                     │                │              │
              fonts + index.css ─────┘                │              └─ dock: owner 4 tabs (+5th if linked)
              (whole design system)                   │                 vendeur 2 tabs
                                                      ▼
                              state/store.ts ─▶ data/repo.ts ─▶ IndexedDB (11 stores) + outbox
                                                      │
                                          adapters: LocalDev | Supabase | Unconfigured
                                                      │
                              Supabase PostgREST + RPC linked_catalogue() + api/* PIN endpoints
```

**Boot gate ladder** (`src/app/App.tsx`, see [`src/app/`](src/app/codemap.md)):
splash → load error → iOS install gate → PIN lock → onboarding (owner only) → shell.
Theme effect toggles `.dark`; language effect sets `lang`/`dir` (RTL for AR).
Online/visibility events flush the outbox (`flushNow`, cooldown ignored) and, for
the vendeur, refresh the catalogue mirror.

**Shell** (`src/app/AppShell.tsx`): sticky header (wordmark, sync `StatusPill`,
PIN-gated settings gear), tab screens mounted once and toggled with `hidden`
(state survives tab switches), staged lazy-chunk preloading of the other tabs,
role-driven dock. Owner: **Vendre · Journal · Bilans · Stock** (+ **Boutique 2**
only when a link exists). Vendeur: **Vendre · Mes ventes**.

**Write path (the invariant everything hangs on).** Every mutation goes through
the repository's command surface: record(s) + outbox row in **one** IndexedDB
transaction, resolve, then UI refresh from disk. No command awaits the network —
see [`src/data/`](src/data/codemap.md). Sync pushes coalesced outbox rows
(parents before children, UUID ids, monotonic timestamps) to Supabase; pulls
replace local tables without re-queueing. PIN unlock is local-first: an on-device
PBKDF2 verifier answers instantly offline; the cloud verdict (`accepted` /
`rejected` / `unavailable`) is authoritative online.

## Domain rules (non-negotiable, enforced in code)

From `AGENTS.md` + `GLOSSARY.md`, implemented in [`src/domain/`](src/domain/codemap.md):

1. **Money is integer dinars.** No floats, no monetary division. Displayed dual:
   DA first (or Mlayen per setting), conversion beneath, `tabular-nums`.
2. **Cost snapshot.** Each sale line freezes `cost_da` at sale time; catalogue
   edits never rewrite historical _Fayda_. Unknown cost = `null` ("en attente"), never 0.
3. **A sale never blocks.** Unknown cost, off-catalogue (_Vente libre_), zero
   stock, partial advance — always a one-tap path to finish.
4. **No hard deletes of history.** Mistakes are voided traceably
   (`cancel_kind='mistake'`, no cash movement, restorable; a loss-making sale can
   never be voided). Refunds/exchanges/deliveries are events.
5. **Stock is not money.** A signed, append-only ledger of integer quantities;
   two reserves (`stock1`/`stock2`) shared by both shops; `En stock` = physical
   piece (sale −), `Sur Commande` = sold-but-undelivered order (sale +, delivery −).
   The seller always picks the reserve ("Quel stock ?"). No amount ever appears.
6. **Colours and shades.** A _Couleur_ groups _Nuances_; a nuance **is** a variant
   (own price, cost, nature, stock line, buyer list). _Mode de vente_ is set per
   model, overridable per size/shade, frozen once the variant has stock history.
   The five option fields are tri-state (absent ≠ `null`) end to end.
7. **The linked shop stores no purchase price** — not in its tables, not in
   `sale_lines.cost_da`, not in `linked_catalogue()`, not in the mirror (forced `null`).
8. **Semantic colours.** Emerald = _Fayda_/success, amber = _Prix d'achat_/pending,
   crimson only for loss sales (_Perte !_) and cash-outs.
9. **Bilingual, simple French.** 666 keys × FR/AR, compile-time completeness,
   RTL-aware layout; merchant vocabulary only, never internal names on screen.

## Repository Directory Map

| Directory                  | Responsibility                                                                                                            | Map                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `src/`                     | Entry point, fonts, global CSS design system (`index.css`)                                                                | [View](src/codemap.md)                     |
| `src/app/`                 | Boot gate ladder, providers, shell/dock, theme+language effects                                                           | [View](src/app/codemap.md)                 |
| `src/components/`          | Brand mark, product emblems, merchant controls (money, keypads, filters)                                                  | [View](src/components/codemap.md)          |
| `src/components/ui/`       | coss/Base UI primitives: button, drawer, scroll-area, skeleton, spinner, toast                                            | [View](src/components/ui/codemap.md)       |
| `src/data/`                | IndexedDB (11 stores), repository commands, outbox, adapters, seed/demo, read-only mirrors                                | [View](src/data/codemap.md)                |
| `src/domain/`              | Pure core: integer money, business dates, categories, emblems, options, stock projection, metrics/reports                 | [View](src/domain/codemap.md)              |
| `src/features/`            | Feature layer overview — screen/sheet pattern, role split, import graph                                                   | [View](src/features/codemap.md)            |
| `src/features/auth/`       | 6-digit lock screen over the store unlock (local verifier + cloud verdict)                                                | [View](src/features/auth/codemap.md)       |
| `src/features/insights/`   | _Bilans_: period KPIs, bespoke SVG charts, sold-line archive, revenue report                                              | [View](src/features/insights/codemap.md)   |
| `src/features/install/`    | iOS "Add to Home Screen" gate                                                                                             | [View](src/features/install/codemap.md)    |
| `src/features/journal/`    | Till journal: _Caisse Attendue_, collections, cash-outs, closing, every ticket action; vendeur _Mes ventes_               | [View](src/features/journal/codemap.md)    |
| `src/features/linked/`     | Owner read-only _Boutique 2_: ticket panels, detail sheet, PDF export — never writes                                      | [View](src/features/linked/codemap.md)     |
| `src/features/onboarding/` | Two-phase first run (language, then emblem tour), owner only                                                              | [View](src/features/onboarding/codemap.md) |
| `src/features/report/`     | Namespace only — the whole feature lives in `pdf/`                                                                        | [View](src/features/report/codemap.md)     |
| `src/features/report/pdf/` | Dependency-free PDF 1.4 writer + A4 layout for owner/linked revenue reports (FR/AR)                                       | [View](src/features/report/pdf/codemap.md) |
| `src/features/sales/`      | Shared traceable delete/restore flow (`useVoidSale`, `DeleteSaleSheet`)                                                   | [View](src/features/sales/codemap.md)      |
| `src/features/sell/`       | _Vendre_ counter + sale sheet: cart, live margin/loss guardrail, _Quel stock ?_, colour picker                            | [View](src/features/sell/codemap.md)       |
| `src/features/settings/`   | PIN-gated admin: catalogue/colours editor, categories, backup, sync inspector, PIN changes                                | [View](src/features/settings/codemap.md)   |
| `src/features/stock/`      | Owner stock screen: two reserves, counts/receptions/transfers, pending-order buyer lists                                  | [View](src/features/stock/codemap.md)      |
| `src/i18n/`                | Typed FR/AR dictionary (666 keys/language), `t()` with `{token}` interpolation                                            | [View](src/i18n/codemap.md)                |
| `src/lib/`                 | `cn`, build role, iOS/PWA probes, per-device remembered stock                                                             | [View](src/lib/codemap.md)                 |
| `src/state/`               | Zustand stores (`useAppStore`, `useLinkedShopStore`) + memoised derivation hooks                                          | [View](src/state/codemap.md)               |
| `api/`                     | Vercel Edge endpoints: `verify-pin`, `change-pin`, `change-linked-pin`, `health`                                          | [View](api/codemap.md)                     |
| `api/_lib/`                | Server PIN primitives: PBKDF2 210k, salted-IP hashing, durable rate limiter                                               | [View](api/_lib/codemap.md)                |
| `supabase/`                | `seed.sql` — the bundled catalogue as SQL (30 products / 114 variants, costs NULL)                                        | [View](supabase/codemap.md)                |
| `supabase/migrations/`     | Additive schema 001→008: core tables, cancel_kind, security, credentials, categories, linked shop, stock, variant options | [View](supabase/migrations/codemap.md)     |
| `scripts/`                 | Tooling: vendeur build, Playwright QA, staging smoke, linked-shop provisioning, PIN/backup utilities                      | [View](scripts/codemap.md)                 |

## Root assets

| Path                                                                                                    | Role                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                                                          | Scripts (`dev`, `build`, `build:vendeur`, `typecheck`, `lint`, `test`, `qa`, `smoke:staging`, `provision:linked`, …) and dependencies. Runtime PDF needs nothing: `pdf-lib` is a **devDependency used only by tests**. |
| `vite.config.ts`                                                                                        | React + Tailwind v4 + PWA (manifest, `autoUpdate`, precache), `@` alias → `src/`, Vitest jsdom config.                                                                                                                 |
| `vercel.json`                                                                                           | Vite build, SPA rewrite, strict CSP/`noindex` headers, immutable asset caching, `no-store` on `/api/*`.                                                                                                                |
| `index.html`                                                                                            | iOS standalone meta, viewport-fit, theme-color, `#root` → `/src/main.tsx`.                                                                                                                                             |
| `tsconfig*.json`                                                                                        | `tsconfig.json` (solution) / `.app` (src, strict) / `.node` (vite config) / `.api` (`api/` + tests, node types).                                                                                                       |
| `components.json`                                                                                       | shadcn/coss component registry config for `src/components/ui/`.                                                                                                                                                        |
| `public/`                                                                                               | PWA icons (192/512/maskable), `apple-touch-icon.png`, `favicon.svg`, `robots.txt`.                                                                                                                                     |
| `.github/workflows/`                                                                                    | `ci.yml` (typecheck, lint, tests, build, QA) and `backup.yml` (nightly cloud JSON export).                                                                                                                             |
| `tests/api/`                                                                                            | Serverless PIN endpoint tests (excluded from the app codemap includes).                                                                                                                                                |
| `docs/`, `README.md`, `GLOSSARY.md`, `DESIGN_SYSTEM.md`, `DEPLOY_CHECKLIST.md`, `AGENTS.md`/`CLAUDE.md` | Documentation (see [`scripts/`](scripts/codemap.md) for config detail).                                                                                                                                                |

Excluded from this codemap by design: tests (`**/*.test.*`, `tests/`, `src/test/` —
each folder map lists its coverage), docs, `dist/`, `node_modules/`, `.scratch/`,
and the vendored `.agents/skills/` library.

## Key flows (one paragraph each; detail in folder maps)

- **Sell** — _Vendre_ counter (day _Fayda_/till/_Prix d'achat_, category-filtered
  catalogue) → sale sheet builds a cart → live margin with a loss guardrail
  (reason + press-and-hold) → reserve choice → paid / advance → `createSale` →
  stock ledger row per line (`vente` − or `commande` +) → outbox push when online.
- **Journal** — _Caisse Attendue_ vs counted closing with gap; collect a _Reste_,
  record a _Sortie Caisse_, exchange a size, mark a bed _Livrée_ (releases its
  `commande` stock row irreversibly), refund, enter a missing cost, or void a
  mistaken sale (traceable, restorable). The vendeur gets the same ticket actions
  minus every total and amount of cost.
- **Bilans / reports** — plain-language day profit, cash-vs-_Fayda_ chart with
  touch callouts, per-category ranking, every sold line archived under its
  sale-time category, month/year revenue report exportable as an offline PDF
  in FR or AR from the bespoke writer (no runtime dependency).
- **Stock** — owner-only projection over both ledgers (own + linked mirror),
  one reserve at a time, product first (ADR 0016): sticky reserve/search/mode
  bar, one card per product grouped by type, labelled shelf/order pills per
  row; inventory writes an absolute count, reception adds, transfer needs
  both reserves counted; pending beds list their buyers (never an amount).
- **Sync & unlock** — first online unlock imports a pristine cloud snapshot once
  and stores the local PBKDF2 verifier; later unlocks answer on-device instantly
  and refresh the Supabase session in the background. Offline writes queue in the
  outbox and flush on reconnect (`online` event, visibility return, 15 s cooldown).
- **Linked shop** — owner provisions a second Supabase user linked by
  `shop_links`; the vendeur device mirrors its catalogue through
  `linked_catalogue()` (costs structurally absent), sells into the shared stock
  ledger, and the owner reads its tickets/backing stock in near-real time —
  read-only, separate till, never merged totals.

## Findings surfaced while mapping (documented, not fixed — docs-only pass)

1. `src/App.tsx` is a dead Phase-0 placeholder (nothing imports it; `main.tsx`
   uses `src/app/App.tsx`). Easy delete candidate. — [`src/`](src/codemap.md)
2. Runtime PDF is bespoke; `pdf-lib` is test-only. README's stack table is fine,
   but do not add runtime imports expecting it. — [`report/pdf/`](src/features/report/pdf/codemap.md)
3. `docs/runbook.md:50` claimed the nightly export includes `shop_links`;
   `scripts/backup-cloud.mjs` exports 9 tables without it (nor
   `shop_credentials`). **Runbook corrected** in the ADR 0013 pass. — [`supabase/`](supabase/codemap.md)
4. `domain/dates.formatDayLabel` hardcodes `todayKey(0)`, ignoring
   `dayStartHour` (harmless at the default 0). — [`src/domain/`](src/domain/codemap.md)
5. `PIN_LENGTH = 6` is duplicated in `LockScreen.tsx` and `PinGate.tsx`; there is
   no shared constant. — [`auth/`](src/features/auth/codemap.md), [`settings/`](src/features/settings/codemap.md)
6. `InstallGate`'s preview block is unreachable from `App.tsx`
   (`showPreview={false}` always). — [`install/`](src/features/install/codemap.md)
7. Pre-existing uncommitted edit in `docs/GUIDE-FRERE.md` (Mode de vente lock
   wording) predates/coexists with this pass — left untouched.
8. Several pure helpers (`formatShortDa`, `computeDailySeries`, `bestDay`, …)
   have no production consumer and no test. — [`src/domain/`](src/domain/codemap.md)

## Stock rebuild — ADR 0013 (2026-12-14)

The stock surface was rebuilt on the unchanged ledger (see
[`docs/adr/0013-stock-visible-simple.md`](docs/adr/0013-stock-visible-simple.md)):
one combined total per variant on the home screen (no reserve tabs), beds always
show their order number, order cards (who the bed belongs to) are first-class in
the sheet with call/deliver actions, a guided first-count queue replaces the
per-cell "not counted" wall, and three commands were added (`removeStock`,
`undoStockMovement`, `backfillStockImpact`) plus two corrections (reception is
always a delta; a bed count below named orders is refused and reconciled).
Invariant INV-S1 (`orderTotal === Σ cards + anonymousQty`) is property-tested in
`src/domain/stock-view.test.ts`. Spec and team audits: `.scratch/stock-redesign/`
(`00-spec.md`, `01-architect.md`, `02-bug-audit.md`, `04-brother-scenarios.md`).

**ADR 0014 (same day): nature per sale.** The seller chooses `En stock` /
`Sur Commande` **per sale line** in both shops (preselected from the variant's
default); a variant can hold shelf pieces and pending orders at once, counted
independently (`count_scope`, migration 009 — apply it before deploying). Each
line carries a free note. Changing a variant's default availability is free
again — past movements keep their own meaning. See
[`docs/adr/0014-nature-par-vente.md`](docs/adr/0014-nature-par-vente.md).

**ADR 0015 (same day): stock facile.** The home shows ONE reserve at a time
(memorised Stock 1/Stock 2 switcher) then two visible boxes — counted shelf
pieces and pending orders, a variant may sit in both — plus a collapsed
« Pas encore compté »; the other reserve is named in a micro-line, never
hidden. The item sheet shows both counters of the active reserve as tappable
cards (the tapped section/scope decides the actions; shelf counting is open
to every variant, finished beds included), buyer cards follow the active
reserve, and history/undo/repair collapse into « Détails ». Category tabs and
the combined hero leave the Stock home (search replaces them). Ledger,
scopes and INV-S1 unchanged; no migration. See
[`docs/adr/0015-stock-par-reserve-et-sections.md`](docs/adr/0015-stock-par-reserve-et-sections.md).

**ADR 0016 (same day): product-first navigation.** The two visible sections
of 0015 buried pending orders under the whole shelf list and split each
product in two distant places. The home is now ONE product-first list
(grouped by category, each product once) whose rows carry labelled
`En stock` / `Sur commande` / `À compter` pills for the chosen reserve, under
a **sticky** bar (reserve switcher, search with clear, mode chips:
Tout / type / Sur commande). Search matches name/size/shade/buyer at row
level and reveals otherwise-hidden inactive products. The sheet's reserve
switcher lives in its fixed drawer header. Ledger and INV-S1 unchanged; see
[`docs/adr/0016-stock-navigation-produit-dabord.md`](docs/adr/0016-stock-navigation-produit-dabord.md).

**ADR 0017 (same day): received-after-count detection.** The server stamps
`created_at` from the _originating_ device's clock, so a movement synced
after a count but stamped before it was silently excluded by the baseline.
Mirror rows now carry a local-only first-receipt stamp (`receivedAt`, never
pushed); the projection flags such movements per reserve/scope
(`lateShelfQty`/`lateOrderQty`/`lateCount`) and the Stock home + sheet show
« Reçu après le comptage — à vérifier » (repair = recount). Legacy rows
without stamps never false-flag. Cross-shop scenario matrix + pilot
checklist: [`docs/shop2-stock-matrix.md`](docs/shop2-stock-matrix.md).

## Commands

```bash
npm run dev            # local mode, PIN 123456
npm run typecheck      # tsc -b --force
npm run lint           # oxlint
npm run test           # vitest run
npm run build          # owner PWA (+ service worker)
npm run build:vendeur  # linked-shop build (VITE_ROLE=vendeur)
npm run qa             # Playwright screenshots → .qa-screenshots/
npm run provision:linked && npm run verify:linked
```

Codemap state lives in `.slim/codemap.json` (local change-detection state;
`node scripts/codemap.mjs changes|update --root ./` from the codemap skill).
Regenerate a folder map by re-reading that folder and replacing its `codemap.md`.
