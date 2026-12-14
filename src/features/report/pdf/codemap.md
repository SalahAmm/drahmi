# src/features/report/pdf/

## Responsibility

Render the two printable balances **entirely on the device**, with no network and no runtime PDF library:

- the **owner's yearly report** ("Bilan") — `render-report.ts`, opened from Bilans;
- the **linked shop's balance** ("Boutique 2") — `render-linked-report.ts`, opened from the read-only linked-shop screen.

Both paint A4 pages on an offscreen `<canvas>`, encode each page as a JPEG, and assemble a legal PDF 1.4 around those bytes. `layout.ts` holds the print grid/pagination arithmetic, `pdf-writer.ts` the PDF container, `index.ts` the lazy public surface.

## Design

### Pipeline (identical for both reports)

```
domain aggregate (RevenueReport / LinkedReport)
  → planPages()            pure page plan (which table on which page)
  → canvas 1488 × 2105 px  RENDER_SCALE 2.5 × A4 points
  → paint one page         translate() + canvas 2D, light palette only
  → canvas.toBlob(image/jpeg, 0.92)  → PdfImagePage {jpeg, width, height}
  → writeImagePdf(pages, info)       bespoke PDF 1.4 container
  → { bytes: Uint8Array, filename }
```

Because pages are **raster**, Arabic shaping and RTL ordering are produced by the browser's own text engine: the PDF writer never has to embed a font, shape Arabic, or reorder glyphs. Consequence: text in the PDF is not selectable/searchable. `pdf-lib` is a **devDependency used only in tests** to parse the produced bytes; it is never imported by runtime code (and not at all by this feature).

### A4 geometry (`layout.ts`)

| Constant              | Value  | Meaning                                       |
| --------------------- | ------ | --------------------------------------------- |
| `A4_WIDTH_PT`         | 595.28 | 210 mm in PostScript points                   |
| `A4_HEIGHT_PT`        | 841.89 | 297 mm                                        |
| `PAGE_MARGIN_PT`      | 44     | quiet margin on all sides                     |
| `CONTENT_WIDTH_PT`    | 507.28 | 595.28 − 2×44                                 |
| `YEARS_PAGE_CAPACITY` | 18     | year rows per page before a continuation page |

Column grids (widths sum **exactly** to 507.28 so the last column lands on the right margin):

- months: `month` 127.28 start · `sales` 80 · `revenue` 100 · `cashier` 100 · `fayda` 100 (all `end` except month);
- years: `year` 107.28 start · `sales` 90 · `revenue` 100 · `cashier` 100 · `fayda` 110.

Arabic is handled by **mirroring twice, consistently**: `tableColumns(kind, 'rtl')` reverses the physical grid and `orderedRow(cells, 'rtl')` reverses the logical row/header, so every cell stays under its own header instead of sliding into the mirrored neighbour. Both functions return fresh copies.

Pagination helpers:

- `chunkRows(rows, size)`: slices into pages of `size`; throws `RangeError` for a non-positive/non-integer size; empty input → no page (the caller decides whether to reserve one).
- `fitLabel(text, maxWidthPt, measure)`: binary search for the longest `…`-terminated prefix that fits, measured with the **injected** `measure` (real canvas `measureText` in the renderer), code-point aware (`Array.from`, so surrogate pairs are never split), trims trailing whitespace, falls back to `…` alone. Node tests and the browser share this one rule.

### PDF container (`pdf-writer.ts`) — no dependency

`writeImagePdf(pages, info)` writes, in order:

1. `%PDF-1.4`;
2. object 1 — `/Catalog` pointing at `/Pages 2 0 R`;
3. object 2 — `/Pages` with `/Kids` ids `3, 6, 9 …` and `/Count`;
4. per page, three objects: `/Page` (`/MediaBox [0 0 595.28 841.89]`, `/Resources << /XObject … >>`, `/Contents`), the content stream `q 595.28 0 0 841.89 0 0 cm /ImN Do Q`, and the image XObject (`/Subtype /Image`, `/ColorSpace /DeviceRGB`, `/BitsPerComponent 8`, `/Filter /DCTDecode`, raw JPEG bytes);
5. the last object — `/Info` (`/Title`, `/Creator` default `"Drahmi"`, `/CreationDate D:YYYYMMDDHHmmSSZ` UTC);
6. an exact **offset-based** xref table (20-byte entries, `0000000000 65535 f ` then `%010d 00000 n `), `trailer` with `/Size`, `/Root`, `/Info`, then `startxref`, offset, `%%EOF`.

Text encoding: ASCII titles use a literal string with `\ ( )` escaped; any non-ASCII character switches the whole string to a UTF-16BE hex string prefixed `FEFF`, so accents/dashes survive. Structure bytes are ASCII-only: `ByteBuilder.pushAscii` throws `Caractère non ASCII dans la structure PDF` otherwise. `pdfNumber` avoids exponent notation (3 decimals max). Empty page list throws `Aucune page à assembler`; a missing object offset throws.

