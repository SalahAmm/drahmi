# src/features/insights/

## Responsibility

The **Bilans** tab: the owner's analytical cockpit. It answers four questions in one scroll — _what did I earn, how did it move, what exactly did I sell, what sells best_ — over a `Period` (`today` | `7d` | `month` | `all`), and it is the entry point of the **yearly PDF report** ("Bilan" export). It renders, but computes nothing: every figure comes from `src/domain/` (`computeMetrics`, `computeTop`, `computeChartBuckets`, `computeSoldItems`, `computeRevenueReport`). It also owns the only place a _sale_ can be soft-deleted (`cancel_kind = 'mistake'`) outside the Journal, via `DeleteSaleSheet`.

No writes of its own: selecting a period/bucket/tab is local React state; the only mutation path is the delete sheet, which delegates to the store.

## Design

### Layout — five stacked cards in one scroll

1. `FilterTabs` period (`today` / `7d` / `month` / `all`).
2. **Hero KPI card** — the net Fayda of the period + 4 mini-stats.
3. **Report CTA card** — opens the full-screen `RevenueReport`.
4. **Chart card** — `SpendChart` + legend + selected-bucket detail + best-day sentence.
5. **Sold card** — "Articles vendus" / "Classements" tabs, category filters, archive list, rankings.
6. Full-screen `RevenueReport` overlay (motion fade, `AnimatePresence`).
7. `DeleteSaleSheet` (bottom drawer) for the soft delete.

### KPI → domain metric mapping (hero card)

| UI slot (i18n key)                                               | Value                                           | Domain source                                                                                                 |
| ---------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `insights.earnedToday/7d/month/all` big number                   | `formatNumber(metrics.faydaNette)` + `money.da` | `PeriodMetrics.faydaNette`                                                                                    |
| under it                                                         | `formatM(metrics.faydaNette)`                   | Mlayen conversion                                                                                             |
| delta sentence (`insights.firstPeriod/sameAs/moreThan/lessThan`) | `metrics.faydaNette − previous.faydaNette`      | `usePeriodMetrics` computes the previous window (`previousRange`, or the previous calendar month for `month`) |
| `insights.pendingSales` pill                                     | `metrics.pendingCostCount`                      | sales with at least one line whose `costDa` is null                                                           |
| `insights.totalSold · N`                                         | `formatDa(metrics.ca)`                          | `ca` = Σ `totalDa` of live sales in range                                                                     |
| `insights.legendIn`                                              | `formatDa(metrics.encaisse)`                    | `encaisse` = Σ payments in range, excluding _mistake_-voided sales                                            |
| `insights.capital`                                               | `formatDa(metrics.rasElMal)`                    | `rasElMal` = Σ `costDa` of sales whose cost is fully known                                                    |
| `insights.sortiesShort`                                          | `formatDa(metrics.sorties)`                     | `sorties` = Σ cash movements in range                                                                         |

Special empty states:

- `heroEmpty` = `nbVentes === 0 && encaisse === 0` → `insights.heroZeroToday` (today) / `insights.heroZero` + `insights.emptyBody`; no big number at all.
- `allCostsPending` = `pendingCostCount > 0 && rasElMal === 0 && faydaNette === 0` → prints an em dash (`—`, `text-capital`) instead of a fake Fayda, plus `insights.faydaPending` and `settings.costHelp`. Rationale: a sale with an unknown purchase price is excluded from Fayda entirely (`computeMetrics` skips `rasElMal`/`faydaBrute` for `costPending` sales), so displaying `0` would lie.

Delta colouring: green (`text-fayda`) only when `difference > 0`; otherwise muted (a loss is already crimson on the big number). `previousHasSales = previous.nbVentes > 0 || previous.encaisse > 0`; `|difference| < 1` renders `insights.sameAs`.

### Chart period is decoupled from the KPI period

`chartPeriod = period === 'today' ? '7d' : period`. Consequences:

- **today** → the chart shows the **last 7 days** (subtitle `insights.last7Days`), so an empty day still has context. The _hourly_ 4-bucket mode of `computeChartBuckets` is therefore never drawn on this screen (it remains supported by the domain + `bucketLabel`).
- **7d** → one bucket per business day (no subtitle).
- **month** → week buckets `w1..w5` (subtitle `insights.byWeek`; weeks are calendar-day ranges 1-7, 8-14, … of the current month, not ISO weeks).
- **all** → the last 12 months with data (subtitle `insights.chartAllNote`); an empty history falls back to the current month bucket.

Bucket selection:

