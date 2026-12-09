/**
 * Browser-only canvas renderer for the linked-shop balance PDF ("Boutique 2").
 *
 * Same technique as the owner's yearly report: one A4 page is painted per
 * canvas, encoded as a JPEG at 2.5× and handed to the dependency-free writer in
 * `pdf-writer.ts`, which keeps the Arabic shaping and RTL order the canvas
 * already produced. All visible copy comes from `translate`, every amount is a
 * whole-dinar value already formatted by the domain helpers — this module never
 * does money arithmetic.
 *
 * The linked shop stores no purchase price, no Fayda, no charges and no
 * cashier, so the sheet prints turnover, collected cash, reste, basket, sales
 * count, the month/day table and the rankings. Nothing else.
 */

import { formatDayShort, keyToDate } from '@/domain/dates'
import type { LinkedReport } from '@/domain/linked-report'
import { formatNumber, sizeText } from '@/domain/money'
import { monthName } from '@/domain/revenue-report'
import type { LinkedTopEntry } from '@/domain/linked-stats'
import type { Language } from '@/domain/types'
import { translate } from '@/i18n'

import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  CONTENT_WIDTH_PT,
  PAGE_MARGIN_PT,
  chunkRows,
  fitLabel,
  orderedRow,
  tableColumns,
} from './layout'
import type { ColumnAlign } from './layout'
import { writeImagePdf } from './pdf-writer'
import type { PdfImagePage, PdfInfo } from './pdf-writer'

const RENDER_SCALE = 2.5
const CANVAS_WIDTH_PX = Math.round(A4_WIDTH_PT * RENDER_SCALE)
const CANVAS_HEIGHT_PX = Math.round(A4_HEIGHT_PT * RENDER_SCALE)
const JPEG_QUALITY = 0.92

const FONT_FAMILY: Record<Language, string> = {
  fr: 'Plus Jakarta Sans Variable',
  ar: 'Alexandria Variable',
}
const FONT_WEIGHTS = [400, 500, 600, 700] as const

// Same light print palette as the owner's export: the linked sheet is always
// the warm daylight ledger, whichever theme the iPhone happens to use.
const COLOR_PAPER = '#FFFFFF'
const COLOR_INK = '#101418'
const COLOR_MUTED = '#59616D'
const COLOR_FAINT = '#6B7280'
const COLOR_HAIRLINE = '#E5E7EB'
const COLOR_SURFACE = '#F0F1EE'
const COLOR_EMERALD_BRIGHT = '#10B981'
const COLOR_AMBER = '#B45309'
const COLOR_AMBER_SOFT = '#FDF1DF'

const CONTENT_BOTTOM_PT = A4_HEIGHT_PT - PAGE_MARGIN_PT
const FOOTER_BASELINE_PT = A4_HEIGHT_PT - 26

// Page-1 header. The planning pass and the painting pass read the same
// constants, so "does the table still fit?" is exact.
const HEADER_RULE_Y = PAGE_MARGIN_PT
const HEADER_NAME_BASELINE = 64
const HEADER_SUBTITLE_BASELINE = 82
const HEADER_META_BASELINE = 108
const HEADER_HEIGHT = 124

// Running header of a continuation page (and of the rankings page).
const RUNNING_HEADER_NAME_BASELINE = 64
const RUNNING_HEADER_TITLE_BASELINE = 80
// Enough air under the running title for the section title of the continued
// table: 96 is where the section title starts, never under the header text.
const RUNNING_CONTENT_TOP = 96

// Five indicators on one row: total sold, collected, reste, basket, sales.
const KPI_TOP = HEADER_HEIGHT
const KPI_COLUMNS = 5
const KPI_CELL_HEIGHT = 56
const KPI_GAP = 8
const KPI_BOTTOM = KPI_TOP + KPI_CELL_HEIGHT

// Warnings stacked under the indicators: canceled tickets and truncated read.
const NOTE_TOP_GAP = 14
const NOTE_HEIGHT = 30
const NOTE_GAP = 8

