import { formatDayLabel, formatDayShort, keyToDate } from '@/domain/dates'
import type { ChartBucket } from '@/domain/metrics'
import type { Period } from '@/domain/types'
import type { I18nKey } from '@/i18n'

/** The `t` function, typed without importing the React hook in a pure module. */
export type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** Human label of one chart bucket, shared with the detail card under the chart. */
export function bucketLabel(bucket: ChartBucket, lang: 'fr' | 'ar', t: Translate): string {
  if (bucket.kind === 'hour') {
    return t(
      bucket.key === '0'
        ? 'insights.morning'
        : bucket.key === '1'
          ? 'insights.noon'
          : bucket.key === '2'
            ? 'insights.afternoon'
            : 'insights.evening',
    )
  }
  if (bucket.kind === 'week') {
    return t('insights.week', { n: bucket.key.slice(1) })
  }
  if (bucket.kind === 'month') {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-DZ' : 'fr-FR', {
      month: 'long',
      numberingSystem: 'latn',
    }).format(keyToDate(`${bucket.key}-01`))
  }
  return formatDayLabel(bucket.startKey, lang)
}

/** Short axis label under each bar (Arabic days stay numbers for readability). */
export function axisLabel(bucket: ChartBucket, lang: 'fr' | 'ar', period: Period): string {
  if (period === 'month') return `S${bucket.key.slice(1)}`
  if (bucket.kind === 'day') {
    return lang === 'ar'
      ? String(Number(bucket.startKey.slice(8, 10)))
      : formatDayShort(bucket.startKey, lang)
  }
  if (bucket.kind === 'month') {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-DZ' : 'fr-FR', {
      month: 'short',
      numberingSystem: 'latn',
    }).format(keyToDate(`${bucket.key}-01`))
  }
  return bucket.kind === 'week' ? `S${bucket.key.slice(1)}` : bucket.key
}
