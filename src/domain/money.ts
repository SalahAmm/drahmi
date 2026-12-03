import type { CurrencyEmphasis } from './types'

const NUMBER_LOCALE = 'fr-FR'
const FSI = '\u2068'
const PDI = '\u2069'

let currencyLabels = { da: 'DA', m: 'M' }

export function setCurrencyLabels(labels: { da: string; m: string }): void {
  currencyLabels = labels
}

/** Keeps an amount + currency label reading left-to-right inside Arabic (RTL) text. */
export function isolateMoney(value: string): string {
  return `${FSI}${value}${PDI}`
}

/** Keeps size labels like « 160×190 » in the same order inside RTL text. */
export function sizeText(value: string): string {
  return `\u200e${value}`
}

const numberFormatter = new Intl.NumberFormat(NUMBER_LOCALE)
const decimalFormatters = new Map<number, Intl.NumberFormat>()
const percentFormatters = new Map<string, Intl.NumberFormat>()

function decimalFormatter(maximumFractionDigits: number): Intl.NumberFormat {
  const cached = decimalFormatters.get(maximumFractionDigits)
  if (cached) return cached
  const formatter = new Intl.NumberFormat(NUMBER_LOCALE, {
    maximumFractionDigits,
    minimumFractionDigits: 0,
  })
  decimalFormatters.set(maximumFractionDigits, formatter)
  return formatter
}

function group(value: number): string {
  return numberFormatter.format(Math.round(value)).replace(/\u202f/g, '\u00a0')
}

function groupDecimal(value: number, maximumFractionDigits: number): string {
  return decimalFormatter(maximumFractionDigits)
    .format(value)
    .replace(/\u202f/g, '\u00a0')
}

export function formatNumber(value: number): string {
  return group(value)
}

export function formatDa(amountDa: number): string {
  return isolateMoney(`${group(amountDa)} ${currencyLabels.da}`)
}

/**
 * Mlayen = millions of centimes. 1 DA = 100 centimes, so 10 000 DA = 1 M.
 * 38 000 DA → « 3,8 M » ; 37 500 DA → « 3,75 M ».
 */
export function formatM(amountDa: number): string {
  return isolateMoney(`${groupDecimal(amountDa / 10_000, 3)} ${currencyLabels.m}`)
}

export function formatDual(
  amountDa: number,
  emphasis: CurrencyEmphasis,
  labels: { da: string; m: string } = currencyLabels,
): { primary: string; secondary: string } {
  const da = isolateMoney(`${group(amountDa)} ${labels.da}`)
  const m = isolateMoney(`${groupDecimal(amountDa / 10_000, 3)} ${labels.m}`)
  return emphasis === 'da' ? { primary: da, secondary: m } : { primary: m, secondary: da }
}

export function formatShortDa(amountDa: number): string {
  if (Math.abs(amountDa) >= 1_000_000) {
    return `${groupDecimal(amountDa / 1_000_000, 1)} M`
  }
  if (Math.abs(amountDa) >= 10_000) {
    return `${group(amountDa / 1000)} k`
  }
  return group(amountDa)
}

export function formatPct(value: number): string {
  const minimumFractionDigits = value < 10 && value > 0 ? 1 : 0
  const key = `${minimumFractionDigits}`
  let formatter = percentFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(NUMBER_LOCALE, {
      minimumFractionDigits,
      maximumFractionDigits: 1,
    })
    percentFormatters.set(key, formatter)
  }
  const formatted = formatter.format(value)
  return isolateMoney(`${formatted} %`)
}

export function digitsToAmount(digits: string): number {
  const clean = digits.replace(/\D/g, '')
  if (!clean) return 0
  const parsed = Number.parseInt(clean, 10)
  return Number.isFinite(parsed) ? parsed : 0
}

export function marginTone(marginDa: number, totalDa: number): 'loss' | 'thin' | 'healthy' {
  if (marginDa < 0) return 'loss'
  if (totalDa <= 0) return 'healthy'
  const pct = (marginDa / totalDa) * 100
  if (pct < 10) return 'thin'
  return 'healthy'
}
