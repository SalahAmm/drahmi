/**
 * Browser-only canvas renderer for the yearly revenue PDF.
 *
 * One A4 page is painted per canvas, encoded as a JPEG at 2.5× and handed to
 * the dependency-free writer in `pdf-writer.ts`. All visible copy comes from
 * `translate`, all amounts are whole dinars already formatted by the domain
 * helpers — this module never does money arithmetic.
 */

import { formatDa, formatNumber, sizeText } from '@/domain/money'
import { monthName } from '@/domain/revenue-report'
import type { RevenueReport, RevenueYear } from '@/domain/revenue-report'
import type { TopEntry } from '@/domain/metrics'
import type { Language } from '@/domain/types'
import { translate } from '@/i18n'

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
import type { ColumnAlign, TableColumn, TableKind } from './layout'
import { writeImagePdf } from './pdf-writer'
import type { PdfImagePage, PdfInfo } from './pdf-writer'

/** Everything the Bilans screen passes when the operator downloads a PDF. */
export interface RevenuePdfOptions {
  language: Language
  shopName: string
  generatedAt: Date
  /** Business date of the export, 'YYYY-MM-DD': drives the current-month tint. */
  today: string
  year: number
}

const RENDER_SCALE = 2.5
const CANVAS_WIDTH_PX = Math.round(A4_WIDTH_PT * RENDER_SCALE)
const CANVAS_HEIGHT_PX = Math.round(A4_HEIGHT_PT * RENDER_SCALE)
const JPEG_QUALITY = 0.92

const FONT_FAMILY: Record<Language, string> = {
  fr: 'Plus Jakarta Sans Variable',
  ar: 'Alexandria Variable',
}
const FONT_WEIGHTS = [400, 500, 600, 700] as const

// Light print palette only: the exported sheet is always the warm daylight
// ledger, whichever theme the iPhone happens to use.
const COLOR_PAPER = '#FFFFFF'
const COLOR_INK = '#101418'
const COLOR_MUTED = '#59616D'
const COLOR_FAINT = '#6B7280'
const COLOR_HAIRLINE = '#E5E7EB'
const COLOR_SURFACE = '#F0F1EE'
const COLOR_EMERALD = '#047857'
const COLOR_EMERALD_BRIGHT = '#10B981'
const COLOR_EMERALD_SOFT = '#E7F6EF'
const COLOR_AMBER = '#B45309'
const COLOR_AMBER_SOFT = '#FDF1DF'
const COLOR_CRIMSON = '#B91C1C'

// Vertical rhythm, in points. The planning pass and the painting pass read the
// same constants so "does the ranking fit under the years table?" is exact.
const SECTION_TITLE_HEIGHT = 38
const TABLE_HEADER_HEIGHT = 22
const MONTH_ROW_HEIGHT = 30
const PENDING_NOTE_HEIGHT = 32
const YEAR_ROW_HEIGHT = 24
const KPI_COLUMNS = 4
const KPI_CELL_HEIGHT = 56
const KPI_GAP = 8
const TOPS_GAP = 28
const TOPS_ENTRY_HEIGHT = 30
const TOPS_ENTRY_COUNT = 5
const TOPS_HEIGHT = 22 + TOPS_ENTRY_COUNT * TOPS_ENTRY_HEIGHT
const CONTENT_BOTTOM_PT = A4_HEIGHT_PT - PAGE_MARGIN_PT
const FOOTER_BASELINE_PT = A4_HEIGHT_PT - 26

// Reconciliation block at the top of page 2: a section title, six signed rows
// and one muted note. `RECONCILE_HEIGHT` is what page planning reserves before
// the years table, so the [reconcile + years + rankings] page stays exact.
const RECONCILE_ROW_HEIGHT = 19
const RECONCILE_ROW_COUNT = 6
const RECONCILE_NOTE_BASELINE = 16
const RECONCILE_SECTION_GAP = 30
const RECONCILE_HEIGHT =
  SECTION_TITLE_HEIGHT +
  RECONCILE_ROW_COUNT * RECONCILE_ROW_HEIGHT +
  RECONCILE_NOTE_BASELINE +
  RECONCILE_SECTION_GAP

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

interface TableRow {
  cells: string[]
  /** Small muted breakdown line drawn under the row. */
  subline?: string
  /** Emerald-soft tint for the month being lived. */
  highlight?: boolean
}

interface TableSpec {
  kind: TableKind
  header: string[]
  rows: TableRow[]
}

