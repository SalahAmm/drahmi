/**
 * Public entry point of the report PDF feature.
 *
 * The Bilans screen loads this module with a single dynamic `import()`, so the
 * canvas renderer and the PDF writer stay out of the main bundle until the
 * operator actually downloads a report.
 */

export { buildRevenueReportPdf } from './render-report'
export type { RevenuePdfOptions } from './render-report'
export type { PdfImagePage, PdfInfo } from './pdf-writer'
