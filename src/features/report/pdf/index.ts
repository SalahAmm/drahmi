/**
 * Public entry point of the report PDF feature.
 *
 * The Bilans screen loads this module with a single dynamic `import()`, so the
 * canvas renderer and the PDF writer stay out of the main bundle until the
 * operator actually downloads a report. The linked-shop balance ("Boutique 2")
 * rides the same entry point: one chunk, one lazy load.
 */

export { buildRevenueReportPdf } from './render-report'
export type { RevenuePdfOptions } from './render-report'
export { buildLinkedReportPdf, linkedReportFilename } from './render-linked-report'
export type { LinkedPdfOptions } from './render-linked-report'
export type { PdfImagePage, PdfInfo } from './pdf-writer'
