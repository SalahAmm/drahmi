# src/features/

## Responsibility

The **presentation layer** of the Drahmi PWA: one folder per operator surface. Each folder owns its screens, drawers, local UI state and the small pure helpers that only it needs. Features:

- render the Zustand store and the domain projections;
- send every write through store actions (never IndexedDB directly);
- enforce the FR/AR, 390 × 844, 48 px-target, no-hidden-money design rules;
- apply the role split (`owner` vs `vendeur`) without duplicating business rules.

Business rules (money, dates, metrics, options, stock ledger, linked reports) live in `src/domain/`; persistence and sync in `src/data/`; shared state in `src/state/`. A feature may import down into those layers and sideways into another feature only for an explicitly shared component (documented below). Nothing in `domain/`, `data/` or `state/` imports a feature.

## Design

### Screen + sheet pattern

- A **tab screen** is a plain exported component with no props (`SellScreen`, `JournalScreen`, `InsightsScreen`, `StockScreen`, `LinkedShopScreen`, `VendeurSalesScreen`). It is memoised and/or lazy-loaded by `AppShell` and stays mounted once visited (`hidden` toggling), so switching tabs does not rebuild metrics/charts.
- Detail/mutation flows are **coss `Drawer` sheets** (`SaleSheet`, `SortieSheet`, `ClosingSheet`, `SaleDetailSheet`, `StockItemSheet`, `DeleteSaleSheet`, `LinkedSaleSheet`, settings overlays). The sheet is controlled by the screen's local state and re-reads the store after each write.
- Async writes are guarded by a `pending` ref / `busy` state (a `setState` is not synchronous): one movement, one closing, one sale, one exchange, one deletion. Failures keep the sheet open and show `toast.error`; success shows a translated toast.
- Shared primitives only: `@/components/controls` (`FilterTabs`, `Numpad`, `PinPad`, `MoneyDual`, `SectionLabel`, `DeltaPill`, `StatusPill`), `@/components/brand` (`ProductEmblem`, `BrandMark`, `Wordmark`, `EmptyState`), `@/components/ui/*` (drawer, toast, spinner, skeleton). No second component system.

### Role split

- `isVendeur()` (`src/lib/role.ts`, evaluated at call time, default `owner`) switches builds. The vendeur gets exactly two tabs (Vendre + Mes ventes) and never loads owner chunks; no gear, no Bilans, no Stock, no Boutique 2, no onboarding.
- The vendeur sees ticket prices and restes but **no daily/period totals, no Fayda, no purchase price, no stock quantity**. The linked catalogue mirror (`linked_catalogue()`) carries no cost; `SaleDetailSheet mode="vendeur"` hides the margin/refund/cost panels, and `SaleSheet` hides the margin and cost blocks and submits `costDa: null`.
- Owner-only surfaces: cockpit in `sell`, Bilans (`insights`), Stock (`stock`), settings gear, Boutique 2 (`linked`, only when a link exists), report export.

### Local-first boundaries

- Feature → `useAppStore` selector/action → `repo.*` → IndexedDB transaction + outbox row(s) → background sync. The UI never awaits the network; `refresh()` re-reads the snapshot after each write.
- Read-only mirrors (`linked-shop`, `vendeur-catalogue`, `stock-link`) are fetched into IndexedDB; features read them through `useLinkedShopStore` / the store snapshot.
- Pure projections used by features: `buildSaleViews` / `computeMetrics` (`metrics`), `buildStockIndex` / `cellQtyOf` / `pendingQtyOf` (`stock`), `groupBySize` / `groupByFamily` / `lineVariantLabel` (`options`), `rangeFor` / `todayKey` (`dates`), `formatDa` / `formatDual` (`money`).
- Every screen is bilingual FR/AR through `useI18n().t`; RTL uses logical utilities and LTR isolation for money and sizes. No English strings, no missing keys (tested by `i18n/index.test.ts`).

### Feature-to-feature imports (deliberate, small)

- `journal` → `sell/OptionPicker` (the single size/colour picker) and `sales/useVoidSale`.
- `insights` → `sales/DeleteSaleSheet`.
- Composition: `app/App.tsx` composes `auth`, `install`, `onboarding` and `app/AppShell`; `AppShell` composes `sell`, `journal`, `insights`, `stock`, `linked`, `settings`.

## Flow

### App gate (`src/app/App.tsx`)

`init()` loads the snapshot; while loading the app shows `Splash` (`ready === false`). Then, in order:

1. `loadError` → `LoadError`;
2. iOS not installed and not preview → `InstallGate`;
3. locked → `LockScreen` (6-digit PIN, offline verifier after the first online unlock);
4. owner not onboarded → `Onboarding` (language + 3 slides); the vendeur skips it;
5. `AppShell`.

### Navigation (`src/app/AppShell.tsx`)

