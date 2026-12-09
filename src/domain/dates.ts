import type { Period } from './types'

const HOUR_MS = 3_600_000

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** The business date a timestamp belongs to, given the configured shop day start. */
export function businessDateOf(date: Date, dayStartHour: number): string {
  const shifted = new Date(date.getTime() - dayStartHour * HOUR_MS)
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`
}

export function todayKey(dayStartHour: number): string {
  return businessDateOf(new Date(), dayStartHour)
}

export function keyToDate(key: string): Date {
  const [year = '1970', month = '01', day = '01'] = key.split('-')
  return new Date(Number(year), Number(month) - 1, Number(day))
}

export function addDays(key: string, days: number): string {
  const date = keyToDate(key)
  date.setDate(date.getDate() + days)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function startOfMonth(key: string): string {
  return `${key.slice(0, 7)}-01`
}

/** First day of the business year a key belongs to (`2026-12-09` → `2026-01-01`). */
export function startOfYear(key: string): string {
  return `${key.slice(0, 4)}-01-01`
}

export function rangeFor(period: Period, dayStartHour: number): { from: string; to: string } {
  const today = todayKey(dayStartHour)
  switch (period) {
    case 'today':
      return { from: today, to: today }
    case '7d':
      return { from: addDays(today, -6), to: today }
    case 'month':
      return { from: startOfMonth(today), to: today }
    case 'all':
      return { from: '2000-01-01', to: today }
  }
}

export function previousRange(from: string, to: string): { from: string; to: string } {
  const start = keyToDate(from)
  const end = keyToDate(to)
  const span = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1)
  return { from: addDays(from, -span), to: addDays(to, -span) }
}

export function eachDay(from: string, to: string, maxDays = 62): string[] {
  const days: string[] = []
  let cursor = from
  let guard = 0
  while (cursor <= to && guard < maxDays) {
    days.push(cursor)
    cursor = addDays(cursor, 1)
    guard += 1
  }
  return days
}

export function isInRange(key: string, from: string, to: string): boolean {
  return key >= from && key <= to
}

export function formatDayLabel(key: string, language: 'fr' | 'ar'): string {
  const today = todayKey(0)
  const yesterday = addDays(today, -1)
  if (key === today) return language === 'ar' ? 'اليوم' : "Aujourd'hui"
  if (key === yesterday) return language === 'ar' ? 'أمس' : 'Hier'
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    weekday: language === 'fr' ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
    numberingSystem: 'latn',
  }).format(keyToDate(key))
}

export function formatLongDay(key: string, language: 'fr' | 'ar'): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    numberingSystem: 'latn',
  }).format(keyToDate(key))
}

export function formatTime(iso: string, language: 'fr' | 'ar'): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    numberingSystem: 'latn',
  }).format(new Date(iso))
}

export function formatDateShort(key: string, language: 'fr' | 'ar'): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    day: 'numeric',
    month: 'short',
    numberingSystem: 'latn',
  }).format(keyToDate(key))
}

/** Axis label: day + month, never a weekday (keeps Arabic axes readable). */
export function formatDayShort(key: string, language: 'fr' | 'ar'): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-DZ' : 'fr-FR', {
    day: 'numeric',
    month: 'short',
    numberingSystem: 'latn',
  }).format(keyToDate(key))
}