// Table rhythm.
const SECTION_GAP = 26
const SECTION_TITLE_HEIGHT = 38
const TABLE_HEADER_HEIGHT = 22
const MONTH_ROW_HEIGHT = 28
const DAY_ROW_HEIGHT = 14

// Rankings block, printed either under the last table or on its own page.
const TOPS_GAP = 28
const TOPS_PAGE_TOP_GAP = 8
const TOPS_ENTRY_COUNT = 5
const TOPS_ENTRY_HEIGHT = 26
const TOPS_HEIGHT = 22 + TOPS_ENTRY_COUNT * TOPS_ENTRY_HEIGHT

// A daily table has no per-day breakdown beyond the amount: two columns are
// enough, and they still sum to the printed content width.
const DAY_COLUMNS: readonly ColumnSpec[] = [
  { widthPt: 247.28, align: 'start' },
  { widthPt: 260, align: 'end' },
]

interface Box {
  left: number
  right: number
}

type TextAlign = ColumnAlign | 'center'

interface TextOptions {
  weight: number
  size: number
  color: string
  align: TextAlign
}

interface Painter {
  ctx: CanvasRenderingContext2D
  family: string
  dir: 'ltr' | 'rtl'
}

interface CanvasSurface {
  canvas: HTMLCanvasElement
  painter: Painter
}

interface ColumnSpec {
  widthPt: number
  align: ColumnAlign
}

interface ColumnBox {
  column: ColumnSpec
  box: Box
}

interface TableRow {
  cells: string[]
}

type LinkedTableKind = 'months' | 'days'

interface PagePlan {
  /** Table printed on this page; `null` on the rankings-only page. */
  table: LinkedTableKind | null
  rows: TableRow[]
  /** Page 1 carries the full header, the indicators and the warnings. */
  first: boolean
  rankings: boolean
}

interface Kpi {
  label: string
  value: string
  color: string
}

interface TopSection {
  title: string
  entries: LinkedTopEntry[]
  kind: 'models' | 'sizes'
}

/** Isolate a run of Latin digits so Arabic does not reorder it. */
function isolate(text: string): string {
  return `\u2068${text}\u2069`
}

/** Whole dinars, drawn left-to-right even on the Arabic sheet. */
function amount(value: number): string {
  return isolate(formatNumber(value))
}

function contentBox(): Box {
  return { left: PAGE_MARGIN_PT, right: PAGE_MARGIN_PT + CONTENT_WIDTH_PT }
}

function localeOf(language: Language): string {
  return language === 'ar' ? 'ar-DZ' : 'fr-FR'
}

/** An ISO timestamp as a local date, `dateStyle` given by the caller. */
function formatIsoDate(
  iso: string,
  language: Language,
  options: Intl.DateTimeFormatOptions,
): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(localeOf(language), {
    ...options,
    numberingSystem: 'latn',
  }).format(date)
}

/** A business-date key (`YYYY-MM-DD`) as a local date, year included. */
function formatBusinessDate(key: string, language: Language): string {
  return new Intl.DateTimeFormat(localeOf(language), {
    dateStyle: 'medium',
    numberingSystem: 'latn',
  }).format(keyToDate(key))
}

function resolveAlign(align: TextAlign, dir: 'ltr' | 'rtl'): 'left' | 'right' | 'center' {
  if (align === 'center') return 'center'
  const startIsLeft = dir === 'ltr'
  if (align === 'start') return startIsLeft ? 'left' : 'right'
  return startIsLeft ? 'right' : 'left'
}

/** Paint text anchored on a box: `start`/`end` follow the writing direction. */
function paintText(
  painter: Painter,
  value: string,
  box: Box,
  baseline: number,
  options: TextOptions,
): void {
  const { ctx } = painter
  const align = resolveAlign(options.align, painter.dir)
  const x =
    align === 'center' ? (box.left + box.right) / 2 : align === 'left' ? box.left : box.right
  ctx.font = `${options.weight} ${options.size}px "${painter.family}"`
  ctx.fillStyle = options.color
  ctx.textAlign = align
  ctx.fillText(value, x, baseline)
}

