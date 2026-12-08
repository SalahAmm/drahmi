import type { ChartBucket } from '@/domain/metrics'
import { formatNumber } from '@/domain/money'
import type { Period } from '@/domain/types'
import { useI18n } from '@/i18n'

import {
  CHART_BOTTOM,
  CHART_HEIGHT,
  CHART_TOP,
  CHART_WIDTH,
  estimateTextWidth,
  layoutCallout,
} from './chart-geometry'
import { axisLabel, bucketLabel } from './chart-labels'

/**
 * Bars (what came in) plus a Fayda line (what stayed). Pressing a bar opens a
 * small amount bubble attached to that bar: the monthly and yearly views have
 * too many bars to print every amount, so the tap is the detail.
 */
export function SpendChart({
  buckets,
  lang,
  selectedKey,
  onSelect,
  period,
}: {
  buckets: ChartBucket[]
  lang: 'fr' | 'ar'
  selectedKey: string | null
  onSelect: (key: string) => void
  period: Period
}) {
  const { t } = useI18n()
  const width = CHART_WIDTH
  const height = CHART_HEIGHT
  const top = CHART_TOP
  const bottom = CHART_BOTTOM
  const innerHeight = height - top - bottom
  const innerWidth = width - 16
  const slotWidth = innerWidth / Math.max(1, buckets.length)
  const maxValue = Math.max(
    1,
    ...buckets.map((bucket) => Math.max(bucket.encaisse, Math.max(0, bucket.fayda))),
  )
  const baseline = top + innerHeight
  const barWidth = Math.min(22, slotWidth * 0.48)

  const points = buckets
    .map((bucket, index) => {
      const x = 8 + index * slotWidth + slotWidth / 2
      const value = Math.max(0, bucket.fayda)
      const y = baseline - (value / maxValue) * innerHeight
      return `${x},${y}`
    })
    .join(' ')

  const selectedIndex = buckets.findIndex((bucket) => bucket.key === selectedKey)
  const selectedBucket = selectedIndex >= 0 ? buckets[selectedIndex] : undefined
  const selectedBarTop = selectedBucket
    ? baseline - (Math.max(0, selectedBucket.encaisse) / maxValue) * innerHeight
    : baseline
  const selectedCenter = 8 + selectedIndex * slotWidth + slotWidth / 2

  return (
    <div dir="ltr" className="mt-2">
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={t('insights.chartTitle')}
        className="block"
      >
        <line
          x1="4"
          x2={width - 4}
          y1={baseline}
          y2={baseline}
          stroke="var(--border)"
          strokeWidth="1"
        />
        <polyline
          points={points}
          fill="none"
          stroke="var(--fayda)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {buckets.map((bucket, index) => {
          const center = 8 + index * slotWidth + slotWidth / 2
          const selected = bucket.key === selectedKey
          const encaisseHeight = (bucket.encaisse / maxValue) * innerHeight
          const barTop = baseline - encaisseHeight
          const faydaY = baseline - (Math.max(0, bucket.fayda) / maxValue) * innerHeight
          const label = bucketLabel(bucket, lang, t)
          // The pressed bar prints its amount in the bubble instead.
          const showAmount = buckets.length <= 7 && !selected
          return (
            <g
              key={bucket.key}
              data-chart-bucket={bucket.key}
              role="button"
              tabIndex={0}
              aria-label={`${label}: ${formatNumber(bucket.encaisse)} ${t('money.da')} ${t('insights.legendIn')}, ${formatNumber(bucket.fayda)} ${t('money.da')} ${t('insights.legendRest')}`}
              aria-pressed={selected}
              onClick={() => onSelect(bucket.key)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelect(bucket.key)
                }
              }}
              className="cursor-pointer outline-none"
            >
              <rect
                x={center - slotWidth / 2}
                y={0}
                width={slotWidth}
                height={height}
                fill="transparent"
              />
              <rect
                x={center - barWidth / 2}
                y={barTop}
                width={barWidth}
                height={Math.max(2, encaisseHeight)}
                rx={Math.min(5, barWidth / 2)}
                fill="var(--fayda-bright)"
                opacity={selected ? 0.9 : 0.45}
              />
              <circle
                cx={center}
                cy={faydaY}
                r={selected ? 3.4 : 2.2}
                fill="var(--fayda)"
                opacity={selected ? 1 : 0.75}
              />
              {bucket.encaisse > 0 && showAmount && (
                <text
                  x={index === buckets.length - 1 ? width - 8 : index === 0 ? 8 : center}
                  y={Math.max(10, barTop - 5)}
                  textAnchor={
                    index === buckets.length - 1 ? 'end' : index === 0 ? 'start' : 'middle'
                  }
                  fontSize="9"
                  fontWeight="500"
                  fill="var(--faint-foreground)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatNumber(bucket.encaisse)}
                </text>
              )}
              <text
                x={index === buckets.length - 1 ? width - 8 : index === 0 ? 8 : center}
                y={height - 7}
                textAnchor={index === buckets.length - 1 ? 'end' : index === 0 ? 'start' : 'middle'}
                fontSize="9"
                fill={selected ? 'var(--foreground)' : 'var(--faint-foreground)'}
                fontWeight={selected ? '700' : '500'}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {axisLabel(bucket, lang, period)}
              </text>
            </g>
          )
        })}

        {selectedBucket && (
          <ChartCallout
            bucket={selectedBucket}
            center={selectedCenter}
            barTop={selectedBarTop}
            baseline={baseline}
            chartWidth={width}
          />
        )}
      </svg>
    </div>
  )
}

/**
 * The amount bubble of the pressed bar. Decorative for screen readers: the bar
 * group already carries the full label, so this is `aria-hidden` and never
 * intercepts a tap meant for a neighbour bar.
 */
function ChartCallout({
  bucket,
  center,
  barTop,
  baseline,
  chartWidth,
}: {
  bucket: ChartBucket
  center: number
  barTop: number
  baseline: number
  chartWidth: number
}) {
  const { t } = useI18n()
  const amount = `${formatNumber(bucket.encaisse)} ${t('money.da')}`
  const fayda = `${formatNumber(bucket.fayda)} ${t('insights.legendRest')}`
  const { x, y, width, height, pointerX } = layoutCallout({
    center,
    barTop,
    chartWidth,
    baseline,
    textWidth: Math.max(estimateTextWidth(amount, 10), estimateTextWidth(fayda, 9)),
  })

  return (
    <g aria-hidden="true" pointerEvents="none">
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={8}
        fill="var(--card)"
        stroke="var(--border)"
        strokeWidth="1"
      />
      <path
        d={`M ${pointerX - 4} ${y + height - 1} L ${pointerX} ${y + height + 4} L ${pointerX + 4} ${y + height - 1} Z`}
        fill="var(--card)"
      />
      <text
        x={x + width / 2}
        y={y + 13}
        textAnchor="middle"
        fontSize="10"
        fontWeight="700"
        fill="var(--foreground)"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {amount}
      </text>
      <text
        x={x + width / 2}
        y={y + 25}
        textAnchor="middle"
        fontSize="9"
        fontWeight="600"
        fill={bucket.fayda < 0 ? 'var(--perte)' : 'var(--fayda)'}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {fayda}
      </text>
    </g>
  )
}
