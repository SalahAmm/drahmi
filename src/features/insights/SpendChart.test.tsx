import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ChartBucket } from '@/domain/metrics'
import { formatNumber } from '@/domain/money'

import { SpendChart } from './SpendChart'

function bucket(
  key: string,
  values: Partial<Pick<ChartBucket, 'encaisse' | 'fayda' | 'count'>> = {},
): ChartBucket {
  return {
    key,
    kind: 'day',
    startKey: key,
    endKey: key,
    ca: values.encaisse ?? 0,
    encaisse: values.encaisse ?? 0,
    fayda: values.fayda ?? 0,
    count: values.count ?? 0,
  }
}

/** Testing Library normalises the non-breaking grouping space to a plain one. */
function plain(text: string): string {
  return text.replace(/\u00a0/g, ' ')
}

const buckets: ChartBucket[] = [
  bucket('2026-12-01', { encaisse: 42_000, fayda: 12_000, count: 1 }),
  bucket('2026-12-02', { encaisse: 130_000, fayda: 35_000, count: 2 }),
  bucket('2026-12-03'),
]

function renderChart(selectedKey: string | null, onSelect = vi.fn()) {
  const view = render(
    <SpendChart
      buckets={buckets}
      lang="fr"
      selectedKey={selectedKey}
      onSelect={onSelect}
      period="7d"
    />,
  )
  const bars = view.container.querySelectorAll('[data-chart-bucket]')
  return { ...view, bars, onSelect }
}

describe('SpendChart', () => {
  it('selects the pressed bar and shows its amount in a bubble', () => {
    const { bars, onSelect, rerender } = renderChart(null)

    fireEvent.click(bars[1] as Element)
    expect(onSelect).toHaveBeenCalledWith('2026-12-02')

    rerender(
      <SpendChart
        buckets={buckets}
        lang="fr"
        selectedKey="2026-12-02"
        onSelect={onSelect}
        period="7d"
      />,
    )

    expect(screen.getByText(plain(`${formatNumber(130_000)} DA`))).toBeInTheDocument()
    expect(screen.getByText(plain(`${formatNumber(35_000)} Fayda`))).toBeInTheDocument()
  })

  it('selects a bar with the keyboard', () => {
    const { bars, onSelect } = renderChart(null)

    fireEvent.keyDown(bars[0] as Element, { key: 'Enter' })

    expect(onSelect).toHaveBeenCalledWith('2026-12-01')
  })

  it('keeps the bubble inside the drawing area for edge bars', () => {
    for (const key of ['2026-12-01', '2026-12-03']) {
      const { container, unmount } = renderChart(key)
      const callout = [...container.querySelectorAll('rect')].find(
        (rect) => rect.getAttribute('rx') === '8',
      )
      expect(callout).toBeTruthy()
      const x = Number(callout?.getAttribute('x'))
      const width = Number(callout?.getAttribute('width'))
      const y = Number(callout?.getAttribute('y'))
      expect(x).toBeGreaterThanOrEqual(4)
      expect(x + width).toBeLessThanOrEqual(340 - 4)
      expect(y).toBeGreaterThanOrEqual(2)
      unmount()
    }
  })
})
