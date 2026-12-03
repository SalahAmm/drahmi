import { describe, expect, it } from 'vitest'

import { digitsToAmount, formatDa, formatM, formatNumber, formatDual, marginTone } from './money'

function plain(value: string): string {
  return value
    .replace(/[\u2068\u2069]/g, '')
    .replace(/[\u202f\u00a0]/g, ' ')
    .trim()
}

describe('money formatting', () => {
  it('formats dinars with French grouping', () => {
    expect(plain(formatDa(38_000))).toBe('38 000 DA')
    expect(plain(formatNumber(1_250_000))).toBe('1 250 000')
  })

  it('formats mlayen as exact millions of centimes', () => {
    expect(plain(formatM(38_000))).toBe('3,8 M')
    expect(plain(formatM(37_500))).toBe('3,75 M')
    expect(plain(formatM(10_000))).toBe('1 M')
    expect(plain(formatM(0))).toBe('0 M')
  })

  it('swaps primary emphasis for the currency setting', () => {
    const daFirst = formatDual(38_000, 'da', { da: 'DA', m: 'M' })
    expect(plain(daFirst.primary)).toBe('38 000 DA')
    expect(plain(daFirst.secondary)).toBe('3,8 M')

    const mFirst = formatDual(38_000, 'm', { da: 'DA', m: 'M' })
    expect(plain(mFirst.primary)).toBe('3,8 M')
    expect(plain(mFirst.secondary)).toBe('38 000 DA')
  })

  it('parses keypad digits without floating point', () => {
    expect(digitsToAmount('38000')).toBe(38_000)
    expect(digitsToAmount('38 000')).toBe(38_000)
    expect(digitsToAmount('')).toBe(0)
    expect(digitsToAmount('abc')).toBe(0)
  })

  it('classifies margin tones', () => {
    expect(marginTone(10_000, 38_000)).toBe('healthy')
    expect(marginTone(1_000, 38_000)).toBe('thin')
    expect(marginTone(-1_000, 38_000)).toBe('loss')
  })
})