function measureText(painter: Painter, value: string, weight: number, size: number): number {
  painter.ctx.font = `${weight} ${size}px "${painter.family}"`
  return painter.ctx.measureText(value).width
}

function horizontalRule(
  painter: Painter,
  box: Box,
  y: number,
  color: string,
  thickness: number,
): void {
  painter.ctx.fillStyle = color
  painter.ctx.fillRect(box.left, y, box.right - box.left, thickness)
}

function fillRoundedRect(
  painter: Painter,
  left: number,
  top: number,
  width: number,
  height: number,
  radius: number,
  color: string,
): void {
  const { ctx } = painter
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(left + r, top)
  ctx.lineTo(left + width - r, top)
  ctx.quadraticCurveTo(left + width, top, left + width, top + r)
  ctx.lineTo(left + width, top + height - r)
  ctx.quadraticCurveTo(left + width, top + height, left + width - r, top + height)
  ctx.lineTo(left + r, top + height)
  ctx.quadraticCurveTo(left, top + height, left, top + height - r)
  ctx.lineTo(left, top + r)
  ctx.quadraticCurveTo(left, top, left + r, top)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function columnBoxes(columns: readonly ColumnSpec[], content: Box): ColumnBox[] {
  let cursor = content.left
  return columns.map((column) => {
    const box = { left: cursor, right: cursor + column.widthPt }
    cursor += column.widthPt
    return { column, box }
  })
}

function drawSectionTitle(painter: Painter, top: number, title: string): number {
  const content = contentBox()
  paintText(painter, title, content, top + 14, {
    weight: 700,
    size: 15,
    color: COLOR_INK,
    align: 'start',
  })
  const ruleY = top + 22
  horizontalRule(painter, content, ruleY, COLOR_HAIRLINE, 0.7)
  painter.ctx.fillStyle = COLOR_EMERALD_BRIGHT
  const accentLeft = painter.dir === 'rtl' ? content.right - 28 : content.left
  painter.ctx.fillRect(accentLeft, ruleY, 28, 1.4)
  return top + SECTION_TITLE_HEIGHT
}

function notesOf(report: LinkedReport, language: Language): string[] {
  const notes: string[] = []
  if (report.canceledTickets > 0) {
    notes.push(
      translate(language, 'linkedPdf.canceledExcluded', {
        n: formatNumber(report.canceledTickets),
      }),
    )
  }
  if (report.truncated) notes.push(translate(language, 'linked.truncated'))
  return notes
}

function noteCount(report: LinkedReport): number {
  return (report.canceledTickets > 0 ? 1 : 0) + (report.truncated ? 1 : 0)
}

function notesBottom(count: number): number {
  if (count === 0) return KPI_BOTTOM
  return KPI_BOTTOM + NOTE_TOP_GAP + count * NOTE_HEIGHT + (count - 1) * NOTE_GAP
}

/** Y of the first data row of the page-1 table. */
function pageOneRowsTop(count: number): number {
  return notesBottom(count) + SECTION_GAP + SECTION_TITLE_HEIGHT + TABLE_HEADER_HEIGHT
}

/** Y of the first data row of a continuation-page table. */
const CONTINUATION_ROWS_TOP = RUNNING_CONTENT_TOP + SECTION_TITLE_HEIGHT + TABLE_HEADER_HEIGHT

function rankingsFit(tableBottom: number): boolean {
  return tableBottom + TOPS_GAP + TOPS_HEIGHT <= CONTENT_BOTTOM_PT
}

function kpisFor(report: LinkedReport, language: Language): Kpi[] {
  const totals = report.totals
  return [
    {
      label: translate(language, 'insights.totalSold'),
      value: amount(totals.ca),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'linked.collected'),
      value: amount(totals.collected),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'linked.remaining'),
      value: amount(totals.remaining),
      color: COLOR_AMBER,
    },
    {
      label: translate(language, 'insights.basket'),
      value: amount(totals.basketDa),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'journal.sales'),
      value: amount(totals.tickets),
      color: COLOR_INK,
    },
  ]
}

