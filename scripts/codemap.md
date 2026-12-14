# scripts/

## Responsibility

The operator and CI toolbox. Nothing here ships in the PWA bundle. The scripts fall into six jobs:

1. **Build the second application** — `build-vendeur.mjs` sets `VITE_ROLE=vendeur` and runs Vite.
2. **Visual QA** — `qa-screenshots.mjs` (owner app, five passes) and `qa-vendeur.mjs` (linked-shop app,
   policy assertions), plus `staging-smoke.mjs` (real preview/staging tenant).
3. **Provision the linked shop** — `provision-linked-shop.mjs`.
4. **Verify cloud state** — `verify-linked-shop.mjs` (RLS/cost invariants), `verify-catalogue.mjs`
   (seed vs `catalogue.json`).
5. **PIN tooling** — `hash-pin.mjs`, `backfill-pin-credential.mjs`.
6. **Data + operations** — `generate-seed-sql.mjs`, `generate-icons.py`, `backup-cloud.mjs`.

All `.mjs` files are ESM run by Node 22, use top-level `await`, read secrets **only** from
`process.env`, print human lines plus a final JSON summary where it matters, and signal failure with a
non-zero exit code.

## Design

- **Secrets never touch disk or logs.** `SUPABASE_SERVICE_ROLE_KEY`, `SHOP_PASSWORD`,
  `LINKED_PASSWORD` and hashes are read from the environment; output is limited to emails, ids, status
  codes, counts and `ok/FAIL` lines.
- **Idempotence everywhere.** Provisioning upserts (`resolution=merge-duplicates`), backfill upserts and
  reads back, seed generation rewrites the same deterministic UUIDs, `qa-screenshots` wipes
  `.qa-screenshots/` before a run.
- **Two kinds of "local-first" build.** `qa-screenshots` and `qa-vendeur` spawn `npm run build` /
  `scripts/build-vendeur.mjs` with `VITE_SUPABASE_URL=''`, `VITE_SUPABASE_ANON_KEY=''` and
  `VITE_ALLOW_LOCAL=1`: process env beats `.env.local`, so QA can never hit the real cloud.
- **Preview servers are started as `node node_modules/vite/bin/vite.js preview --strictPort`**, not
  through `npm run preview`, so the tracked pid is the real server; on Windows `taskkill /T /F` cleans
  the tree. Ports: 4173 (owner QA), 4174 (vendeur QA).
- **Assertions are hard failures.** QA writes `report.json`, exits `2` on layout/PDF regressions;
  verify scripts exit `1`; `backup-cloud` is the one script that exits `0` when secrets are missing
  (forks stay green).
- **Playwright contexts mirror the target device**: 390×844 (also 375×812, 430×932), DPR 2,
  `Africa/Algiers`, `fr-FR`/`ar-DZ`, `reducedMotion: 'reduce'`, light/dark via `colorScheme`.
- **UI is driven by accessible names** (French and Arabic labels) and a few `data-*` hooks
  (`[data-sold-line]`, `[data-delete-sale]`, `[data-delete-confirm]`, `[data-chart-bucket]`,
  `[data-stock-row]`, `[data-stock-empty]`), so the scripts test the real screens, not internals.

## Flow

**`qa-screenshots.mjs` (`npm run qa`)**

`rm -rf .qa-screenshots` → `buildLocal()` (owner build, forced local env) → `vite preview :4173` →
wait for HTTP 200 (60 s) → Chromium.

1. `installGateShot`: iPhone 18 Safari UA, expects "Installez Drahmi sur votre iPhone", shot
   `01-ios-install-gate`.
2. Five passes: 390×844 light (canonical), 390×844 dark (canonical), 375×812 light, 430×932 light,
   390×844 light **without demo data** (empty-stock state).
3. Canonical light pass walks the real flows: lock screen (wrong PIN `000000`, then `123456`),
   onboarding, sale sheet (−2 000 DA six times → pending cost), Avance mode, Vendu + undo toast, Journal
   (drawer, À encaisser, sale detail, delete sheet, Sortie caisse), Bilans (chart buckets, Ce mois/Tout
   callouts, sold items, rankings, delete sheet, PDF), Stock (both reserves, item sheet), Vente libre
   cost numpad, Réglages (PIN gate, categories, product editor).
4. Arabic canonical pass: switch language, Journal/Bilans/Stock/sale sheet/settings, Arabic PDF.
5. `measure()` records `overflowX`, clipped `h1/h2`, primary button height; `downloadReportPdf()`
   validates the PDF (`%PDF-`, ≥20 KB, ≥2 pages, A4 MediaBox, filename `drahmi-bilan-YYYY.pdf`).
6. `vendu-button` must be ≥56 px, `stock-empty-visible` must be present in the no-demo pass.
7. Writes `.qa-screenshots/report.json`; exit `2` if any failure; always kills the preview.

