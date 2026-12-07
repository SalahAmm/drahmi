/**
 * Pure print layout for the yearly revenue PDF: column grids, row pagination
 * and label truncation. No DOM, no canvas: the renderer injects its own
 * measurement function, so this module stays plain and testable in Node.
 */

/** Width of an A4 portrait page, in PostScript points (210 mm). */
export const A4_WIDTH_PT = 595.28

/** Height of an A4 portrait page, in PostScript points (297 mm). */
export const A4_HEIGHT_PT = 841.89

/** Quiet print margin on every side of the page, in points. */
export const PAGE_MARGIN_PT = 44

/** Usable width between the two 44 pt margins: 595.28 − 2×44 = 507.28 pt. */
export const CONTENT_WIDTH_PT = 507.28

/** How many year rows fit on one years page before a continuation page. */
export const YEARS_PAGE_CAPACITY = 18

/** Which report table is being laid out. */
export type TableKind = 'months' | 'years'

/** Writing direction of the printed report. */
export type TableDirection = 'ltr' | 'rtl'

/**
 * Logical text alignment inside a column: `start` follows the writing
 * direction (left in French, right in Arabic), `end` mirrors it.
 */
export type ColumnAlign = 'start' | 'end'

/** One pinned column of a report table, measured in points. */
export interface TableColumn {
  /** Stable key; the renderer maps it to a translated heading. */
  key: 'month' | 'year' | 'sales' | 'revenue' | 'cashier' | 'fayda'
  widthPt: number
  align: ColumnAlign
}

// Widths sum to CONTENT_WIDTH_PT exactly, so the last column lands on the
// right margin at the default 44 pt margin.
const MONTH_COLUMNS: readonly TableColumn[] = [
  { key: 'month', widthPt: 127.28, align: 'start' },
  { key: 'sales', widthPt: 80, align: 'end' },
  { key: 'revenue', widthPt: 100, align: 'end' },
  { key: 'cashier', widthPt: 100, align: 'end' },
  { key: 'fayda', widthPt: 100, align: 'end' },
]

const YEAR_COLUMNS: readonly TableColumn[] = [
  { key: 'year', widthPt: 107.28, align: 'start' },
  { key: 'sales', widthPt: 90, align: 'end' },
  { key: 'revenue', widthPt: 100, align: 'end' },
  { key: 'cashier', widthPt: 100, align: 'end' },
  { key: 'fayda', widthPt: 110, align: 'end' },
]

/**
 * Ordered columns for one table. Arabic is mirrored, so the first logical
 * column (month or year) sits on the right edge and widths travel with their
 * column. The returned array is a fresh copy: callers may not edit the grid.
 */
export function tableColumns(kind: TableKind, dir: TableDirection): TableColumn[] {
  const columns = kind === 'months' ? MONTH_COLUMNS : YEAR_COLUMNS
  const ordered = [...columns]
  return dir === 'rtl' ? ordered.reverse() : ordered
}

/**
 * Reorder a logical row (cells already in `month|year, sales, revenue, cashier,
 * fayda` order) to the physical left-to-right order of the painted columns.
 * Arabic reverses the row exactly like `tableColumns` reverses the grid, so
 * every header and cell stays paired with its own column instead of sliding
 * into the mirrored neighbour.
 */
export function orderedRow<T>(cells: readonly T[], dir: TableDirection): T[] {
  const ordered = [...cells]
  return dir === 'rtl' ? ordered.reverse() : ordered
}

/**
 * Split rows into pages of at most `size` rows. An empty table yields no page
 * at all, so the caller can decide whether to reserve a page for it.
 */
export function chunkRows<T>(rows: T[], size: number): T[][] {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError('chunkRows: size must be a positive integer')
  }
  const chunks: T[][] = []
  for (let start = 0; start < rows.length; start += size) {
    chunks.push(rows.slice(start, start + size))
  }
  return chunks
}

const ELLIPSIS = '…'

/**
 * The longest `…`-terminated prefix of `text` whose measured width stays under
 * `maxWidthPt`. Measurement is injected so Node tests and the canvas renderer
 * share the exact same truncation rule.
 */
export function fitLabel(
  text: string,
  maxWidthPt: number,
  measure: (text: string) => number,
): string {
  if (text === '' || measure(text) <= maxWidthPt) return text

  const characters = Array.from(text)
  let low = 0
  let high = characters.length - 1
  let best = ''

  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const candidate = `${characters.slice(0, middle).join('').trimEnd()}${ELLIPSIS}`
    if (measure(candidate) <= maxWidthPt) {
      best = candidate
      low = middle + 1
    } else {
      high = middle - 1
    }
  }

  return best === '' ? ELLIPSIS : best
}