function drawKpiGrid(painter: Painter, kpis: Kpi[]): void {
  const content = contentBox()
  const cellWidth = (CONTENT_WIDTH_PT - KPI_GAP * (KPI_COLUMNS - 1)) / KPI_COLUMNS

  kpis.forEach((kpi, index) => {
    const row = Math.floor(index / KPI_COLUMNS)
    const logicalColumn = index % KPI_COLUMNS
    // Arabic mirrors the grid: the first indicator sits on the right edge.
    const column = painter.dir === 'rtl' ? KPI_COLUMNS - 1 - logicalColumn : logicalColumn
    const left = content.left + column * (cellWidth + KPI_GAP)
    const cellTop = KPI_TOP + row * (KPI_CELL_HEIGHT + KPI_GAP)

    fillRoundedRect(painter, left, cellTop, cellWidth, KPI_CELL_HEIGHT, 8, COLOR_SURFACE)
    const box = { left: left + 10, right: left + cellWidth - 10 }
    const maxWidth = box.right - box.left
    const label = fitLabel(kpi.label, maxWidth, (text) => measureText(painter, text, 600, 7.5))
    paintText(painter, label, box, cellTop + 20, {
      weight: 600,
      size: 7.5,
      color: COLOR_MUTED,
      align: 'start',
    })
    const value = fitLabel(kpi.value, maxWidth, (text) => measureText(painter, text, 700, 13))
    paintText(painter, value, box, cellTop + 43, {
      weight: 700,
      size: 13,
      color: kpi.color,
      align: 'start',
    })
  })
}

function drawNotes(painter: Painter, notes: string[]): number {
  if (notes.length === 0) return KPI_BOTTOM
  const content = contentBox()
  const top = KPI_BOTTOM + NOTE_TOP_GAP

  notes.forEach((note, index) => {
    const noteTop = top + index * (NOTE_HEIGHT + NOTE_GAP)
    fillRoundedRect(
      painter,
      content.left,
      noteTop,
      CONTENT_WIDTH_PT,
      NOTE_HEIGHT,
      8,
      COLOR_AMBER_SOFT,
    )
    const box = { left: content.left + 12, right: content.right - 12 }
    const fitted = fitLabel(note, box.right - box.left, (text) =>
      measureText(painter, text, 600, 9),
    )
    paintText(painter, fitted, box, noteTop + 20, {
      weight: 600,
      size: 9,
      color: COLOR_AMBER,
      align: 'start',
    })
  })

  return top + notes.length * NOTE_HEIGHT + (notes.length - 1) * NOTE_GAP
}

function drawPageHeader(painter: Painter, report: LinkedReport, language: Language): void {
  const content = contentBox()
  horizontalRule(painter, content, HEADER_RULE_Y, COLOR_HAIRLINE, 0.8)

  // A long boutique name must not run under the edition date or off the sheet.
  const name = fitLabel(report.label, CONTENT_WIDTH_PT, (text) =>
    measureText(painter, text, 700, 20),
  )
  paintText(painter, name, content, HEADER_NAME_BASELINE, {
    weight: 700,
    size: 20,
    color: COLOR_INK,
    align: 'start',
  })

  const subtitleParts = [translate(language, 'linkedPdf.title')]
  if (report.shopName) subtitleParts.push(report.shopName)
  const subtitle = fitLabel(subtitleParts.join(' · '), CONTENT_WIDTH_PT, (text) =>
    measureText(painter, text, 500, 10.5),
  )
  paintText(painter, subtitle, content, HEADER_SUBTITLE_BASELINE, {
    weight: 500,
    size: 10.5,
    color: COLOR_MUTED,
    align: 'start',
  })

  const generated = translate(language, 'linkedPdf.generated', {
    date: formatIsoDate(report.generatedAt, language, { dateStyle: 'long' }),
  })
  const generatedWidth = measureText(painter, generated, 400, 8.5)
  const period = translate(language, 'linkedPdf.period', {
    from: formatBusinessDate(report.from, language),
    to: formatBusinessDate(report.to, language),
  })
  const periodBoxWidth = CONTENT_WIDTH_PT - generatedWidth - 16
  paintText(
    painter,
    fitLabel(period, periodBoxWidth, (text) => measureText(painter, text, 500, 9.5)),
    content,
    HEADER_META_BASELINE,
    { weight: 500, size: 9.5, color: COLOR_MUTED, align: 'start' },
  )
  paintText(painter, generated, content, HEADER_META_BASELINE, {
    weight: 400,
    size: 8.5,
    color: COLOR_FAINT,
    align: 'end',
  })
}

