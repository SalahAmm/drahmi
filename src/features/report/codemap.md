# src/features/report/

## Responsibility

No direct non-test source files: this folder is only the namespace for the **offline PDF report** feature. Every implementation file lives in `pdf/` — see [`pdf/codemap.md`](./pdf/codemap.md). Its public entry point (`pdf/index.ts`) is loaded by a single dynamic `import()` from the Bilans screen (`features/insights/RevenueReport.tsx`) and from the linked-shop screen (`features/linked/LinkedShopScreen.tsx`), so no canvas renderer or PDF writer enters the main bundle.

## Design

One `pdf/` sub-feature, two report flavours sharing one writer: owner yearly balance (`render-report.ts`) and linked-shop balance (`render-linked-report.ts`), both rasterised on `<canvas>` then assembled by a bespoke, dependency-free PDF 1.4 writer. The only _direct_ files here are this codemap and the `pdf/` directory.

## Flow

Caller → `import('@/features/report/pdf')` → `buildRevenueReportPdf` / `buildLinkedReportPdf` → `{ bytes, filename }` → `File` → iOS share sheet or anchor download. Details, page planning and constants: `pdf/codemap.md`.

## Integration

Consumed lazily by `src/features/insights/RevenueReport.tsx` and `src/features/linked/LinkedShopScreen.tsx`; depends on `src/domain/revenue-report.ts`, `src/domain/linked-report.ts`, `src/domain/money.ts`, `src/i18n`. No network, no IndexedDB, browser-only (requires canvas, `toBlob`, and the two self-hosted variable fonts).

## File inventory

| File         | Exports | Role                                                                                                                                  |
| ------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `codemap.md` | —       | This document; the feature itself is entirely in `pdf/`.                                                                              |
| `pdf/`       | —       | Sub-feature: `index.ts`, `layout.ts`, `pdf-writer.ts`, `render-report.ts`, `render-linked-report.ts` (+ tests). See `pdf/codemap.md`. |