interface PagePlan {
  kind: 'overview' | 'years' | 'tops'
  years: RevenueYear[]
  /** True on the first years page (page 2): the Fayda reconciliation rides it. */
  reconcile: boolean
  tops: boolean
}

interface ReportContext {
  yearData: RevenueYear
  language: Language
  shopName: string
  generatedAt: Date
  today: string
  dir: 'ltr' | 'rtl'
}

interface Kpi {
  label: string
  value: string
  color: string
}

interface ReconcileRow {
  label: string
  value: string
  emphasis?: 'total'
  color?: string
}

interface TopSection {
  title: string
  entries: TopEntry[]
  kind: 'models' | 'sizes'
}

interface ColumnBox {
  column: TableColumn
  box: Box
}

const SHARE_FORMATTER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })

function formatShare(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  return SHARE_FORMATTER.format(value)
}

function contentBox(): Box {
  return { left: PAGE_MARGIN_PT, right: PAGE_MARGIN_PT + CONTENT_WIDTH_PT }
}

/** Isolate a run of Latin digits so Arabic does not reorder it. */
function isolate(text: string): string {
  return `\u2068${text}\u2069`
}

/** Whole dinars, drawn left-to-right even on the Arabic sheet. */
function amount(value: number): string {
  return isolate(formatNumber(value))
}

function formatGeneratedDate(date: Date, language: Language): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    dateStyle: 'long',
    numberingSystem: 'latn',
  }).format(date)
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

function columnBoxes(columns: TableColumn[], content: Box): ColumnBox[] {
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

function kpisFor(yearData: RevenueYear, language: Language): Kpi[] {
  const metrics = yearData.metrics
  return [
    {
      label: translate(language, 'insights.totalSold'),
      value: amount(metrics.ca),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'insights.caisse'),
      value: amount(metrics.encaisse),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'insights.fayda'),
      value: amount(metrics.faydaNette),
      color: metrics.faydaNette < 0 ? COLOR_CRIMSON : COLOR_EMERALD,
    },
    {
      label: translate(language, 'insights.capital'),
      value: amount(metrics.rasElMal),
      color: COLOR_AMBER,
    },
    {
      label: translate(language, 'insights.sortiesShort'),
      value: amount(metrics.sorties),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'insights.sales'),
      value: amount(metrics.nbVentes),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'insights.basket'),
      value: amount(metrics.panierMoyen),
      color: COLOR_INK,
    },
    {
      label: translate(language, 'journal.reste'),
      value: amount(metrics.resteEnAttente),
      color: COLOR_INK,
    },
  ]
}

function drawKpiGrid(painter: Painter, top: number, kpis: Kpi[]): number {
  const content = contentBox()
  const cellWidth = (CONTENT_WIDTH_PT - KPI_GAP * (KPI_COLUMNS - 1)) / KPI_COLUMNS

  kpis.forEach((kpi, index) => {
    const row = Math.floor(index / KPI_COLUMNS)
    const logicalColumn = index % KPI_COLUMNS
    // Arabic mirrors the grid: the first indicator sits on the right edge.
    const column = painter.dir === 'rtl' ? KPI_COLUMNS - 1 - logicalColumn : logicalColumn
    const left = content.left + column * (cellWidth + KPI_GAP)
    const cellTop = top + row * (KPI_CELL_HEIGHT + KPI_GAP)

    fillRoundedRect(painter, left, cellTop, cellWidth, KPI_CELL_HEIGHT, 8, COLOR_SURFACE)
    const box = { left: left + 12, right: left + cellWidth - 12 }
    paintText(painter, kpi.label, box, cellTop + 20, {
      weight: 600,
      size: 8,
      color: COLOR_MUTED,
      align: 'start',
    })
    paintText(painter, kpi.value, box, cellTop + 43, {
      weight: 700,
      size: 14,
      color: kpi.color,
      align: 'start',
    })
  })

  const rowCount = Math.ceil(kpis.length / KPI_COLUMNS)
  return top + rowCount * KPI_CELL_HEIGHT + (rowCount - 1) * KPI_GAP
}

