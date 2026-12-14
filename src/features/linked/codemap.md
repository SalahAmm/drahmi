# src/features/linked/

## Responsibility

The owner's **read-only** view of the linked shop ("Boutique 2" — the second store run by an employee): tickets, balances and sold products for one period, plus a PDF export. This folder only **reads** the cloud window cached by `state/linked-shop.ts`; it never writes IndexedDB, never touches the outbox, and never mutates the linked shop. It also shows **no purchase price, no cost, no Fayda, no charges and no cashier** — the linked shop stores none of them (ADR 0010), so the screen cannot leak what it does not have.

Two files: the tab root with its three panels, and the read-only ticket drawer.

## Design

### Root screen state and honesty gates

`LinkedShopScreen` composes five pieces of store state (`link`, `snapshot`, `loading`, `stale`, `error`, `refresh`) with local UI state (`view`, `period`, `selectedSaleId`, `generatingPdf`) and derives everything else from the snapshot.

- `view`: `sales` | `insights` | `products`.
- `period`: `today` | `7d` | `month` | `year` — via `linkedRange(period, settings.dayStartHour)` from `domain/linked-stats` (business day aware; `year` = Jan 1 → today).
- The range is recomputed **on every render** (deliberately not memoised): a screen left open past midnight must not keep "Aujourd'hui" on yesterday. `reload` re-reads the clock when it runs, so an app returning to the foreground fetches the new day.
- Refresh triggers: mount/`link` change, every period change (`reload` identity), and `visibilitychange` when the document becomes visible. A `RefreshCw` button calls `reload` manually and spins while `loading`.
- `selectedSaleId` resets whenever `from`/`to` changes: a fiche must never stay open over a window its ticket does not belong to.

**Window integrity gate** — the core design rule:

```
windowReady  = snapshot !== null && snapshot.from === from && snapshot.to === to
readySnapshot = windowReady ? snapshot : null
differentWindow = snapshot !== null && !windowReady
failed = error && !windowReady
```

No panel ever renders data from a snapshot that covers another period. While the requested window is loading, a skeleton (`role="status"`, `linked.loading`) is shown; if the last read failed with no snapshot at all, an error card (`linked.error` + retry) replaces it. If a snapshot exists but for another window (e.g. the period was just switched, or offline after a period switch), a `CalendarClock` banner states which window is on screen (`linked.otherWindow {from, to}`) and the period tabs are greyed (`opacity-60`) but remain selectable. `stale` shows a `CloudOff` banner with the fetch time (`linked.offline {time}`), and `readySnapshot.truncated` shows `linked.truncated` (the cloud read hit its 3 000-ticket cap, so totals are a lower bound).

### Data derivation (all pure, all in `domain/linked-stats`)

```
snapshot.sales/lines/payments
  → buildSaleViews(...)                      [domain/metrics]  one SaleView per ticket
  → tickets  = views sorted newest first (createdAt desc, id asc tie-break)
  → totals   = linkedTotals(views)           ca · collected · remaining · tickets · basketDa
  → days     = linkedDailySeries(views, from, to)     (gaps included)
  → months   = linkedMonthlySeries(views, from, to)   (window months, gaps included)
  → soldLines = linkedSoldLines(views)       one row per line, newest ticket first
  → topProducts / topSizes = linkedTopProducts/TopSizes(views, 5)
  → selectedView = views.find(id)
```

