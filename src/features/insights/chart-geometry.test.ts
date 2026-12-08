import { describe, expect, it } from 'vitest'

import {
  CALLOUT_HEIGHT,
  CHART_BOTTOM,
  CHART_HEIGHT,
  CHART_WIDTH,
  estimateTextWidth,
  layoutCallout,
} from './chart-geometry'

/** Bottom of the bars, as computed by the chart itself. */
const BASELINE = CHART_HEIGHT - CHART_BOTTOM

describe('chart callout layout', () => {
  it('keeps the first bar bubble inside the chart', () => {
    const box = layoutCallout({
      center: 22,
      barTop: 120,
      chartWidth: CHART_WIDTH,
      baseline: BASELINE,
      textWidth: 80,
    })

    expect(box.x).toBe(4)
    expect(box.width).toBe(94)
    expect(box.x + box.width).toBeLessThanOrEqual(CHART_WIDTH - 4)
    expect(box.pointerX).toBeGreaterThanOrEqual(box.x + 9)
  })

  it('keeps the last bar bubble inside the chart', () => {
    const box = layoutCallout({
      center: 318,
      barTop: 120,
      chartWidth: CHART_WIDTH,
      baseline: BASELINE,
      textWidth: 80,
    })

    expect(box.x + box.width).toBe(CHART_WIDTH - 4)
    expect(box.pointerX).toBeLessThanOrEqual(box.x + box.width - 9)
  })

  it('clamps the tallest bar bubble under the top edge and above the bar', () => {
    const box = layoutCallout({
      center: 170,
      barTop: 42,
      chartWidth: CHART_WIDTH,
      baseline: BASELINE,
      textWidth: 80,
    })

    expect(box.y).toBeGreaterThanOrEqual(2)
    expect(box.y + box.height).toBeLessThan(42)
  })

  it('sits just above a short bar without leaving the drawing area', () => {
    const box = layoutCallout({
      center: 170,
      barTop: BASELINE,
      chartWidth: CHART_WIDTH,
      baseline: BASELINE,
      textWidth: 80,
    })

    expect(box.y + box.height).toBe(BASELINE - 7)
  })

  it('never grows wider than the chart', () => {
    const box = layoutCallout({
      center: 170,
      barTop: 120,
      chartWidth: CHART_WIDTH,
      baseline: BASELINE,
      textWidth: 900,
    })

    expect(box.width).toBe(CHART_WIDTH - 8)
    expect(box.x).toBe(4)
    expect(box.pointerX).toBeGreaterThanOrEqual(box.x + 9)
    expect(box.pointerX).toBeLessThanOrEqual(box.x + box.width - 9)
  })

  it('reserves room for the two money lines', () => {
    expect(estimateTextWidth('1 250 000 DA', 10)).toBeGreaterThan(estimateTextWidth('0 DA', 10))
    expect(CALLOUT_HEIGHT).toBe(32)
  })
})