function drawTable(painter: Painter, spec: TableSpec, top: number, rowHeight: number): number {
  const content = contentBox()
  const boxes = columnBoxes(tableColumns(spec.kind, painter.dir), content)
  // `boxes` is in physical order; the header and each row arrive in logical
  // order. Mirror the content too, otherwise Arabic would put the month name
  // in the fayda-width box on the far left.
  const header = orderedRow(spec.header, painter.dir)

  for (const [index, { column, box }] of boxes.entries()) {
    paintText(painter, header[index] ?? '', box, top + 15, {
      weight: 700,
      size: 8,
      color: COLOR_MUTED,
      align: column.align,
    })
  }
  horizontalRule(painter, content, top + TABLE_HEADER_HEIGHT - 0.5, COLOR_HAIRLINE, 0.7)

  let rowTop = top + TABLE_HEADER_HEIGHT
  spec.rows.forEach((row, rowIndex) => {
    if (row.highlight === true) {
      fillRoundedRect(
        painter,
        content.left - 4,
        rowTop - 2,
        CONTENT_WIDTH_PT + 8,
        rowHeight - 1,
        6,
        COLOR_EMERALD_SOFT,
      )
    }

    const cells = orderedRow(row.cells, painter.dir)
    const baseline = row.subline === undefined ? rowTop + rowHeight / 2 + 3.5 : rowTop + 13
    for (const [index, { column, box }] of boxes.entries()) {
      paintText(painter, cells[index] ?? '', box, baseline, {
        weight: 600,
        size: 10,
        color: COLOR_INK,
        align: column.align,
      })
    }

    if (row.subline !== undefined) {
      paintText(painter, row.subline, content, rowTop + 25, {
        weight: 400,
        size: 7,
        color: COLOR_MUTED,
        align: 'start',
      })
    }

    if (rowIndex < spec.rows.length - 1) {
      horizontalRule(painter, content, rowTop + rowHeight - 0.5, COLOR_HAIRLINE, 0.5)
    }
    rowTop += rowHeight
  })

  return rowTop
}

function monthHeader(language: Language): string[] {
  return [
    translate(language, 'report.monthColumn'),
    translate(language, 'insights.sales'),
    translate(language, 'insights.totalSold'),
    translate(language, 'insights.caisse'),
    translate(language, 'insights.fayda'),
  ]
}

function monthRows(yearData: RevenueYear, language: Language, today: string): TableRow[] {
  // The tinted row follows the injected business date, never the wall clock,
  // so the same report always prints the same sheet (retries, QA, previews).
  const highlightMonth =
    today.slice(0, 4) === String(yearData.year) ? Number(today.slice(5, 7)) - 1 : -1

  return yearData.months.map((month) => ({
    cells: [
      monthName(yearData.year, month.monthIndex, language),
      amount(month.metrics.nbVentes),
      amount(month.metrics.ca),
      amount(month.metrics.encaisse),
      amount(month.metrics.faydaNette),
    ],
    // Charges are what actually subtracts from the Fayda; Sorties is the total
    // cash out. Both belong on the reconciliation line under each month.
    subline: `${translate(language, 'insights.capital')} ${amount(
      month.metrics.rasElMal,
    )} · ${translate(language, 'report.charges')} ${amount(
      month.metrics.charges,
    )} · ${translate(language, 'insights.sortiesShort')} ${amount(month.metrics.sorties)}`,
    highlight: month.monthIndex === highlightMonth,
  }))
}

function drawPendingNote(
  painter: Painter,
  top: number,
  yearData: RevenueYear,
  language: Language,
): void {
  const content = contentBox()
  // The whole pending sale is outside the Fayda until its cost exists, so the
  // note states the pending revenue, not the value of the missing lines alone.
  const note = translate(language, 'report.pendingNote', {
    count: formatNumber(yearData.metrics.pendingCostCount),
    amount: formatDa(yearData.pendingRevenue),
  })
  fillRoundedRect(
    painter,
    content.left,
    top,
    CONTENT_WIDTH_PT,
    PENDING_NOTE_HEIGHT,
    8,
    COLOR_AMBER_SOFT,
  )
  paintText(painter, note, { left: content.left + 12, right: content.right - 12 }, top + 21, {
    weight: 600,
    size: 9,
    color: COLOR_AMBER,
    align: 'start',
  })
}

/** One muted line in the existing KPI→table gap: the year's cash breakdown. */
function drawAnnualChargesLine(
  painter: Painter,
  baseline: number,
  yearData: RevenueYear,
  language: Language,
): void {
  const metrics = yearData.metrics
  const line = `${translate(language, 'insights.capital')} ${amount(
    metrics.rasElMal,
  )} · ${translate(language, 'report.charges')} ${amount(
    metrics.charges,
  )} · ${translate(language, 'insights.sortiesShort')} ${amount(metrics.sorties)}`
  paintText(painter, line, contentBox(), baseline, {
    weight: 500,
    size: 8,
    color: COLOR_MUTED,
    align: 'start',
  })
}

