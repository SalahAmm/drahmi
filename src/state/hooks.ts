import { useMemo } from 'react'

import { buildSaleViews, computeMetrics, computeTop, type PeriodMetrics } from '@/domain/metrics'
import { addDays, previousRange, rangeFor } from '@/domain/dates'
import type { Period } from '@/domain/types'
import { useAppStore } from '@/state/store'

export function useSaleViews() {
  const sales = useAppStore((state) => state.sales)
  const lines = useAppStore((state) => state.lines)
  const payments = useAppStore((state) => state.payments)

  return useMemo(() => buildSaleViews(sales, lines, payments), [sales, lines, payments])
}

export function usePeriodMetrics(period: Period): {
  metrics: PeriodMetrics
  previous: PeriodMetrics
  range: { from: string; to: string }
} {
  const views = useSaleViews()
  const payments = useAppStore((state) => state.payments)
  const movements = useAppStore((state) => state.movements)
  const settings = useAppStore((state) => state.settings)

  return useMemo(() => {
    const range = rangeFor(period, settings.dayStartHour)
    let prevRange: { from: string; to: string }
    if (period === 'month') {
      const monthStart = range.from
      const previousMonthEnd = addDays(monthStart, -1)
      prevRange = { from: `${previousMonthEnd.slice(0, 7)}-01`, to: previousMonthEnd }
    } else {
      prevRange = previousRange(range.from, range.to)
    }
    return {
      range,
      metrics: computeMetrics(views, payments, movements, settings, range.from, range.to),
      previous: computeMetrics(views, payments, movements, settings, prevRange.from, prevRange.to),
    }
  }, [views, payments, movements, settings, period])
}

export function useTopEntries(period: Period, mode: 'product' | 'size') {
  const views = useSaleViews()
  const settings = useAppStore((state) => state.settings)

  return useMemo(() => {
    const range = rangeFor(period, settings.dayStartHour)
    return computeTop(views, range.from, range.to, mode)
  }, [views, settings, period, mode])
}