Every helper skips `view.canceled`: a canceled ticket stays **visible** as a trace but out of every total, count and ranking (same rule as the owner's shop). `linkedTotals.remaining` is the sum of `resteDa`; `ca`/`collected`/`remaining` are integer dinars.

### Header and banners

Read-only eyebrow `linked.readOnly`, title `link.label || t('linked.title')` (the store normalises the DB placeholder away, so Arabic never shows a French "Boutique 2"), subtitle `link.shopName ?? t('linked.subtitle')`, refresh button. Banners are stacked before the tabs: stale (offline), different window, truncated, error.

### Panel 1 — Ventes (`sales`)

- Two KPI cards: `linked.collected` and `linked.remaining`, rendered with `MoneyDual` (DA first or Mlayen first per `settings.currency`, conversion below).
- `linked.separate`: explicit note that this cash is separate from the owner's own shop.
- Section label = period name + live-ticket count (`linked.saleOne` / `linked.salesCount {n}`), computed as `views.filter(v => !v.canceled).length`.
- Empty state `linked.empty`; otherwise a list of `SaleTile`.
- **`SaleTile`**: emblem of the first line, ticket title = distinct model names joined `·` (AR names in Arabic), variants (`lineVariantLabel`, de-duplicated, empty ones dropped) + client name, time; `MoneyDual` total right-aligned. A canceled tile is dimmed (`opacity-55`) and shows `journal.deletedMistake`/`journal.canceled` + `linked.excludedTotals` chips instead of any paid/reste claim. A live tile shows the `orderState` chip (`journal.delivered` / `journal.order`) and/or `linked.remaining` + `resteDa` when there is a remainder.
- Tapping a tile sets `selectedSaleId` → `LinkedSaleSheet`.

### Panel 2 — Bilans (`insights`)

Read-only analytics of the same window; the **only action in the whole tab** is the PDF export, and it cannot exist without a sale.

- Section header carries `ExportPdfButton` (label + download icon, spinner while `aria-busy`), `disabled` when `totals.tickets === 0 || generating`.
- Empty (`linked.insightsEmpty`) when no ticket.
- Hero: `insights.totalSold` = `formatNumber(totals.ca)` + `money.da`, and the ticket count.
- Four `KpiCard`s: `linked.collected`, `linked.remaining`, `insights.basket` (`MoneyDual` each), `journal.sales` (`totals.tickets` as a plain number).
- Chart card: `linked.perMonth` when `period === 'year'` (bars = `months[].ca`) else `linked.perDay` (bars = `days[].ca`). `LinkedBars` is a plain DOM bar strip: `role="img"` with `"label — n unit"`, fixed `h-28`, each bar `Math.max(6, round(value/max*100))%` tall when > 0 (else a 3 % muted stub), emerald-bright when positive; first/last labels show `MM-DD` (`date.slice(5)`) for daily bars.
- `MonthsTable` only in the yearly view: rows with `tickets > 0`, label `YYYY-MM` → long month + numeric year (`monthLabel`), ticket count and `ca`.
- `TopList` for `linked.topProducts` and `linked.topSizes` (sizes via `sizeText(nameFr)`), rank badge, `×qty`, revenue.

**PDF export (`exportPdf`)**: guarded by `generatingPdf || !link || !snapshot || !windowReady || totals.tickets === 0`; dynamic `import('@/features/report/pdf')`; builds the report from the **same `views` on screen** (`buildLinkedReport({views, label: link.label || t('linked.title'), shopName, from: snapshot.from, to: snapshot.to, fetchedAt, truncated})`) — no re-fetch, no write; then the same iOS-safe share-or-download path as the owner's report (Web Share with `canShare({files})`, 1 s-revoked object URL anchor fallback, `AbortError` treated as silent, `report.pdfReady` / `report.pdfFailed` toasts).

Note the report's own window semantics: the PDF **totals** cover `snapshot.from → to` (the window on screen), while its monthly table covers the **calendar year of `to`** (`buildLinkedReport`), so a one-day export still prints a full-year monthly table next to one-day totals. On screen the monthly table is only offered for the `year` period, so the two never contradict each other visually.

### Panel 3 — Produits vendus (`products`)

Marketing mirror of the archive: `TopList` of best models, then every sold line of the window (`linkedSoldLines`) as a tappable card — product name, `lineVariantLabel` (the linked line carries a size today: no invented shade, UX-SPEC §6.4), `×qty`, short date, line total. Tapping opens the ticket fiche. Empty → `linked.productsEmpty`.

### Read-only ticket fiche (`LinkedSaleSheet`)

A `Drawer` (bottom sheet, `max-h-[94svh]`) deliberately independent of the owner's `SaleDetailSheet` (which reads the owner's IndexedDB): this sale only exists in the fetched window.

- Header: emblem, first line's name, time + client, close button.
- Chips: `linked.readOnly`; `orderState`; then either the cancellation state (`deletedMistake`/`canceled` + `excludedTotals`, replacing paid/reste because neither describes a canceled ticket anymore) or `journal.paid` (reste 0) / `journal.reste` + amount (amber).
- Lines: name, full variant label on its own wrapping line when present (old tickets fall back to the size alone; a free sale shows no empty line), `qty × unitPrice` + optional `− discount`, line total = `unitPrice × qty − discount`.
- Totals card: `common.total` (strong), `common.paid`, `journal.reste` (hidden when canceled, amber when > 0).
- Payments list: time · `journal.avance` / `journal.reste` / `journal.paid`, amount.
- Footer hint `linked.readOnlyHint`. **No action button anywhere** — the owner looks, the salesman corrects.

### i18n / formatting

`MoneyDual` from `components/controls` owns the DA/Mlayen pairing and `settings.currency` emphasis. Dates: `formatTime`, `formatDateShort`, `formatDayShort`. Numbers: `formatDa`, `formatNumber`, `sizeText`. Every label is a `linked.*`, `journal.*`, `insights.*` or `common.*` key (FR + AR), no English.

## Flow