### Shared rendering helpers (duplicated in both renderers, ~150 lines)

`Painter = { ctx, family, dir }` · `paintText` (resolves `start`/`end` per direction, sets font/colour/align) · `measureText` · `horizontalRule` · `fillRoundedRect` (manual quadratic-corner path) · `drawSectionTitle` (15 pt bold title, hairline rule, 28×1.4 emerald accent on the leading side) · `createSurface` (throws outside the browser, `ctx.direction`, `textBaseline='alphabetic'`) · `resetPage` (scale transform, paper fill) · `capturePage` (`toBlob` → `Uint8Array`) · `loadReportFonts` (`document.fonts.load` for weights 400/500/600/700 then `document.fonts.ready`).

Fonts: `Plus Jakarta Sans Variable` (FR) / `Alexandria Variable` (AR). Palette: paper `#FFFFFF`, ink `#101418`, muted `#59616D`, faint `#6B7280`, hairline `#E5E7EB`, surface `#F0F1EE`, emerald `#047857` / bright `#10B981` / soft `#E7F6EF`, amber `#B45309` / soft `#FDF1DF`, crimson `#B91C1C`. Always the light "daylight ledger" sheet, never the phone theme.

RTL rules: `ctx.direction='rtl'`; `resolveAlign` flips `start`/`end`; KPI grid column index is mirrored (`KPI_COLUMNS-1-index`); section accent and tables mirror as described; tops sections are reversed so models stay first. Every number goes through `amount()` = `isolate(formatNumber(n))` where `isolate` wraps the run in U+2068…U+2069 (FSI/PDI), keeping Latin digits left-to-right inside Arabic text. Money is **already integer dinars from the domain** — these renderers only format, never compute.

### Owner report (`render-report.ts`)

`RevenuePdfOptions = { language, shopName, generatedAt: Date, today: 'YYYY-MM-DD', year }`. `today` is **injected** (business date) so the same report always prints the same tinted month; `generatedAt` drives the "édité le" line; the PDF `/CreationDate` is the real generation instant.

Vertical rhythm constants: section title 38, table header 22, month row 30, pending note 32, year row 24, KPI 4 columns × 56 pt + 8 gap, tops block 172 (22 + 5×30), content bottom 797.89, footer baseline 815.89, reconciliation block 198 (38 + 6×19 + 16 + 30).

**Page 1 — overview:** top hairline; boutique name (20 pt, `fitLabel` so a long name never runs under the unit note); `report.title` subtitle; `report.yearHeading {year}` 30 pt; `report.generatedOn {date}` left and `report.amountsInDa` right on the same baseline; **KPI grid, 8 indicators in 4×2 cells**:

| #   | Label key               | Value                                               |
| --- | ----------------------- | --------------------------------------------------- |
| 1   | `insights.totalSold`    | `metrics.ca`                                        |
| 2   | `insights.caisse`       | `metrics.encaisse`                                  |
| 3   | `insights.fayda`        | `metrics.faydaNette` (crimson if < 0, else emerald) |
| 4   | `insights.capital`      | `metrics.rasElMal` (amber)                          |
| 5   | `insights.sortiesShort` | `metrics.sorties`                                   |
| 6   | `insights.sales`        | `metrics.nbVentes`                                  |
| 7   | `insights.basket`       | `metrics.panierMoyen`                               |
| 8   | `journal.reste`         | `metrics.resteEnAttente`                            |

