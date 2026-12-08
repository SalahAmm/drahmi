/**
 * Pure geometry of the Bilans chart: the drawing area and the amount callout.
 * Kept JavaScript-only so the clamping rules (first bar, last bar, tallest bar)
 * are unit-tested instead of eyeballed.
 */
export const CHART_WIDTH = 340
export const CHART_HEIGHT = 188
export const CHART_TOP = 42
export const CHART_BOTTOM = 22

export interface CalloutLayout {
  x: number
  y: number
  width: number
  height: number
  pointerX: number
}

export const CALLOUT_HEIGHT = 32
const CALLOUT_PADDING_X = 7
const CALLOUT_GAP = 7
const TEXT_WIDTH_FACTOR = 0.6
const CHART_EDGE = 4
const POINTER_INSET = 9

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Rough text width for the two callout lines; tabular digits are ~0.6 em wide. */
export function estimateTextWidth(text: string, fontSize: number): number {
  return text.length * fontSize * TEXT_WIDTH_FACTOR
}

/**
 * Places the amount bubble just above the pressed bar, clamped inside the chart
 * so the first and last bars never push it out of the drawing area, while the
 * pointer keeps aiming at the bar centre.
 */
export function layoutCallout(input: {
  center: number
  barTop: number
  chartWidth: number
  baseline: number
  textWidth: number
  height?: number
}): CalloutLayout {
  const height = input.height ?? CALLOUT_HEIGHT
  const maxWidth = Math.max(56, input.chartWidth - CHART_EDGE * 2)
  const width = clamp(input.textWidth + CALLOUT_PADDING_X * 2, 56, maxWidth)
  const x = clamp(
    input.center - width / 2,
    CHART_EDGE,
    Math.max(CHART_EDGE, input.chartWidth - CHART_EDGE - width),
  )
  const y = clamp(input.barTop - height - CALLOUT_GAP, 2, Math.max(2, input.baseline - height - 4))
  const pointerX = clamp(input.center, x + POINTER_INSET, x + width - POINTER_INSET)
  return { x, y, width, height, pointerX }
}
