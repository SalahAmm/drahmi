import { describe, expect, it } from 'vitest'

import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  CONTENT_WIDTH_PT,
  PAGE_MARGIN_PT,
  YEARS_PAGE_CAPACITY,
  chunkRows,
  fitLabel,
  orderedRow,
  tableColumns,
} from './layout'
import type { TableKind } from './layout'

const TABLE_KINDS: TableKind[] = ['months', 'years']

interface MirroredCase {
  kind: TableKind
  cells: string[]
  header: string[]
  firstKey: 'month' | 'year'
  firstCell: string
  firstHeader: string
}

// Logical row order for both tables: label, sales, revenue, cashier, fayda.
const MIRRORED_CASES: MirroredCase[] = [
  {
    kind: 'months',
    cells: ['janvier', '11', '120 000', '119 000', '30 000'],
    header: ['Mois', 'Ventes', 'Total vendu', 'Encaissé', 'Fayda nette'],
    firstKey: 'month',
    firstCell: 'janvier',
    firstHeader: 'Mois',
  },
  {
    kind: 'years',
    cells: ['2026', '11', '120 000', '119 000', '30 000'],
    header: ['Année', 'Ventes', 'Total vendu', 'Encaissé', 'Fayda nette'],
    firstKey: 'year',
    firstCell: '2026',
    firstHeader: 'Année',
  },
]

function totalWidth(kind: TableKind, dir: 'ltr' | 'rtl'): number {
  return tableColumns(kind, dir).reduce((sum, column) => sum + column.widthPt, 0)
}

describe('A4 print grid', () => {
  it('leaves a 507.28 pt content column inside 44 pt margins', () => {
    expect(A4_WIDTH_PT).toBe(595.28)
    expect(A4_HEIGHT_PT).toBe(841.89)
    expect(CONTENT_WIDTH_PT).toBeCloseTo(A4_WIDTH_PT - PAGE_MARGIN_PT * 2, 6)
  })
})

describe('tableColumns', () => {
  it('orders the months table from the month out to the fayda', () => {
    expect(tableColumns('months', 'ltr').map((column) => column.key)).toEqual([
      'month',
      'sales',
      'revenue',
      'cashier',
      'fayda',
    ])
  })

  it('orders the years table from the year out to the fayda', () => {
    expect(tableColumns('years', 'ltr').map((column) => column.key)).toEqual([
      'year',
      'sales',
      'revenue',
      'cashier',
      'fayda',
    ])
  })

  it('mirrors the column order in Arabic', () => {
    for (const kind of TABLE_KINDS) {
      const leftToRight = tableColumns(kind, 'ltr')
      const rightToLeft = tableColumns(kind, 'rtl')
      expect(rightToLeft.map((column) => column.key)).toEqual(
        [...leftToRight].reverse().map((column) => column.key),
      )
      expect(rightToLeft.map((column) => column.widthPt)).toEqual(
        [...leftToRight].reverse().map((column) => column.widthPt),
      )
    }
  })

  it('keeps both tables inside the A4 content width', () => {
    for (const kind of TABLE_KINDS) {
      for (const dir of ['ltr', 'rtl'] as const) {
        expect(totalWidth(kind, dir)).toBeLessThanOrEqual(CONTENT_WIDTH_PT + 1e-9)
        expect(totalWidth(kind, dir)).toBeCloseTo(CONTENT_WIDTH_PT, 6)
      }
    }
  })

  it('aligns the label column start and the amount columns end', () => {
    for (const dir of ['ltr', 'rtl'] as const) {
      const months = tableColumns('months', dir)
      const years = tableColumns('years', dir)
      const monthsLabel = months.find((column) => column.key === 'month')
      const yearsLabel = years.find((column) => column.key === 'year')
      expect(monthsLabel?.align).toBe('start')
      expect(yearsLabel?.align).toBe('start')
      expect(
        months.filter((column) => column.key !== 'month').every((column) => column.align === 'end'),
      ).toBe(true)
      expect(
        years.filter((column) => column.key !== 'year').every((column) => column.align === 'end'),
      ).toBe(true)
    }
  })
})