**`qa-vendeur.mjs` (`npm run qa:vendeur`)** — same build/preview pattern with `VITE_ROLE=vendeur`
(`scripts/build-vendeur.mjs`), on :4174. Unlocks with `123456`, then asserts: `Vendre` and `Mes ventes`
tabs visible; no `Bilans`/`Réglages` buttons; a catalogue state card (loading/offline/empty) instead of a
blank grid; the **whole body text** matches none of
`/\bFayda\b|Prix d[’']achat|\bCaisse\b|\bBilans\b|\bJournal\b|Bénéfice|Ras El Mal/i`; no horizontal
overflow; visible buttons ≥44 px; `Mes ventes` hides `Ce mois`/`Tout` behind "Autres vues" and a chosen
wide view joins the tabs. Shots: `vendeur-00-lock`, `-01-catalogue`, `-03-sales`, `-02-dark`.

**`staging-smoke.mjs` (`npm run smoke:staging`)** — needs `STAGING_URL` + `STAGING_PIN`. Opens
`/?preview=1`, enters the PIN, finishes onboarding if needed, checks the catalogue is home and a sync
status is rendered, sells `Vitality`, checks the sale in the Journal, **reloads** and re-checks
(local-first persistence), unlocks Réglages, switches to Arabic and checks `الحسابات`. Shots
`staging-01-sale-sheet`, `-02-journal`, `-03-arabic`, `staging-error` on throw; exit `1` on failure.