- `selectedKey` is preserved across refreshes only if the key still exists; otherwise a fallback is chosen: today's bucket when period is `today`, else the **last non-empty bucket** (from the right), else the last bucket.
- `selectedBucket` detail line: `bucketLabel` + `count` (`sell.saleOne` / `sell.salesCount`) + `encaisse` (`insights.captionIn`) + `fayda` (`insights.captionRest`).
- "Best day" line only when the best bucket has `fayda > 0` **and** `kind === 'day'` (so a week/month bucket never claims to be a day).
- `chartEmpty` = every bucket has `encaisse === 0 && ca === 0 && fayda === 0` → `insights.emptyBody` replaces the SVG.

### Sold archive ("Articles vendus")

`computeSoldItems(views, range.from, range.to, categoryByProductId)` returns **one row per sale line** (not per sale), newest first, cancellations excluded. Category resolution is `line.categoryId` (snapshot at sale time) → current product family (`products` map) → `categoryOfEmblem(emblem)`; this is why a line sold under a custom category never leaks into another filter.

- Tabs: `items` | `rankings`; filter row (items only): `all`, every operator category (`resolveCategories(settings)`), then `pending` (`marginDa === null`) and `loss` (`marginDa !== null && marginDa < 0`). The `filter` effect resets to `all` if the active category disappears while the tab is open.
- Pagination: 10 rows initially, `insights.viewMore` adds 12. `visible` and `expanded` reset whenever period/filter/tab change.
- `SoldList` groups rows by `businessDate`; day headers show `formatDayLabel` and `insights.dayHeader {items, sales}`, where counts are recomputed from **all** filtered items (not just the visible slice) so the header stays truthful.
- `SoldRow` (collapsed): emblem, name in the active language (+ `insights.qty` when `qty > 1`), `lineVariantLabel` (size / colour / shade) + client, `priceDa` = line net, and one margin chip: `insights.rowPending` (cost unknown), `insights.rowLoss` + absolute amount (crimson), or `insights.rowProfit` (emerald).
- Expanded: sale time, `journal.reste`, `journal.sale · date`, then either the delete action or the reason it is blocked. Because deleting acts on the **whole sale**, every row looks up its `SaleView` in `viewsBySale` and calls `voidSaleBlock(view)`:
  - `null` → `insights.deleteSale` button + `insights.deleteSaleHint`;
  - `'line'` → `insights.deleteBlockedLine` (a line sold under its cost);
  - `'canceled'` / `'loss'` → `insights.deleteBlocked`.
    A sale under cost is never deletable — the Journal refund/return flow must be used instead (non-negotiable rule 10).
- Test/QA hooks: `data-sold-line={lineId}`, `data-delete-sale`.

### Rankings

`useTopEntries(period, 'product' | 'size')` → `computeTop` (live sales only, revenue = `lineNet`, top 6).

- Models: rank number, emblem, label (FR/AR), `qty` + revenue, animated share bar (`Math.max(4, sharePct)%`, motion 0.5 s).
- Sizes: top 5, label via `sizeText(labelFr)` (LTR isolation for `160×190`), bar `Math.max(3, sharePct)%`, quantity only.
- Empty → `insights.noData`.

### RevenueReport overlay

Full-screen page mounted inside the tab (not a route), `role="dialog" aria-modal`, `safe-top`, `h-svh`:

- Year tabs from `report.years` (newest first), defaulting to `currentYear`.
- `YearSummary`: big `ca` (+ Mlayen), then 8 `YearStat`s — `encaisse`, `faydaNette` (crimson if negative), `rasElMal`, `charges`, `sorties`, `nbVentes`, `panierMoyen`, `resteEnAttente`.
- Pending note when `metrics.pendingCostCount > 0`: `report.pendingNote {count, amount}` with `year.pendingRevenue` (the **whole** sale total kept out of Fayda, not just the costless line).
- `MonthsTable`: 12 rows, current month tinted (`bg-fayda-soft/60`, only when the year is the current one), each row followed by a muted sub-line: capital · charges · sorties. Headers: month, sales, total sold, caisse, fayda.
- `YearsTable`: grid `3.25rem 2.25rem 1fr 1fr 1fr`, every year selectable (`aria-pressed`), full sentence `aria-label`.
- Money formatting: `formatNumber` + one `AmountUnit` "DA" per table heading, and `sr-only MoneyUnit` after each amount (visually silent, announced). `isolateMoney` wraps numbers for RTL safety.
- Focus management: the close button takes focus on mount, the previously focused trigger is restored on unmount, `Escape` closes.
- Export: dynamic `import('@/features/report/pdf')` → `buildRevenueReportPdf(report, {language, shopName, generatedAt, year, today})`; then Web Share (`navigator.canShare({files})`) with a 1 s `URL.revokeObjectURL` anchor fallback (`downloadFile`, iOS-Safari-safe because the anchor is in the DOM during click). A dismissed share sheet (`DOMException` `AbortError`) is **not** an error and produces no toast; other failures show `report.pdfFailed`. While generating: spinner + `report.pdfGenerating`, button disabled.