/** Compact page header for a page that is not the first one. */
function drawRunningHeader(painter: Painter, report: LinkedReport, language: Language): number {
  const content = contentBox()
  horizontalRule(painter, content, HEADER_RULE_Y, COLOR_HAIRLINE, 0.8)

  const parts = [report.label]
  if (report.shopName) parts.push(report.shopName)
  const line = fitLabel(parts.join(' · '), CONTENT_WIDTH_PT, (text) =>
    measureText(painter, text, 700, 12),
  )
  paintText(painter, line, content, RUNNING_HEADER_NAME_BASELINE, {
    weight: 700,
    size: 12,
    color: COLOR_INK,
    align: 'start',
  })
  paintText(
    painter,
    translate(language, 'linkedPdf.title'),
    content,
    RUNNING_HEADER_TITLE_BASELINE,
    {
      weight: 400,
      size: 9,
      color: COLOR_MUTED,
      align: 'start',
    },
  )
  return RUNNING_CONTENT_TOP
}

function monthTableRows(report: LinkedReport, language: Language): TableRow[] {
  return report.months.map((month) => {
    const year = Number(month.month.slice(0, 4))
    const monthIndex = Number(month.month.slice(5, 7)) - 1
    // The remainder is an integer difference of two aggregates of the domain,
    // not a re-derived money rule: `ca − collected = Σ resteDa`.
    const remaining = month.ca - month.collected
    return {
      cells: [
        monthName(year, monthIndex, language),
        amount(month.tickets),
        amount(month.ca),
        amount(month.collected),
        amount(remaining),
      ],
    }
  })
}

function dayTableRows(report: LinkedReport, language: Language): TableRow[] {
  return report.days.map((day) => ({
    cells: [formatDayShort(day.date, language), amount(day.ca)],
  }))
}

function monthTableHeader(language: Language): string[] {
  return [
    translate(language, 'linkedPdf.months'),
    translate(language, 'journal.sales'),
    translate(language, 'insights.totalSold'),
    translate(language, 'linked.collected'),
    translate(language, 'linked.remaining'),
  ]
}

function dayTableHeader(language: Language): string[] {
  return [translate(language, 'linkedPdf.days'), translate(language, 'insights.totalSold')]
}

function drawTable(
  painter: Painter,
  columns: readonly ColumnSpec[],
  header: string[],
  rows: TableRow[],
  top: number,
  rowHeight: number,
): number {
  const content = contentBox()
  const boxes = columnBoxes(columns, content)
  // `boxes` is in physical order; the header and each row arrive in logical
  // order. Mirror the content too, otherwise Arabic would put the month name
  // in the amount's box on the far left.
  const orderedHeader = orderedRow(header, painter.dir)

  boxes.forEach(({ column, box }, index) => {
    paintText(painter, orderedHeader[index] ?? '', box, top + 15, {
      weight: 700,
      size: 8,
      color: COLOR_MUTED,
      align: column.align,
    })
  })
  horizontalRule(painter, content, top + TABLE_HEADER_HEIGHT - 0.5, COLOR_HAIRLINE, 0.7)

  let rowTop = top + TABLE_HEADER_HEIGHT
  rows.forEach((row, rowIndex) => {
    const cells = orderedRow(row.cells, painter.dir)
    const baseline = rowTop + rowHeight / 2 + 3.5
    boxes.forEach(({ column, box }, index) => {
      paintText(painter, cells[index] ?? '', box, baseline, {
        weight: 600,
        size: rowHeight >= MONTH_ROW_HEIGHT ? 10 : 9,
        color: COLOR_INK,
        align: column.align,
      })
    })
    if (rowIndex < rows.length - 1) {
      horizontalRule(painter, content, rowTop + rowHeight - 0.5, COLOR_HAIRLINE, 0.5)
    }
    rowTop += rowHeight
  })

  return rowTop
}