Then a muted annual breakdown line (`capital · charges · sorties`), the **months table** (12 rows; each row carries a 7 pt sub-line with that month's capital/charges/sorties; the month matching the injected `today` is tinted `COLOR_EMERALD_SOFT`), an amber **pending-cost note** when `metrics.pendingCostCount > 0` (`report.pendingNote {count, amount}` with `year.pendingRevenue`, i.e. the whole sale total kept out of Fayda), and a pointer line `report.reconcileHint` to the exact arithmetic on page 2.

**Page 2 — reconciliation + years:** the **Fayda reconciliation block** prints six signed rows and a note, so the net figure is auditable by construction (`faydaNette = (ca − pendingRevenue) − rasElMal ± marginReversals − charges`):

```
insights.totalSold            ca
− report.reconcilePending     pendingRevenue
− insights.capital            rasElMal
± report.reconcileAdjustments |marginReversals|   (row prints its own sign; never "+ -1 500")
− report.charges              charges
= insights.fayda              faydaNette          (rule above, bold, crimson if negative)
```

`marginReversals` may be negative (a partial refund reverses margin), hence the sign-aware row and absolute value. Then the years table (18 rows max per page, newest first), and the rankings (`report.yearsTitle` context) printed under it **only if they fit** — `topsFitUnderYearTable` recomputes the exact bottom (`margin + reconcile? + section + header + rows*24`) and requires `+ 28 + 172 ≤ 797.89`. Otherwise the rankings get their own page.

**Rankings block:** two side-by-side columns (models, sizes), 5 entries each: fitted label, `insights.share {p}` percentage (always `fr-FR`, ≤1 decimal, "0" for ≤0) right-aligned, revenue bold beneath. Size labels go through `sizeText` to keep `160×190` LTR.

**Every page:** footer hairline, `report.exportNote` left, `report.page {current, total}` right.

`resolveYear` falls back to `report.currentYear` then the first year; missing everything throws `Aucune année à rendre`. Filename: `drahmi-bilan-${yearData.year}.pdf`. `/Title` = `report.shareTitle {shop}`, `/Creator` = `Drahmi`.

### Linked-shop report (`render-linked-report.ts`)

Prints **turnover and cash only**: no purchase price, no Fayda, no charges, no cashier, no margin — the linked model has no field for them (`LinkedReport`), so a PDF cannot invent one. All copy is translated; all aggregates already exclude canceled tickets (`linked-stats`).

Header (page 1): hairline at the margin; `report.label` 20 pt fitted; subtitle `linkedPdf.title · shopName`; meta line with `linkedPdf.period {from, to}` (fitted to the space left of the date) and `linkedPdf.generated {date}` right-aligned. Continuation pages use a compact running header (`label · shopName` 12 pt + `linkedPdf.title` 9 pt), then content starts at y = 96.

**KPIs (5 cells in one row):** `insights.totalSold` → `totals.ca`; `linked.collected` → `totals.collected`; `linked.remaining` → `totals.remaining` (amber); `insights.basket` → `totals.basketDa`; `journal.sales` → `totals.tickets`. Label and value are `fitLabel`-ed to the cell width (7.5 / 13 pt).

**Warnings** stacked under the KPIs, each an amber-soft 30 pt rounded note: `linkedPdf.canceledExcluded {n}` when `canceledTickets > 0`, and `linked.truncated` when the cloud read hit the 3 000-ticket cap (totals are then a lower bound).

**Table choice:** `report.days.length === 0` → **monthly** (12 rows of the year `to` belongs to); otherwise **daily**.

- Monthly columns reuse the shared months grid (`tableColumns('months', dir)`) but carry linked semantics: month, `journal.sales`, `insights.totalSold`, `linked.collected`, `linked.remaining`. Row height 28, 10 pt. `remaining` is `month.ca − month.collected` — an integer difference of two domain aggregates, explicitly not a re-derived money rule.
- Daily columns are local `DAY_COLUMNS` [247.28 start, 260 end], semantic label + sold amount; row height 14, 9 pt; dates via `formatDayShort`.

**Planning (`planPages`):**

- monthly: page 1 holds header + KPIs + notes + the 12-row table; rankings ride page 1 only if `tableBottom + 28 + 152 ≤ 797.89` (with 0–1 warning it fits; with 2 warnings it does not), else page 2.
- daily: page-1 capacity = `floor((797.89 − pageOneRowsTop(notes)) / 14)`, continuation capacity = `floor((797.89 − 156) / 14)` = 45; rows are sliced then `chunkRows`; the rankings ride the last continuation page if they fit there, else a final rankings-only page.
- `PagePlan = { table: 'months' | 'days' | null, rows, first, rankings }`.

**Rankings:** two columns (models, sizes), 5 entries each, `×qty` right-aligned, revenue bold, size labels via `sizeText`.

**Footer:** `linkedPdf.footer` (fitted) left, `linkedPdf.dataAt {date}` right — the timestamp of the **cloud read** (`report.dataAt`), not of the export, so the owner knows how fresh the numbers are.

Filename: `linkedReportFilename(report)` → `bilan-${asciiSlug(label) || 'boutique-2'}-${from}_${to}.pdf`; `asciiSlug` NFD-normalises, strips combining marks, lowercases, collapses non-alphanumerics to `-`, trims dashes — always ASCII, safe for iOS Files. `/Title` = `linked.pdfShareTitle {shop: report.label}`.

## Flow

```
RevenueReport.downloadPdf()                         LinkedShopScreen.exportPdf()
  import('@/features/report/pdf')                     import('@/features/report/pdf')
        │                                                   │
        ├─ buildRevenueReportPdf(report, options)           ├─ buildLinkedReportPdf(report, {language})
        │     resolveYear → dir/family → loadReportFonts    │     dir/family → loadReportFonts
        │     planPages(report)                             │     planPages(report, language)
        │     for each plan: resetPage, drawPage, capture    │     same loop
        │     writeImagePdf(pages, info)                    │     writeImagePdf(pages, info)
        └──────────────► { bytes, filename } ◄──────────────┘
                              │
                    new File([bytes], name, 'application/pdf')
                              │
          navigator.canShare({files}) ? navigator.share : anchor download
                              │
                toast report.pdfReady / report.pdfFailed
```

Failure behaviour: the renderers throw (French messages) on a non-browser environment, a missing 2D context, a failed JPEG encode, an empty page set or a non-ASCII structure byte; callers catch and toast, and never surface an `AbortError` from a dismissed share sheet.

## Integration

- Public entry: `index.ts` re-exports `buildRevenueReportPdf` + `RevenuePdfOptions`, `buildLinkedReportPdf` + `linkedReportFilename` + `LinkedPdfOptions`, and types `PdfImagePage`, `PdfInfo`. Callers always use `await import('@/features/report/pdf')` (one lazy chunk for both reports).
- Upstream data contracts: `RevenueReport`/`RevenueYear` (`src/domain/revenue-report.ts`), `LinkedReport` (`src/domain/linked-report.ts`), `TopEntry` (`src/domain/metrics.ts`), `LinkedTopEntry` (`src/domain/linked-stats.ts`), `monthName`, `formatDa/formatNumber/sizeText`, `formatDayShort/keyToDate`, `translate`.
- Translation keys used by the sheets: `report.*`, `linkedPdf.*`, `insights.*`, `journal.*`, `money.da`-free (amounts are bare numbers plus one unit note on the owner sheet). No visible English.
- Tests (filenames only): `layout.test.ts` (A4 content width, column order/mirroring/width/alignment, header–cell pairing in Arabic, `chunkRows`, `fitLabel` incl. surrogate pairs), `pdf-writer.test.ts` (`pdf-lib` parses the output: one/two pages, per-object xref offsets, metadata default and readable title, empty-document refusal).

## File inventory

| File                      | Exports                                                                                                                                                                                                                                                                           | Role                                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                | `buildRevenueReportPdf`, `RevenuePdfOptions`, `buildLinkedReportPdf`, `linkedReportFilename`, `LinkedPdfOptions`, `PdfImagePage`, `PdfInfo` (types)                                                                                                                               | Lazy public entry point shared by both reports; keeps canvas/PDF code out of the main bundle.                                                             |
| `layout.ts`               | `A4_WIDTH_PT`, `A4_HEIGHT_PT`, `PAGE_MARGIN_PT`, `CONTENT_WIDTH_PT`, `YEARS_PAGE_CAPACITY`, `TableKind`, `TableDirection`, `ColumnAlign`, `TableColumn`, `tableColumns`, `orderedRow`, `chunkRows`, `fitLabel`                                                                    | Pure print grid, RTL mirroring, row pagination and measured label truncation (no DOM).                                                                    |
| `pdf-writer.ts`           | `PdfImagePage`, `PdfInfo`, `writeImagePdf` (internal: `pdfNumber`, `utf16Hex`, `pdfText`, `pdfTimestamp`, `ByteBuilder`)                                                                                                                                                          | Dependency-free PDF 1.4 assembler: catalog, page tree, DCTDecode image XObjects, offset xref, trailer, UTF-16BE metadata.                                 |
| `render-report.ts`        | `RevenuePdfOptions`, `buildRevenueReportPdf` (internal: palette/rhythm constants, `paintText`, `drawKpiGrid`, `drawTable`, `drawTops`, `drawReconcileBlock`, `planPages`, `topsFitUnderYearTable`, `resolveYear`, `loadReportFonts`, `createSurface`, `resetPage`, `capturePage`) | Owner yearly balance: page 1 overview + 8 KPIs + 12-month table, page 2 Fayda reconciliation + years table + rankings, FR/AR RTL, raster → PDF.           |
| `render-linked-report.ts` | `LinkedPdfOptions`, `linkedReportFilename`, `buildLinkedReportPdf` (internal: header/running header, `kpisFor`, `drawNotes`, `monthTableRows`/`dayTableRows`, `drawTable`, `drawTops`, `planPages`, `asciiSlug`, `loadReportFonts`, `createSurface`, `resetPage`, `capturePage`)  | Linked-shop balance ("Boutique 2"): turnover/cash/reste/basket/tickets, monthly or daily table, rankings, warnings, ASCII filename — never cost or Fayda. |
| `layout.test.ts`          | — (tests)                                                                                                                                                                                                                                                                         | Coverage: A4 grid, column order + Arabic mirroring + pairing, widths/alignment, `chunkRows`, `fitLabel`.                                                  |
| `pdf-writer.test.ts`      | — (tests)                                                                                                                                                                                                                                                                         | Coverage: parse produced bytes with `pdf-lib` (test-only devDependency): page count, xref offsets, metadata, refusal of an empty document.                |
| `codemap.md`              | —                                                                                                                                                                                                                                                                                 | This document.                                                                                                                                            |