### Bespoke SVG chart geometry (`chart-geometry.ts`)

Fixed coordinate system, independent of device width: `CHART_WIDTH = 340`, `CHART_HEIGHT = 188`, `CHART_TOP = 42`, `CHART_BOTTOM = 22` → inner height **124**, inner width **324**, baseline **y = 166**. `slotWidth = 324 / max(1, n)`, bar centre `x = 8 + i·slotWidth + slotWidth/2`, bar width `min(22, slotWidth × 0.48)`, corner radius `min(5, barWidth/2)`.

Vertical scale: `maxValue = max(1, max(encaisse, max(0, fayda)))` across buckets — a **shared** scale for bars and line, so the Fayda dot always sits on the same axis as the cash bar. Bar height = `encaisse/maxValue × 124` (minimum drawn height 2), Fayda dot y = `baseline − max(0, fayda)/maxValue × 124` (negative Fayda clamps to the baseline, it never inverts).

Callout (`layoutCallout`) — pure and unit-tested because clamping cannot be eyeballed:

- `CALLOUT_HEIGHT = 32`, horizontal padding 7 pt each side, gap 7 pt above the bar, chart edge 4 pt, pointer inset 9 pt, text width ≈ `text.length × fontSize × 0.6`.
- Width = `clamp(textWidth + 14, 56, chartWidth − 8)`; `x` clamps the box inside the chart; `y = clamp(barTop − 32 − 7, 2, baseline − 36)`; `pointerX` clamps to `[x+9, x+width−9]` so the pointer still aims at the bar.
- The callout is `aria-hidden` + `pointerEvents="none"`: the bar group already carries the full label, and the bubble must never steal a tap from a neighbouring bar.

### Chart rendering rules (`SpendChart.tsx`)

- Two series: **bars = `encaisse`** (what came in, `--fayda-bright`, 0.45 opacity / 0.9 selected) and **Fayda polyline + dots** (`--fayda`, 2.5 pt / r 2.2–3.4). Naming is historical: the file is "SpendChart" but it draws income, not spend.
- Amount printed above a bar only when `buckets.length <= 7` **and** the bar is not selected (the callout replaces it); first/last label anchors are `start`/`end` at x = 8 / width−8 to avoid clipping.
- Axis label under every bar at `y = height − 7` (9 pt; selected = bold foreground). The `<svg>` is always `dir="ltr"` and `role="group"` with the chart title as label.
- Every bucket is a focusable `role="button"` `<g>` with `tabIndex=0`, `aria-pressed`, a full sentence label (`label: encaisse DA in, fayda DA rest`), click and `Enter`/`Space` activation. A transparent `rect` covers the whole slot so short/zero bars stay tappable.

### Labels (`chart-labels.ts`)