- Owner dock: `Vendre`, `Journal`, `Bilans`, `Stock`, plus `Boutique 2` only when `useLinkedShopStore().link` exists. Vendeur dock: `Vendre`, `Mes ventes`.
- `Journal` renders `JournalScreen` (owner) or `VendeurSalesScreen` (vendeur) from the same tab id.
- Settings is a full-screen overlay behind the gear (owner only), lazily preloaded on tap.
- Owner-only tabs are wrapped in `ErrorBoundary`; the sell tab is always mounted.

### Daily user journeys

- **Sell**: `Vendre` → tap a model → optional size/couleur/nuance → `Quel stock ?` → `VENDU` → local write + undo toast. Free sale from the bottom tile. Loss guarded by motif + 700 ms hold. Avance/commande from the cash/avance toggle.
- **After the sale**: `Journal` → collect a reste, exchange a size/colour, mark a bed delivered, refund/cancel, delete/restore a mistake, enter a missing purchase cost, close the day, record a cash out; `Bilans` → KPIs, charts, rankings, period report PDF, delete a mistaken sale.
- **Stock** (owner): two reserves, per-size/per-shade counts, receptions, transfers, pending bed orders with buyer.
- **Boutique 2** (owner, when linked): read-only sales/insights/products and a read-only ticket, plus a balance PDF; the owner never writes into the linked shop.
- **Vendeur**: sells from the mirrored catalogue and manages his own tickets (collect reste, exchange, deliver, delete a mistake) without ever seeing a cost or an aggregate.

### Data flow of a write

UI intent → store action → repo transaction. The domain is not mutated by React: every number rendered is recomputed from rows (`buildSaleViews`, `computeMetrics`, `buildStockIndex`). Mutations append/rewrite rows and enqueue outbox items, then `refresh()` re-renders every mounted screen from the new snapshot.

## Integration