**`provision-linked-shop.mjs` (`npm run provision:linked`)** — env `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `OWNER_EMAIL`, `LINKED_EMAIL`, optional `LINKED_PASSWORD`,
`LINKED_LABEL` (default `Boutique 2`), `LINKED_PIN_HASH`. Validates URLs/emails and refuses identical
owner/linked emails. Pages `auth/v1/admin/users` (200/page, ≤50 pages), creates the missing account with
`email_confirm: true` (requires `LINKED_PASSWORD`), upserts `shop_links(owner_id, linked_id, label)`,
and — only when `LINKED_PIN_HASH` matches `^pbkdf2\$sha256\$…$` — upserts `shop_credentials`. Prints a
JSON summary with the next deployment steps; no secret is echoed.

**`verify-linked-shop.mjs` (`npm run verify:linked`)** — signs in both accounts with the anon key and
runs read probes: linked cannot read `shop_links` or owner `sales`; `rpc/linked_catalogue` answers, has
**no cost key anywhere** (recursive key scan), and carries products+variants; linked shop has no
`variants` rows and no non-null `sale_lines.cost_da`; owner reads the link, linked sales, linked
payments and linked stock; the stock row has no cost key and no `_da` column; linked cannot read owner
stock. `WRITE_PROBE=1` adds six negative-write probes (deliberately missing a required column, so a
leaked policy would still fail on NOT NULL and store nothing). Exit `1` on any failure.

**`verify-catalogue.mjs`** — service role; loads `src/data/catalogue.json`; picks the shop from
`SHOP_ID` or `SHOP_EMAIL` (via admin users), or proceeds only when the project has exactly **one**
`shop_settings` row. Compares product count, variant count, each model's `family`, each offered size's
`sell_price_da`, rejects sizes that should not exist and **any non-NULL `cost_price_da`**. Exit `1` on
mismatch.

**`backup-cloud.mjs`** — no secrets → prints a notice and exits `0`. Else exports, in parent-first
order, `shop_settings`, `products`, `variants`, `stock_movements`, `sales`, `sale_lines`,
`sale_payments`, `cash_movements`, `day_closings` with `Range: <start>-<end>` pagination (1000
rows/page, 416 = end), 30 s timeout per request, then writes
`<BACKUP_DIR|.backups>/backup-<timestamp>.json` atomically (`*.tmp` + rename) with
`{generatedAt, counts, tables}`. Any HTTP/network/parse error exits `1` and leaves no partial file.

**`backfill-pin-credential.mjs`** — requires `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SHOP_EMAIL`,
`ACCESS_CODE_HASH`; validates the hash shape, upserts `shop_credentials` for that email, then re-reads
the row and fails if it is missing. Run once after migration 004.

**`hash-pin.mjs`** — `node scripts/hash-pin.mjs <6 digits>` → prints
`pbkdf2$sha256$210000$<saltHex>$<hashHex>` using `node:crypto` `pbkdf2Sync` + `randomBytes(16)`. The
value for `ACCESS_CODE_HASH` / `LINKED_PIN_HASH` / a manual `shop_credentials` row.

**`generate-seed-sql.mjs`** — reads `src/data/catalogue.json`, maps model _i_ to product id
`…0101+i` (padded) and each offered size to variant id `…0201+n`, skips `null` prices, always writes
`null::bigint` costs and the model's `availability`, and overwrites `supabase/seed.sql` with the guard +
three inserts. Prints model/variant counts.

**`generate-icons.py`** — Pillow; draws the bed glyph (obsidian canvas, emerald mattress, amber/soft
pillows) at 4× supersampling and writes `public/pwa-192x192.png`, `pwa-512x512.png`,
`pwa-maskable-512x512.png` (inset 0.28, no corner radius) and `apple-touch-icon.png` (180 px, flattened
RGB because iOS masks corners itself).

**`build-vendeur.mjs`** — sets `process.env.VITE_ROLE = 'vendeur'` then `await build()`; cross-platform
(no shell `VAR=value` prefix), so the role is fixed when the bundle is built; `src/lib/role.ts` reads
`import.meta.env.VITE_ROLE` at call time and treats anything but `'vendeur'` as `'owner'`.

## Integration

- **npm scripts** (`package.json`): `qa` → `qa-screenshots.mjs`, `qa:vendeur` → `qa-vendeur.mjs`,
  `smoke:staging` → `staging-smoke.mjs`, `provision:linked` → `provision-linked-shop.mjs`,
  `verify:linked` → `verify-linked-shop.mjs`, `build:vendeur` → `build-vendeur.mjs`. `verify-catalogue`,
  `backup-cloud`, `backfill-pin-credential`, `hash-pin`, `generate-seed-sql` and `generate-icons.py` are
  invoked directly.
- **CI** (`.github/workflows/ci.yml`): `npm run typecheck`, `typecheck:api`, `format:check`, `lint`,
  `test`, `build`, Playwright Chromium install, `npm run qa`, `npm run build:vendeur`, `npm run qa:vendeur`,
  then uploads `.qa-screenshots/` with `include-hidden-files: true` (always, 7 days).
- **Nightly backup** (`.github/workflows/backup.yml`): 02:25 UTC cron + manual dispatch; skips with a
  notice when secrets are absent; runs `node scripts/backup-cloud.mjs`; uploads
  `.backups/backup-*.json` (hidden folder, `include-hidden-files: true`, 30 days).
- **Database contracts**: `hash-pin`/`backfill`/`provision` write the format `api/_lib/pin.ts` verifies;
  `verify-linked-shop` probes the RLS of migrations 006/007; `verify-catalogue` checks
  `seed.sql`/`catalogue.json`; `backup-cloud` reads the nine exported tables.
- **Docs**: `docs/runbook.md` documents the vendeur provisioning order, the backup/restore procedure and
  the "migrations before app" rule these scripts assume.

## File inventory

| File                                  | Exports/creates                                                                                                                                                                                                                                               | Role                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `scripts/build-vendeur.mjs`           | runs Vite `build()` with `VITE_ROLE=vendeur`                                                                                                                                                                                                                  | Produces the linked-shop bundle in `dist/` (second Vercel project / `qa:vendeur`).                |
| `scripts/qa-screenshots.mjs`          | `.qa-screenshots/*.png`, `report.json`; internal `startPreview`, `buildLocal`, `stopPreview`, `waitForServer`, `shot`, `tapPin`, `completeOnboarding`, `measure`, `openProduct`, `openDeleteSheet`, `downloadReportPdf`, `runPass`, `installGateShot`, `main` | Full visual QA of the owner app: 5 passes, layout invariants, PDF validation, exit 2 on failure.  |
| `scripts/qa-vendeur.mjs`              | `vendeur-*.png`; internal `buildVendeur`, `startPreview`, `stopPreview`, `waitForServer`, `tapPin`, `screenshot`, `check`, `checkNoMoney`                                                                                                                     | Policy + visual QA of the vendeur build: two tabs, no money word anywhere, 44 px targets.         |
| `scripts/staging-smoke.mjs`           | `staging-*.png`; inline `isHome`, `finishOnboardingIfNeeded`, `check`                                                                                                                                                                                         | End-to-end smoke against preview/staging: unlock, sale, Journal, reload persistence, Arabic.      |
| `scripts/provision-linked-shop.mjs`   | JSON summary; internal `api`, `listUsers`, `findOrCreateUser`, `upsert`, `main`                                                                                                                                                                               | Creates/finds the employee account, upserts `shop_links`, optional `shop_credentials`.            |
| `scripts/verify-linked-shop.mjs`      | JSON `{checks, failures}`; internal `check`, `signIn`, `rest`, `hasCostKey`, `probe`, `main`                                                                                                                                                                  | Proves the linked-shop RLS invariants and the absence of any cost in catalogue/stock.             |
| `scripts/verify-catalogue.mjs`        | exit code + one-line summary; internal `shopIdForEmail`                                                                                                                                                                                                       | Compares the cloud catalogue to `src/data/catalogue.json` (counts, prices, families, NULL costs). |
| `scripts/backup-cloud.mjs`            | `.backups/backup-<timestamp>.json`; internal `fail`, `fetchPage`, `fetchTable`, `main`                                                                                                                                                                        | Paginated PostgREST export of the nine app tables, atomic write, no secret persisted.             |
| `scripts/backfill-pin-credential.mjs` | one `shop_credentials` row (validated by read-back)                                                                                                                                                                                                           | One-off backfill of the PIN hash from `ACCESS_CODE_HASH` after migration 004.                     |
| `scripts/hash-pin.mjs`                | prints `pbkdf2$sha256$210000$<salt>$<hash>`                                                                                                                                                                                                                   | Generates `ACCESS_CODE_HASH` / `LINKED_PIN_HASH` values.                                          |
| `scripts/generate-seed-sql.mjs`       | rewrites `supabase/seed.sql`; internal `uuid`, `sqlString`, `familyOf`                                                                                                                                                                                        | Regenerates the seed from the canonical catalogue JSON.                                           |
| `scripts/generate-icons.py`           | `public/pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`; internal `_draw_bed`, `main`                                                                                                                                 | Draws the PWA/apple icons from the favicon geometry with Pillow.                                  |
| `scripts/codemap.md`                  | —                                                                                                                                                                                                                                                             | This file.                                                                                        |

## Root/build config (for the atlas)

- **`package.json`** — `"type": "module"`; scripts `dev`/`build` (`tsc -b && vite build`)/`preview`/
  `typecheck`/`lint` (oxlint)/`test` (vitest run)/`qa`/`qa:vendeur`/`smoke:staging`/`provision:linked`/
  `verify:linked`/`typecheck:api`/`format(:check)`; runtime deps React 19, Base UI, Tailwind 4, `idb`,
  `zustand`, `motion`, hugeicons; dev deps Vite 8, `vite-plugin-pwa`, Vitest 5, Playwright, `pdf-lib`,
  TypeScript 7.
- **`vite.config.ts`** — plugins `react()`, `tailwindcss()`, `VitePWA` (`registerType: 'autoUpdate'`,
  standalone/portrait manifest, theme `#0b0c0e`, background `#f6f6f7`, three PNG icons + maskable,
  workbox `navigateFallback: '/index.html'`); alias `@ → ./src`; `build.chunkSizeWarningLimit: 800`;
  Vitest `jsdom` + `src/test/setup.ts`, `restoreMocks`, and `.scratch/**` excluded so local probes never
  turn CI red.
- **`vercel.json`** — framework `vite`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, SPA
  rewrite `/(.*) → /index.html`; global + `/api/*` security headers (CSP with `connect-src
https://*.supabase.co`, nosniff, no-referrer, DENY framing, noindex, same-origin COOP),
  `Cache-Control: no-store` on `/api/*`, no-cache on `sw.js`/`manifest.webmanifest`, immutable
  `/assets/*`. (The vendeur project is a separate Vercel project built with `npm run build:vendeur`.)
- **`tsconfig.json`** — solution file, `files: []`, references `tsconfig.app.json` +
  `tsconfig.node.json` (so `tsc -b` builds both).
- **`tsconfig.app.json`** — ES2023, bundler resolution, `jsx: react-jsx`, `strict`,
  `noUncheckedIndexedAccess`, `noUnusedLocals/Parameters`, `erasableSyntaxOnly`, `noEmit`; `types:
["vite/client"]`; `paths: {"@/*": ["./src/*"]}`; includes `src`.
- **`tsconfig.node.json`** — Node types, `module: nodenext`, strict + unused checks, `noEmit`; includes
  only `vite.config.ts`.
- **`tsconfig.api.json`** — separate program for Edge functions: ES2023 + DOM libs, bundler resolution,
  `types: ["node", "vitest/globals"]`, strict/`noUncheckedIndexedAccess`, `noEmit`; includes
  `api/**/*.ts` and `tests/api/**/*.ts`; run by `npm run typecheck:api`.
- **`index.html`** — `lang="fr"`, viewport with `viewport-fit=cover`, light/dark `theme-color`
  (`#f6f6f7`/`#0b0c0e`), Apple standalone meta (`black-translucent`, title `Drahmi`), phone-number
  auto-detection off, favicon + apple-touch-icon, mounts `#root` and loads `/src/main.tsx`.
- **`components.json`** — shadcn/coss registry config: `style: new-york`, no RSC, TSX, Tailwind CSS at
  `src/index.css`, `baseColor: neutral`, `cssVariables: true`, `iconLibrary: lucide`, `rtl: true`,
  aliases `@/components`, `@/lib/utils`, `@/components/ui`, `@/lib`, `@/hooks`, registry
  `@coss → https://coss.com/ui/r/{name}.json`.