/** Page-1 pointer to the full reconciliation printed at the top of page 2. */
function drawReconcileHint(painter: Painter, baseline: number, language: Language): void {
  paintText(painter, translate(language, 'report.reconcileHint'), contentBox(), baseline, {
    weight: 400,
    size: 8,
    color: COLOR_MUTED,
    align: 'start',
  })
}

function drawOverviewPage(painter: Painter, context: ReportContext): void {
  const { yearData, language, shopName, generatedAt, today } = context
  const content = contentBox()

  horizontalRule(painter, content, PAGE_MARGIN_PT, COLOR_HAIRLINE, 0.8)
  let top = PAGE_MARGIN_PT + 22
  // A long boutique name must not run under the unit note or off the sheet.
  const fittedShopName = fitLabel(shopName, CONTENT_WIDTH_PT, (text) =>
    measureText(painter, text, 700, 20),
  )
  paintText(painter, fittedShopName, content, top, {
    weight: 700,
    size: 20,
    color: COLOR_INK,
    align: 'start',
  })
  paintText(painter, translate(language, 'report.title'), content, top + 16, {
    weight: 500,
    size: 10.5,
    color: COLOR_MUTED,
    align: 'start',
  })

  top += 52
  paintText(
    painter,
    translate(language, 'report.yearHeading', { year: String(yearData.year) }),
    content,
    top,
    { weight: 700, size: 30, color: COLOR_INK, align: 'start' },
  )
  paintText(
    painter,
    translate(language, 'report.generatedOn', {
      date: formatGeneratedDate(generatedAt, language),
    }),
    content,
    top + 17,
    { weight: 400, size: 10, color: COLOR_FAINT, align: 'start' },
  )
  // Once the sheet leaves the app it must state its unit: one discreet note,
  // on the same line as the edition date, at the opposite end of the page.
  paintText(painter, translate(language, 'report.amountsInDa'), content, top + 17, {
    weight: 500,
    size: 9,
    color: COLOR_MUTED,
    align: 'end',
  })

  top += 43
  const kpiBottom = drawKpiGrid(painter, top, kpisFor(yearData, language))
  drawAnnualChargesLine(painter, kpiBottom + 14, yearData, language)
  top = kpiBottom + 28
  top = drawSectionTitle(painter, top, translate(language, 'report.monthsTitle'))
  top = drawTable(
    painter,
    {
      kind: 'months',
      header: monthHeader(language),
      rows: monthRows(yearData, language, today),
    },
    top,
    MONTH_ROW_HEIGHT,
  )

  const pendingCostCount = yearData.metrics.pendingCostCount
  const noteTop = top + 8
  if (pendingCostCount > 0) drawPendingNote(painter, noteTop, yearData, language)
  // The pointer sits under the pending-cost note, or directly under the table
  // when there is none; the exact arithmetic lives on page 2.
  const hintBaseline = pendingCostCount > 0 ? noteTop + PENDING_NOTE_HEIGHT + 12 : top + 16
  drawReconcileHint(painter, hintBaseline, language)
}

function yearHeader(language: Language): string[] {
  return [
    translate(language, 'report.yearColumn'),
    translate(language, 'insights.sales'),
    translate(language, 'insights.totalSold'),
    translate(language, 'insights.caisse'),
    translate(language, 'insights.fayda'),
  ]
}

function yearRows(years: RevenueYear[]): TableRow[] {
  return years.map((year) => ({
    cells: [
      isolate(String(year.year)),
      amount(year.metrics.nbVentes),
      amount(year.metrics.ca),
      amount(year.metrics.encaisse),
      amount(year.metrics.faydaNette),
    ],
  }))
}

function topLabel(entry: TopEntry, language: Language, kind: 'models' | 'sizes'): string {
  const label = language === 'ar' ? entry.labelAr : entry.labelFr
  // Size labels like « 160×190 » must keep their own left-to-right order.
  return kind === 'sizes' ? sizeText(label) : label
}

