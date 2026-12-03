import { describe, expect, it } from 'vitest'

import {
  addDays,
  businessDateOf,
  eachDay,
  formatDayShort,
  previousRange,
  rangeFor,
  startOfMonth,
} from './dates'

describe('business dates', () => {
  it('moves a late-night timestamp to the previous business day', () => {
    const late = new Date(2026, 0, 15, 2, 30)
    expect(businessDateOf(late, 4)).toBe('2026-01-14')
    expect(businessDateOf(late, 0)).toBe('2026-01-15')
  })

  it('adds days across month boundaries', () => {
    expect(addDays('2026-03-31', 1)).toBe('2026-04-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
  })

  it('builds range windows', () => {
    const range = rangeFor('7d', 0)
    expect(eachDay(range.from, range.to)).toHaveLength(7)
    expect(startOfMonth('2026-12-03')).toBe('2026-12-01')
  })

  it('computes the previous window with the same length', () => {
    const previous = previousRange('2026-12-01', '2026-12-07')
    expect(previous).toEqual({ from: '2026-11-24', to: '2026-11-30' })
  })

  it('renders an axis label without a weekday, in both languages', () => {
    const fr = formatDayShort('2026-12-03', 'fr')
    const ar = formatDayShort('2026-12-03', 'ar')
    expect(fr).toMatch(/3/)
    expect(ar).toMatch(/3/)
    expect(fr).not.toMatch(/jeu/i)
  })
})