```
App.tsx (after unlock) → useLinkedShopStore.loadLink()
        │  readLinkedCache() then fetchLinkedShop()
        ▼
LinkedShopScreen
  linkedRange(period, settings.dayStartHour) ──► reload() ──► store.refresh(range)
        │                                                        │ fetchLinkedSnapshot (REST, RLS)
        │                                                        ▼
        │                                               snapshot {from,to,sales,lines,payments,fetchedAt,truncated}
        │                                                        │ localStorage cache (best effort)
        ▼                                                        ▼
  windowReady ? buildSaleViews → totals/series/lines/tops → panels : skeleton | differentWindow | error
        │
        ├─ tile/line tap → LinkedSaleSheet (view only)
        └─ Export PDF → import('@/features/report/pdf')
                         → buildLinkedReport(views, window) → buildLinkedReportPdf → share|download → toast
```

No arrow in this diagram writes to the owner's shop: the only side effect of the whole tab is the `localStorage` snapshot cache inside the store.

## Integration

- **Tab mounting** (`src/app/AppShell.tsx`): the 5th tab (`StoreIcon`) exists **only when `useLinkedShopStore(state => state.link)` is non-null**, is owner-only (`isVendeur()` never sees it), is a memoised lazy chunk (`LazyLinked`), and its label is `link.label` or `nav.linked`. So the tab appears/disappears with the link, without a reload.
- **Discovery** (`src/app/App.tsx`): `loadLink()` runs once the app is ready and unlocked, for the owner only. It is cache-first, then asks the cloud; `status: 'none'` clears the cache and hides the tab, `status: 'error'` (no session, missing migration, offline) keeps the cached tab.
- **State** (`src/state/linked-shop.ts`): a second, isolated Zustand store. A module-level `refreshSequence` implements newest-request-wins (changing period during a load is normal); an answer is dropped if a newer refresh started or if the link changed mid-read; failures keep the last snapshot and set `stale` (snapshot present) or `error` (nothing to show). `reset()` clears cache + state.
- **Data** (`src/data/linked-shop.ts`): PostgREST reads under additive RLS (migration 006), paged at 1 000 rows, capped at 3 000 sales (`truncated`), sale ids chunked by 80 for lines/payments; `fetchWithTimeout` + `getSession` shared with the main adapter; 404 treated as "no linked shop"; `toSale`/`toSaleLine`/`toPayment` reuse the canonical mappers (V4 colour fields ride through untouched). Cache: `localStorage` key `drahmi.linked.v1`, `CACHE_VERSION = 1`, permissive for pre-V4 payloads but strict on ids/dates/shape; a different shop id invalidates the cached tickets. **Never** IndexedDB, never the outbox, never a mutation.
- **PDF**: `src/features/report/pdf` (lazy) — `buildLinkedReportPdf`, `linkedReportFilename`; the report model comes from `src/domain/linked-report.ts`, aggregates from `src/domain/linked-stats.ts`.
- **Shared stock**: the owner's Stock tab consumes the same `snapshot` (`useBedOrders` in `src/state/hooks.ts`) to include the linked shop's pending orders — this folder only produces/caches it, it never writes stock.
- **Tests** (filename only): `LinkedShopScreen.test.tsx` — 22 cases covering tickets + two totals and the absence of Fayda/cost, mount refresh + separate-cash note, empty list, mistake-deleted ticket visible but excluded, canceled fiche explanation, window honesty, read-only fiche (with/without shade, old ticket fallback), shade in sold products, bilans KPIs + canceled exclusion, yearly month switch, sold-product list opening tickets, translated title fallback, foreground reload, period switch, export disabled without sales, export + share, canceled counted in the PDF but excluded from totals, renderer failure toast.

## File inventory

| File                        | Exports                                                                                                                                                                                                                                                                            | Role                                                                                                                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LinkedShopScreen.tsx`      | `LinkedShopScreen` (internal: `downloadFile`, `WindowSkeleton`, `SalesPanel`, `SaleTile`, `InsightsPanel`, `ExportPdfButton`, `MonthsTable`, `monthLabel`, `ProductsPanel`, `KpiCard`, `LinkedBars`, `TopList`; module constants `PERIODS`, `PERIOD_LABEL`, `VIEWS`, `VIEW_LABEL`) | Read-only "Boutique 2" tab: header + banners, period/view tabs, tickets & totals, balances with bars/month table/tops and PDF export, sold products, window-integrity gating. |
| `LinkedSaleSheet.tsx`       | `LinkedSaleSheet` (internal: `Row`)                                                                                                                                                                                                                                                | Read-only bottom-sheet fiche of one linked ticket: status chips, lines with variants, totals, payments, no action.                                                            |
| `LinkedShopScreen.test.tsx` | — (tests)                                                                                                                                                                                                                                                                          | Coverage of the whole tab: read-only guarantees, window honesty, cancellation traces, PDF export/share/failure, offline and foreground behaviour.                             |
| `codemap.md`                | —                                                                                                                                                                                                                                                                                  | This document.                                                                                                                                                                |