function drawLinkedTable(
  painter: Painter,
  plan: PagePlan,
  sectionTop: number,
  language: Language,
): number {
  const table: LinkedTableKind = plan.table ?? 'months'
  const title = translate(language, table === 'months' ? 'linked.perMonth' : 'linked.perDay')
  const columns: readonly ColumnSpec[] =
    table === 'months' ? tableColumns('months', painter.dir) : DAY_COLUMNS
  const header = table === 'months' ? monthTableHeader(language) : dayTableHeader(language)
  const rowHeight = table === 'months' ? MONTH_ROW_HEIGHT : DAY_ROW_HEIGHT
  const tableTop = drawSectionTitle(painter, sectionTop, title)
  return drawTable(painter, columns, header, plan.rows, tableTop, rowHeight)
}

function topLabel(entry: LinkedTopEntry, language: Language, kind: 'models' | 'sizes'): string {
  const label = language === 'ar' ? entry.nameAr : entry.nameFr
  // Size labels like « 160×190 » must keep their own left-to-right order.
  return kind === 'sizes' ? sizeText(label) : label
}

function drawTops(painter: Painter, top: number, report: LinkedReport, language: Language): void {
  const content = contentBox()
  const sections: TopSection[] = [
    {
      title: translate(language, 'linked.topProducts'),
      entries: report.topProducts.slice(0, TOPS_ENTRY_COUNT),
      kind: 'models',
    },
    {
      title: translate(language, 'linked.topSizes'),
      entries: report.topSizes.slice(0, TOPS_ENTRY_COUNT),
      kind: 'sizes',
    },
  ]
  // Two columns side by side; mirrored in Arabic so the models stay first.
  const ordered = painter.dir === 'rtl' ? [...sections].reverse() : sections
  const gap = 24
  const columnWidth = (CONTENT_WIDTH_PT - gap) / 2

  ordered.forEach((section, index) => {
    const left = content.left + index * (columnWidth + gap)
    const box = { left, right: left + columnWidth }
    paintText(painter, section.title, box, top + 12, {
      weight: 700,
      size: 11,
      color: COLOR_INK,
      align: 'start',
    })
    horizontalRule(painter, box, top + 18, COLOR_HAIRLINE, 0.5)

    if (section.entries.length === 0) {
      paintText(painter, translate(language, 'insights.noData'), box, top + 40, {
        weight: 400,
        size: 8,
        color: COLOR_MUTED,
        align: 'start',
      })
      return
    }

    section.entries.forEach((entry, entryIndex) => {
      const entryTop = top + 22 + entryIndex * TOPS_ENTRY_HEIGHT
      const qty = isolate(`×${formatNumber(entry.qty)}`)
      const qtyWidth = measureText(painter, qty, 500, 7.5)
      const label = fitLabel(
        topLabel(entry, language, section.kind),
        columnWidth - qtyWidth - 10,
        (text) => measureText(painter, text, 600, 9),
      )
      paintText(painter, label, box, entryTop + 10, {
        weight: 600,
        size: 9,
        color: COLOR_INK,
        align: 'start',
      })
      paintText(painter, qty, box, entryTop + 10, {
        weight: 500,
        size: 7.5,
        color: COLOR_FAINT,
        align: 'end',
      })
      paintText(painter, amount(entry.revenueDa), box, entryTop + 21, {
        weight: 700,
        size: 10,
        color: COLOR_INK,
        align: 'start',
      })
    })
  })
}