| Feature folder | Mounted / consumed by                                                       | Main external dependencies                                                                                                                            |
| -------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`         | `App.tsx` (locked state)                                                    | `state/store` (`unlock`, `lock`, `authNotice`), `data/pin-verifier`, `components/controls/PinPad`                                                     |
| `insights`     | `AppShell` (Bilans tab, owner)                                              | `state/hooks` (`useSaleViews`, `usePeriodMetrics`, `useTopEntries`), `domain/metrics`, `features/sales/DeleteSaleSheet`, `features/report/pdf` (lazy) |
| `install`      | `App.tsx` (iOS, not standalone)                                             | `lib/device`, i18n only                                                                                                                               |
| `journal`      | `AppShell` (Journal tab; `VendeurSalesScreen` for vendeur)                  | `state/store` + `useSaleViews`, `domain/metrics`/`dates`/`options`, `features/sell/OptionPicker`, `features/sales/useVoidSale`                        |
| `linked`       | `AppShell` (Boutique 2, owner, when linked)                                 | `state/linked-shop`, `domain/linked-stats`/`linked-report`, `features/report/pdf` (lazy)                                                              |
| `onboarding`   | `App.tsx` (owner, not onboarded)                                            | `state/store.updateSettings`, i18n                                                                                                                    |
| `report`       | lazy `import()` from `insights/RevenueReport` and `linked/LinkedShopScreen` | `domain/metrics`/`linked-report`, canvas + custom PDF writer                                                                                          |
| `sales`        | `insights` (`DeleteSaleSheet`), `journal` (`useVoidSale`)                   | `state/store` (`voidMistakenSale`, `restoreVoidedSale`), `domain/metrics`                                                                             |
| `sell`         | `AppShell` (Vendre tab, both roles)                                         | `state/store` + `useStockIndex`/`usePeriodMetrics`, `domain/options`/`stock`/`metrics`, `data/vendeur-catalogue`, `lib/stock-source`/`role`           |
| `settings`     | `AppShell` overlay (owner gear)                                             | `state/store` (products, settings, backup, PIN, admin), `state/linked-shop`, `domain/options`/`money`, `data/*` via store                             |
| `stock`        | `AppShell` (Stock tab, owner)                                               | `state/hooks/useStockIndex` + `useBedOrders`, `state/linked-shop`, `domain/stock`/`options`, `state/store` stock actions                              |

Cross-cutting invariants enforced across features: integer DA everywhere; `tabular-nums`; 48 px minimum targets (VENDU 64 px); no horizontal overflow at 375; safe-area insets; semantic colours (emerald = Fayda/success, amber = purchase cost/pending, crimson = loss/cash-out only); no hidden amounts on the owner side; no hard delete; the stock never carries money.

## File inventory

| Folder        | Files                                                                                                                     | Role                                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codemap.md`  | —                                                                                                                         | This map.                                                                                                                                                                                                            |
| `auth/`       | `LockScreen.tsx`                                                                                                          | 6-digit PIN lock: local-first unlock, offline verifier after the first online success, lockout countdown, auth notices, splash skeleton.                                                                             |
| `insights/`   | `InsightsScreen.tsx`, `RevenueReport.tsx`, `SpendChart.tsx`, `chart-geometry.ts`, `chart-labels.ts`                       | Owner Bilans: KPIs vs previous period, encaissé bars + Fayda line chart, sold items and rankings, period revenue report (PDF, lazy), delete-a-sale entry point.                                                      |
| `install/`    | `InstallGate.tsx`                                                                                                         | iOS "Add to Home Screen" gate (Share → Add), with preview bypass.                                                                                                                                                    |
| `journal/`    | `JournalScreen.tsx`, `JournalSheets.tsx`, `VendeurSalesScreen.tsx`                                                        | Owner Journal + cash-out/closing/ticket sheets; the vendeur's own-tickets screen. Birthplace of the post-sale actions (collect, exchange, deliver, refund, delete/restore, cost).                                    |
| `linked/`     | `LinkedShopScreen.tsx`, `LinkedSaleSheet.tsx`                                                                             | Read-only "Boutique 2": sales, insights, products, balance export, read-only ticket. Owner never writes into the linked shop.                                                                                        |
| `onboarding/` | `Onboarding.tsx`                                                                                                          | First-run language choice + three bilingual value slides; sets `onboarded`.                                                                                                                                          |
| `report/`     | `pdf/index.ts`, `pdf/layout.ts`, `pdf/pdf-writer.ts`, `pdf/render-report.ts`, `pdf/render-linked-report.ts`               | Canvas-rendered revenue and linked-shop PDF reports with a minimal PDF writer; one lazy chunk.                                                                                                                       |
| `sales/`      | `DeleteSaleSheet.tsx`, `useVoidSale.ts`                                                                                   | Shared traceable deletion flow (Bilans sheet + Journal hook) with undo, loss/under-cost guards, no cash movement.                                                                                                    |
| `sell/`       | `SellScreen.tsx`, `SaleSheet.tsx`, `OptionPicker.tsx`, `option-picker.ts`                                                 | Vendre tab (owner cockpit + catalogue, vendeur mirror), the sale sheet (cart, reserve, negotiation, avance, loss guardrail, free sale) and the single size → couleur → nuance picker with its pure resolution rules. |
| `settings/`   | `SettingsScreen.tsx`, `ProductEditor.tsx`, `CategoriesSettings.tsx`, `EmblemPicker.tsx`, `PinGate.tsx`, `settings-ui.tsx` | PIN-gated admin: shop identity, language/theme/currency/day start/float, catalogue and colours/nuances editor, categories, emblems, linked PIN, backup export/import, reset.                                         |
| `stock/`      | `StockScreen.tsx`, `StockSheets.tsx`, `stock-ui.tsx`                                                                      | Owner Stock: two reserves, count/receive/transfer, per-size and per-shade quantities, pending bed orders with buyers, rupture/uncounted states (no money, no crimson).                                               |

### Test coverage by feature (filenames only; per-folder detail in each subfolder map)

| Folder        | Suites                                                                                                                                                                                                        | What they guard                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth/`       | `LockScreen.test.tsx`                                                                                                                                                                                         | PIN entry, error/lockout, offline-first unlock.                                                                                                                |
| `insights/`   | `InsightsScreen.test.tsx`, `SpendChart.test.tsx`, `chart-geometry.test.ts`                                                                                                                                    | KPI rendering, chart series/geometry, period switching, delete entry.                                                                                          |
| `journal/`    | `JournalSheets.test.tsx`, `journal-fixes.test.tsx`, `journal-colors.test.tsx`, `VendeurSalesScreen.test.tsx`                                                                                                  | Exchange/refund/delivery/delete flows, no double refund, colour snapshots, vendeur restrictions, filters and midnight rollover.                                |
| `linked/`     | `LinkedShopScreen.test.tsx`                                                                                                                                                                                   | Read-only views, reporting, payload tolerance.                                                                                                                 |
| `report/pdf/` | `layout.test.ts`, `pdf-writer.test.ts`                                                                                                                                                                        | Page layout and PDF byte structure.                                                                                                                            |
| `sales/`      | `DeleteSaleSheet.test.tsx`                                                                                                                                                                                    | Variant labels and blocked deletions in the confirm sheet.                                                                                                     |
| `sell/`       | `SellScreen.test.tsx`, `SaleSheet.test.tsx`, `sale-lines.test.tsx`, `sale-fixes.test.tsx`, `sale-colors.test.tsx`, `SaleSheet.vendeur.test.tsx`, `option-picker.test.ts`                                      | Catalogue/mirror states, reserve selection, negotiation, ghost lines, loss guardrail, free sale, multi-line, colours, vendeur restrictions, picker resolution. |
| `settings/`   | No direct suite for `SettingsScreen`; `ProductEditor.test.tsx`, `product-colors.test.tsx`, `product-editor-fixes.test.tsx`, `CategoriesSettings.test.tsx`, `PinGate.test.tsx`, `LinkedPinChangeCard.test.tsx` | Catalogue editor, colours/nuances, categories, admin PIN, linked PIN.                                                                                          |
| `stock/`      | `StockScreen.test.tsx`, `stock-shades.test.tsx`, `stock-v3.regression.test.tsx`, `stock-v4.regression.test.tsx`                                                                                               | Counts/receptions/transfers, shade display, pending orders, V3/V4 regressions.                                                                                 |