describe('orderedRow', () => {
  it('returns a copy in logical order for ltr', () => {
    const cells = ['a', 'b', 'c']
    const ordered = orderedRow(cells, 'ltr')
    expect(ordered).toEqual(cells)
    expect(ordered).not.toBe(cells)
  })

  it('reverses a copy of the row for rtl', () => {
    const cells = ['a', 'b', 'c']
    const ordered = orderedRow(cells, 'rtl')
    expect(ordered).toEqual(['c', 'b', 'a'])
    expect(ordered).not.toBe(cells)
  })

  it('keeps every mirrored column paired with its own header and cell in Arabic', () => {
    for (const testCase of MIRRORED_CASES) {
      const columns = tableColumns(testCase.kind, 'rtl')
      const cells = orderedRow(testCase.cells, 'rtl')
      const header = orderedRow(testCase.header, 'rtl')
      const physical = columns.map((column, index) => ({
        column,
        cell: cells[index],
        header: header[index],
      }))

      // The logical first column (month/year) must be the rightmost box, with
      // its own width and start alignment — not the fayda-width box.
      const rightmost = physical[physical.length - 1]
      expect(rightmost).toBeDefined()
      expect(rightmost?.column.key).toBe(testCase.firstKey)
      expect(rightmost?.column.widthPt).toBe(testCase.kind === 'months' ? 127.28 : 107.28)
      expect(rightmost?.column.align).toBe('start')
      expect(rightmost?.header).toBe(testCase.firstHeader)
      expect(rightmost?.cell).toBe(testCase.firstCell)

      // Map key→content: each box keeps the header and the cell of its key.
      const first = physical.find((entry) => entry.column.key === testCase.firstKey)
      const fayda = physical.find((entry) => entry.column.key === 'fayda')
      expect(first?.header).toBe(testCase.firstHeader)
      expect(first?.cell).toBe(testCase.firstCell)
      expect(fayda?.header).toBe(testCase.header[4])
      expect(fayda?.cell).toBe(testCase.cells[4])

      const total = physical.reduce((sum, entry) => sum + entry.column.widthPt, 0)
      expect(total).toBeCloseTo(CONTENT_WIDTH_PT, 6)
    }
  })
})

describe('chunkRows', () => {
  const rows = Array.from({ length: 19 }, (_, index) => index)

  it('fits the year table capacity in a single chunk', () => {
    const eighteen = rows.slice(0, YEARS_PAGE_CAPACITY)
    expect(YEARS_PAGE_CAPACITY).toBe(18)
    expect(chunkRows(eighteen, YEARS_PAGE_CAPACITY)).toEqual([eighteen])
  })

  it('moves the overflow to a continuation chunk', () => {
    const chunks = chunkRows(rows, YEARS_PAGE_CAPACITY)
    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toEqual(rows.slice(0, 18))
    expect(chunks[1]).toEqual(rows.slice(18))
  })

  it('handles empty, exact and unit sizes', () => {
    expect(chunkRows<number>([], 18)).toEqual([])
    expect(chunkRows([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ])
    expect(chunkRows([1, 2, 3], 1)).toEqual([[1], [2], [3]])
  })

  it('rejects a size that cannot make progress', () => {
    expect(() => chunkRows([1, 2], 0)).toThrow(RangeError)
    expect(() => chunkRows([1, 2], -3)).toThrow(RangeError)
    expect(() => chunkRows([1, 2], 1.5)).toThrow(RangeError)
  })
})

describe('fitLabel', () => {
  const measure = (text: string): number => text.length * 7

  it('keeps a label that already fits', () => {
    expect(fitLabel('Sommier', 70, measure)).toBe('Sommier')
    expect(fitLabel('', 70, measure)).toBe('')
  })

  it('truncates with an ellipsis under the width budget', () => {
    const label = 'Matelas Orthopédique Premium'
    const fitted = fitLabel(label, 70, measure)
    expect(fitted.endsWith('…')).toBe(true)
    expect(measure(fitted)).toBeLessThanOrEqual(70)
    expect(label.startsWith(fitted.slice(0, -1))).toBe(true)
    // One more character would not have fit: the cut is the longest possible.
    expect(measure(`${label.slice(0, fitted.length)}…`)).toBeGreaterThan(70)
  })

  it('falls back to the ellipsis alone when nothing fits', () => {
    expect(fitLabel('Lit coffre', 3, measure)).toBe('…')
  })

  it('does not split surrogate pairs', () => {
    const fitted = fitLabel('Matelas 🛏️ sur mesure', 56, measure)
    expect(fitted).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })
})