- `bucketLabel` (detail card + screen readers + best-day sentence): hour → 4 moments of the day (`insights.morning/noon/afternoon/evening`); week → `insights.week {n}`; month → long month name via `Intl` (`ar-DZ` / `fr-FR`, `numberingSystem: 'latn'`); day → `formatDayLabel` (Aujourd'hui / Hier / short date).
- `axisLabel` (under bars): month period → `S{n}` regardless of locale; day → Arabic uses the **day number only** (`String(Number(key.slice(8,10)))`) because short month names are unreadable in a 9 px RTL axis, French uses `formatDayShort`; month bucket → short month; fallback week → `S{n}`, else the raw key.
- `Translate` is a structural `(key, vars) => string` type so this module stays pure (no React import).

### Motion

`AnimatePresence` fade for the report overlay (0.2 s), height/opacity accordion for a sold row (`[0.22, 1, 0.36, 1]`, 0.2 s), animated share bars (0.5 s), `FilterTabs` moving pill (`layoutId` per tab row: `insights-period`, `insights-feed-tab`, `insights-filter`).

## Flow

```
useAppStore(settings, products, payments, movements)
  + useSaleViews()  ──► buildSaleViews(sales, lines, payments)   [domain/metrics]
        │
        ├─ usePeriodMetrics(period) ──► { metrics, previous, range }  (rangeFor / previousRange)
        ├─ computeChartBuckets(views, payments, movements, chartPeriod, settings)
        ├─ computeSoldItems(views, range, categoryByProductId)
        └─ useTopEntries(period, 'product'|'size') ──► computeTop
                 │
                 ▼
   hero card / SpendChart / detail card / sold archive / rankings
                 │
        press "Rapport" ──► RevenueReport (full-screen)
                 │                    │
                 │                    ├─ computeRevenueReport(views, payments, movements, settings)
                 │                    └─ press PDF ──► dynamic import('@/features/report/pdf')
                 │                                      └─ buildRevenueReportPdf → File → share|download
                 │
        expand a sold row ──► voidSaleBlock(view) ── null ──► DeleteSaleSheet ──► store delete (mistake)
```

State machine of the sold panel: `tab` → (`items` → `filter` → `visible`/`expanded`) or (`rankings`). Period/bucket selection is independent of the panel; every change to `period`, `filter` or `tab` resets pagination and expansion.

## Integration

- Mounted by `src/app/AppShell.tsx` as the **Bilans** tab (`LazyInsights`, memoised, lazy chunk, chunk pre-warmed 1.5 s after unlock). Owner-only: the vendeur build never mounts it (no Bilans for the salesman, ADR 0010).
- Reads only through `useAppStore` (`settings`, `products`, `payments`, `movements`) and `useSaleViews` / `usePeriodMetrics` / `useTopEntries` (`src/state/hooks.ts`). No repository call, no network.
- `DeleteSaleSheet` comes from `src/features/sales/`; the actual soft delete goes through the store → repository → outbox.
- `RevenueReport` lazy-loads `src/features/report/pdf` so the canvas renderer + PDF writer stay out of the main bundle.
- Shared primitives: `FilterTabs`, `SectionLabel` (`components/controls`), `ProductEmblem`, `EmptyState` (`components/brand`), `Spinner`, `toastManager` (`components/ui`).
- Period ranges honour `settings.dayStartHour` (business day), so "today" is not midnight-to-midnight.
- Test coverage (filenames only): `chart-geometry.test.ts` (callout clamping: first/last/tallest/short bar, max width, two-line height), `SpendChart.test.tsx` (click + keyboard selection, bubble inside the drawing area), `InsightsScreen.test.tsx` (operator categories in the filter, no cross-category leak).

## File inventory

| File                      | Exports                                                                                                                             | Role                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InsightsScreen.tsx`      | `InsightsScreen` (internal: `MiniStat`, `SoldList`, `SoldRow`, `Rankings`)                                                          | Bilans tab root: period tabs, hero KPIs, report CTA, chart card, sold archive with filters/pagination/delete, rankings, report overlay, delete sheet. |
| `RevenueReport.tsx`       | `RevenueReport` (internal: `downloadFile`, `YearSummary`, `YearStat`, `MonthsTable`, `YearsTable`, `MoneyUnit`, `AmountUnit`)       | Full-screen yearly balance (year tabs, 8 year stats, 12-month table, all-years table) + offline PDF export with share/download fallback and toasts.   |
| `SpendChart.tsx`          | `SpendChart` (internal: `ChartCallout`)                                                                                             | Bespoke SVG chart: encaisse bars + Fayda line, per-bucket buttons, amount labels, clamped two-line callout bubble.                                    |
| `chart-geometry.ts`       | `CHART_WIDTH`, `CHART_HEIGHT`, `CHART_TOP`, `CHART_BOTTOM`, `CALLOUT_HEIGHT`, `CalloutLayout`, `estimateTextWidth`, `layoutCallout` | Pure chart drawing area + callout placement/clamping maths (unit-tested).                                                                             |
| `chart-labels.ts`         | `Translate`, `bucketLabel`, `axisLabel`                                                                                             | Pure bucket naming for the detail card/ARIA and short axis labels, FR/AR, with LTR-safe Arabic day numbers.                                           |
| `chart-geometry.test.ts`  | — (tests)                                                                                                                           | Coverage: callout stays inside the chart for edge/tall/short bars, width cap, two-line reserve.                                                       |
| `SpendChart.test.tsx`     | — (tests)                                                                                                                           | Coverage: click/keyboard bucket selection, bubble placement for edge bars.                                                                            |
| `InsightsScreen.test.tsx` | — (tests)                                                                                                                           | Coverage: custom categories in the feed filter, category isolation (`Autre` vs `Matelas`).                                                            |
| `codemap.md`              | —                                                                                                                                   | This document.                                                                                                                                        |