function drawFooter(painter: Painter, report: LinkedReport, language: Language): void {
  const content = contentBox()
  horizontalRule(painter, content, FOOTER_BASELINE_PT - 12, COLOR_HAIRLINE, 0.5)

  const dataAt = translate(language, 'linkedPdf.dataAt', {
    date: formatIsoDate(report.dataAt, language, { dateStyle: 'medium', timeStyle: 'short' }),
  })
  const dataWidth = measureText(painter, dataAt, 400, 7)
  const footer = fitLabel(
    translate(language, 'linkedPdf.footer'),
    CONTENT_WIDTH_PT - dataWidth - 16,
    (text) => measureText(painter, text, 400, 7),
  )
  paintText(painter, footer, content, FOOTER_BASELINE_PT, {
    weight: 400,
    size: 7,
    color: COLOR_FAINT,
    align: 'start',
  })
  paintText(painter, dataAt, content, FOOTER_BASELINE_PT, {
    weight: 400,
    size: 7,
    color: COLOR_FAINT,
    align: 'end',
  })
}

/**
 * Page 1 prints the header, the indicators, the warnings and the table; a
 * second page carries the end of a long daily table and/or the rankings. A
 * monthly table always leaves room for the rankings on the next page; a short
 * window with few rows keeps everything on its first page.
 */
function planPages(report: LinkedReport, language: Language): PagePlan[] {
  const count = noteCount(report)
  const pages: PagePlan[] = []

  if (report.days.length === 0) {
    const rows = monthTableRows(report, language)
    const firstTableBottom = pageOneRowsTop(count) + rows.length * MONTH_ROW_HEIGHT
    const first: PagePlan = {
      table: 'months',
      rows,
      first: true,
      rankings: rankingsFit(firstTableBottom),
    }
    pages.push(first)
    if (!first.rankings) pages.push({ table: null, rows: [], first: false, rankings: true })
    return pages
  }

  const allDays = dayTableRows(report, language)
  const firstCapacity = Math.max(
    1,
    Math.floor((CONTENT_BOTTOM_PT - pageOneRowsTop(count)) / DAY_ROW_HEIGHT),
  )
  const continuationCapacity = Math.max(
    1,
    Math.floor((CONTENT_BOTTOM_PT - CONTINUATION_ROWS_TOP) / DAY_ROW_HEIGHT),
  )
  const firstRows = allDays.slice(0, firstCapacity)
  const rest = allDays.slice(firstCapacity)
  const chunks = chunkRows(rest, continuationCapacity)

  if (chunks.length === 0) {
    const tableBottom = pageOneRowsTop(count) + firstRows.length * DAY_ROW_HEIGHT
    const rankingsOnFirst = rankingsFit(tableBottom)
    pages.push({ table: 'days', rows: firstRows, first: true, rankings: rankingsOnFirst })
    if (!rankingsOnFirst) pages.push({ table: null, rows: [], first: false, rankings: true })
    return pages
  }

  const lastRows = chunks[chunks.length - 1] ?? []
  const rankingsOnLast = rankingsFit(CONTINUATION_ROWS_TOP + lastRows.length * DAY_ROW_HEIGHT)
  pages.push({ table: 'days', rows: firstRows, first: true, rankings: false })
  chunks.forEach((rows, index) => {
    pages.push({
      table: 'days',
      rows,
      first: false,
      rankings: index === chunks.length - 1 && rankingsOnLast,
    })
  })
  if (!rankingsOnLast) pages.push({ table: null, rows: [], first: false, rankings: true })
  return pages
}