function drawTops(painter: Painter, top: number, context: ReportContext): void {
  const { yearData, language } = context
  const content = contentBox()
  const sections: TopSection[] = [
    {
      title: translate(language, 'insights.topModels'),
      entries: yearData.topModels.slice(0, TOPS_ENTRY_COUNT),
      kind: 'models',
    },
    {
      title: translate(language, 'insights.topSizes'),
      entries: yearData.topSizes.slice(0, TOPS_ENTRY_COUNT),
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
      const share = translate(language, 'insights.share', { p: formatShare(entry.sharePct) })
      const shareWidth = measureText(painter, share, 500, 7.5)
      const fitted = fitLabel(
        topLabel(entry, language, section.kind),
        columnWidth - shareWidth - 10,
        (text) => measureText(painter, text, 600, 9),
      )
      paintText(painter, fitted, box, entryTop + 10, {
        weight: 600,
        size: 9,
        color: COLOR_INK,
        align: 'start',
      })
      paintText(painter, share, box, entryTop + 10, {
        weight: 500,
        size: 7.5,
        color: COLOR_FAINT,
        align: 'end',
      })
      paintText(painter, amount(entry.revenueDa), box, entryTop + 23, {
        weight: 700,
        size: 10.5,
        color: COLOR_INK,
        align: 'start',
      })
    })
  })
}

/**
 * The exact Fayda arithmetic, printed once at the top of page 2. Every term is
 * a whole-dinar value already computed by the domain, so the equality holds by
 * construction: faydaNette = (ca − pendingRevenue) − rasElMal + marginReversals
 * − charges.
 */
function drawReconcileBlock(
  painter: Painter,
  top: number,
  yearData: RevenueYear,
  language: Language,
): number {
  const content = contentBox()
  const metrics = yearData.metrics
  // `marginReversals` can be negative (a partial refund reverses margin), so
  // the row prints its own sign and the absolute amount — never "+ -1 500".
  const adjustments = metrics.marginReversals
  const rows: ReconcileRow[] = [
    { label: translate(language, 'insights.totalSold'), value: amount(metrics.ca) },
    {
      label: `− ${translate(language, 'report.reconcilePending')}`,
      value: amount(yearData.pendingRevenue),
    },
    { label: `− ${translate(language, 'insights.capital')}`, value: amount(metrics.rasElMal) },
    {
      label: `${adjustments < 0 ? '−' : '+'} ${translate(language, 'report.reconcileAdjustments')}`,
      value: amount(Math.abs(adjustments)),
    },
    { label: `− ${translate(language, 'report.charges')}`, value: amount(metrics.charges) },
    {
      label: `= ${translate(language, 'insights.fayda')}`,
      value: amount(metrics.faydaNette),
      emphasis: 'total',
      color: metrics.faydaNette < 0 ? COLOR_CRIMSON : COLOR_EMERALD,
    },
  ]

  const rowsTop = drawSectionTitle(painter, top, translate(language, 'report.reconcileTitle'))
  rows.forEach((row, index) => {
    const rowTop = rowsTop + index * RECONCILE_ROW_HEIGHT
    if (row.emphasis === 'total') {
      horizontalRule(painter, content, rowTop - 2, COLOR_HAIRLINE, 0.6)
    }
    const baseline = rowTop + 13
    const weight = row.emphasis === 'total' ? 700 : 500
    const size = row.emphasis === 'total' ? 10 : 9
    const color = row.color ?? COLOR_INK
    paintText(painter, row.label, content, baseline, {
      weight,
      size,
      color,
      align: 'start',
    })
    paintText(painter, row.value, content, baseline, {
      weight,
      size,
      color,
      align: 'end',
    })
  })

  const noteBaseline = rowsTop + rows.length * RECONCILE_ROW_HEIGHT + RECONCILE_NOTE_BASELINE
  paintText(painter, translate(language, 'report.reconcileNote'), content, noteBaseline, {
    weight: 400,
    size: 7.5,
    color: COLOR_MUTED,
    align: 'start',
  })

  return top + RECONCILE_HEIGHT
}

function drawYearsPage(painter: Painter, plan: PagePlan, context: ReportContext): void {
  let top = PAGE_MARGIN_PT
  if (plan.reconcile) top = drawReconcileBlock(painter, top, context.yearData, context.language)
  top = drawSectionTitle(painter, top, translate(context.language, 'report.yearsTitle'))
  top = drawTable(
    painter,
    { kind: 'years', header: yearHeader(context.language), rows: yearRows(plan.years) },
    top,
    YEAR_ROW_HEIGHT,
  )
  if (plan.tops) drawTops(painter, top + TOPS_GAP, context)
}

function drawFooter(
  painter: Painter,
  pageIndex: number,
  pageCount: number,
  language: Language,
): void {
  const content = contentBox()
  horizontalRule(painter, content, FOOTER_BASELINE_PT - 12, COLOR_HAIRLINE, 0.5)
  paintText(painter, translate(language, 'report.exportNote'), content, FOOTER_BASELINE_PT, {
    weight: 400,
    size: 7,
    color: COLOR_FAINT,
    align: 'start',
  })
  paintText(
    painter,
    translate(language, 'report.page', {
      current: String(pageIndex + 1),
      total: String(pageCount),
    }),
    content,
    FOOTER_BASELINE_PT,
    { weight: 400, size: 7, color: COLOR_FAINT, align: 'end' },
  )
}

function drawPage(
  painter: Painter,
  plan: PagePlan,
  context: ReportContext,
  pageIndex: number,
  pageCount: number,
): void {
  switch (plan.kind) {
    case 'overview':
      drawOverviewPage(painter, context)
      break
    case 'years':
      drawYearsPage(painter, plan, context)
      break
    case 'tops':
      drawTops(painter, PAGE_MARGIN_PT, context)
      break
  }
  drawFooter(painter, pageIndex, pageCount, context.language)
}

/** True when the model/size rankings fit under a years table of that length. */
function topsFitUnderYearTable(rowCount: number, reconcile: boolean): boolean {
  const tableTop = PAGE_MARGIN_PT + (reconcile ? RECONCILE_HEIGHT : 0) + SECTION_TITLE_HEIGHT
  const tableBottom = tableTop + TABLE_HEADER_HEIGHT + rowCount * YEAR_ROW_HEIGHT
  return tableBottom + TOPS_GAP + TOPS_HEIGHT <= CONTENT_BOTTOM_PT
}

/**
 * Page 1 is the year overview; the reconciliation block opens page 2, then the
 * years table is chunked 18 rows per page. The rankings ride the last years
 * page when they fit there and get their own page otherwise.
 */
function planPages(report: RevenueReport): PagePlan[] {
  const plans: PagePlan[] = [{ kind: 'overview', years: [], reconcile: false, tops: false }]
  const chunks = chunkRows(report.years, YEARS_PAGE_CAPACITY)
  if (chunks.length === 0) {
    plans.push({ kind: 'tops', years: [], reconcile: false, tops: true })
    return plans
  }

  chunks.forEach((years, index) => {
    const reconcile = index === 0
    const isLast = index === chunks.length - 1
    plans.push({
      kind: 'years',
      years,
      reconcile,
      tops: isLast && topsFitUnderYearTable(years.length, reconcile),
    })
  })

  const last = plans[plans.length - 1]
  if (last?.kind === 'years' && !last.tops) {
    plans.push({ kind: 'tops', years: [], reconcile: false, tops: true })
  }
  return plans
}

function resolveYear(report: RevenueReport, requestedYear: number): RevenueYear {
  const requested = report.years.find((year) => year.year === requestedYear)
  if (requested) return requested
  const fallback = report.years.find((year) => year.year === report.currentYear) ?? report.years[0]
  if (!fallback) throw new Error('Aucune année à rendre')
  return fallback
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

/**
 * Render the selected year of the report to a print-ready PDF. Browser only:
 * it needs a canvas, the two self-hosted variable fonts and `toBlob`.
 */
export async function buildRevenueReportPdf(
  report: RevenueReport,
  options: RevenuePdfOptions,
): Promise<{ bytes: Uint8Array; filename: string }> {
  const yearData = resolveYear(report, options.year)
  const dir: 'ltr' | 'rtl' = options.language === 'ar' ? 'rtl' : 'ltr'
  const family = FONT_FAMILY[options.language]
  const context: ReportContext = {
    yearData,
    language: options.language,
    shopName: options.shopName,
    generatedAt: options.generatedAt,
    today: options.today,
    dir,
  }

  await loadReportFonts(family)
  const plans = planPages(report)
  const { canvas, painter } = createSurface(family, dir)

  const pages: PdfImagePage[] = []
  for (const [index, plan] of plans.entries()) {
    resetPage(painter)
    drawPage(painter, plan, context, index, plans.length)
    pages.push(await capturePage(canvas))
  }

  const info: PdfInfo = {
    title: translate(options.language, 'report.shareTitle', { shop: options.shopName }),
    creator: 'Drahmi',
  }

  return {
    bytes: writeImagePdf(pages, info),
    filename: `drahmi-bilan-${yearData.year}.pdf`,
  }
}