function drawPage(
  painter: Painter,
  plan: PagePlan,
  report: LinkedReport,
  language: Language,
): void {
  if (plan.first) {
    drawPageHeader(painter, report, language)
    drawKpiGrid(painter, kpisFor(report, language))
    let top = drawNotes(painter, notesOf(report, language)) + SECTION_GAP
    if (plan.table) top = drawLinkedTable(painter, plan, top, language)
    if (plan.rankings) drawTops(painter, top + TOPS_GAP, report, language)
  } else {
    let top = drawRunningHeader(painter, report, language)
    if (plan.table) top = drawLinkedTable(painter, plan, top, language)
    if (plan.rankings) {
      drawTops(painter, top + (plan.table ? TOPS_GAP : TOPS_PAGE_TOP_GAP), report, language)
    }
  }
  drawFooter(painter, report, language)
}

function asciiSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** `bilan-boutique-2-2026-01-01_2026-12-31.pdf`, always ASCII. */
export function linkedReportFilename(report: LinkedReport): string {
  const shop = asciiSlug(report.label) || 'boutique-2'
  return `bilan-${shop}-${report.from}_${report.to}.pdf`
}

async function loadReportFonts(family: string): Promise<void> {
  if (typeof document === 'undefined' || typeof document.fonts === 'undefined') return
  await Promise.all(FONT_WEIGHTS.map((weight) => document.fonts.load(`${weight} 12px "${family}"`)))
  await document.fonts.ready
}

function createSurface(family: string, dir: 'ltr' | 'rtl'): CanvasSurface {
  if (typeof document === 'undefined') {
    throw new Error('Le rendu PDF est disponible uniquement dans le navigateur')
  }
  const canvas = document.createElement('canvas')
  canvas.width = CANVAS_WIDTH_PX
  canvas.height = CANVAS_HEIGHT_PX
  const ctx = canvas.getContext('2d')
  if (ctx === null) throw new Error('Contexte canvas 2D indisponible')
  ctx.direction = dir
  ctx.textBaseline = 'alphabetic'
  return { canvas, painter: { ctx, family, dir } }
}

function resetPage(painter: Painter): void {
  const { ctx } = painter
  ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0)
  ctx.direction = painter.dir
  ctx.fillStyle = COLOR_PAPER
  ctx.fillRect(0, 0, A4_WIDTH_PT, A4_HEIGHT_PT)
}

function capturePage(canvas: HTMLCanvasElement): Promise<PdfImagePage> {
  return new Promise<PdfImagePage>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) {
          reject(new Error('Encodage JPEG impossible'))
          return
        }
        blob
          .arrayBuffer()
          .then(
            (buffer) =>
              resolve({ jpeg: new Uint8Array(buffer), width: canvas.width, height: canvas.height }),
            reject,
          )
      },
      'image/jpeg',
      JPEG_QUALITY,
    )
  })
}

/** What the linked-shop screen passes when the operator exports the balance. */
export interface LinkedPdfOptions {
  language: Language
}

/**
 * Render the linked-shop balance to a print-ready PDF. Browser only: it needs a
 * canvas, the two self-hosted variable fonts and `toBlob`. No network call, and
 * no cost, Fayda, charges or cashier is ever printed.
 */
export async function buildLinkedReportPdf(
  report: LinkedReport,
  options: LinkedPdfOptions,
): Promise<{ bytes: Uint8Array; filename: string }> {
  const { language } = options
  const dir: 'ltr' | 'rtl' = language === 'ar' ? 'rtl' : 'ltr'
  const family = FONT_FAMILY[language]

  await loadReportFonts(family)
  const plans = planPages(report, language)
  const { canvas, painter } = createSurface(family, dir)

  const pages: PdfImagePage[] = []
  for (const plan of plans) {
    resetPage(painter)
    drawPage(painter, plan, report, language)
    pages.push(await capturePage(canvas))
  }

  const info: PdfInfo = {
    title: translate(language, 'linked.pdfShareTitle', { shop: report.label }),
    creator: 'Drahmi',
  }

  return {
    bytes: writeImagePdf(pages, info),
    filename: linkedReportFilename(report),
  }
}
