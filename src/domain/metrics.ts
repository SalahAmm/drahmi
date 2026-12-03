import { eachDay, isInRange } from './dates'
import type {
  Movement,
  MovementCategory,
  Payment,
  Sale,
  SaleLine,
  SaleView,
  Settings,
  Variant,
} from './types'

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const id = key(item)
    const bucket = map.get(id)
    if (bucket) bucket.push(item)
    else map.set(id, [item])
  }
  return map
}

export function lineNet(line: SaleLine): number {
  return line.unitPriceDa * line.qty - line.discountDa
}

export function buildSaleViews(sales: Sale[], lines: SaleLine[], payments: Payment[]): SaleView[] {
  const linesBySale = groupBy(lines, (line) => line.saleId)
  const paymentsBySale = groupBy(payments, (payment) => payment.saleId)

  return sales.map((sale) => {
    const saleLines = linesBySale.get(sale.id) ?? []
    const salePayments = paymentsBySale.get(sale.id) ?? []

    let totalDa = 0
    let costDa = 0
    let pendingCostLines = 0

    for (const line of saleLines) {
      totalDa += lineNet(line)
      if (line.costDa == null) pendingCostLines += 1
      else costDa += line.costDa * line.qty
    }

    const paidDa = salePayments.reduce((sum, payment) => sum + payment.amountDa, 0)
    const costPending = pendingCostLines > 0
    const marginDa = costPending ? 0 : totalDa - costDa

    return {
      sale,
      lines: saleLines,
      payments: salePayments,
      totalDa,
      costDa,
      costPending,
      paidDa,
      resteDa: Math.max(0, totalDa - paidDa),
      marginDa,
      marginPct: totalDa > 0 && !costPending ? (marginDa / totalDa) * 100 : 0,
      canceled: sale.canceledAt != null,
      pendingCostLines,
    }
  })
}

export interface PeriodMetrics {
  from: string
  to: string
  ca: number
  encaisse: number
  sorties: number
  caisseAttendue: number
  rasElMal: number
  faydaNette: number
  charges: number
  nbVentes: number
  panierMoyen: number
  pendingCostCount: number
  pendingCostValue: number
  marginPct: number
  resteEnAttente: number
}

function inPeriod(day: string, from: string, to: string): boolean {
  return isInRange(day, from, to)
}

export function computeMetrics(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  settings: Settings,
  from: string,
  to: string,
): PeriodMetrics {
  const periodSales = views.filter(
    (view) => !view.canceled && inPeriod(view.sale.businessDate, from, to),
  )

  let ca = 0
  let rasElMal = 0
  let faydaBrute = 0
  let pendingCostCount = 0
  let pendingCostValue = 0

  for (const view of periodSales) {
    ca += view.totalDa
    if (view.costPending) {
      pendingCostCount += 1
      pendingCostValue += view.totalDa
    } else {
      rasElMal += view.costDa
      faydaBrute += view.marginDa
    }
  }

  const periodPayments = payments.filter((payment) => inPeriod(payment.businessDate, from, to))
  const encaisse = periodPayments.reduce((sum, payment) => sum + payment.amountDa, 0)

  const periodMovements = movements.filter((movement) => inPeriod(movement.businessDate, from, to))
  const sorties = periodMovements.reduce((sum, movement) => sum + movement.amountDa, 0)

  const chargeCategories = new Set<MovementCategory>(['masrouf', 'livraison', 'atelier', 'autre'])
  const charges = periodMovements
    .filter((movement) => chargeCategories.has(movement.category))
    .reduce((sum, movement) => sum + movement.amountDa, 0)

  const marginReversals = periodMovements.reduce(
    (sum, movement) => sum + (movement.marginDeltaDa ?? 0),
    0,
  )

  const faydaNette = faydaBrute + marginReversals - charges
  const resteEnAttente = periodSales.reduce((sum, view) => sum + view.resteDa, 0)
  const nbVentes = periodSales.length
  const panierMoyen = nbVentes > 0 ? Math.round(ca / nbVentes) : 0

  return {
    from,
    to,
    ca,
    encaisse,
    sorties,
    caisseAttendue: settings.floatDa + encaisse - sorties,
    rasElMal,
    faydaNette,
    charges,
    nbVentes,
    panierMoyen,
    pendingCostCount,
    pendingCostValue,
    marginPct: ca > 0 ? (faydaBrute / ca) * 100 : 0,
    resteEnAttente,
  }
}

export interface DayPoint {
  date: string
  ca: number
  encaisse: number
  fayda: number
  sorties: number
}

export function computeDailySeries(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  from: string,
  to: string,
): DayPoint[] {
  const base = new Map<string, DayPoint>()
  for (const date of eachDay(from, to)) {
    base.set(date, { date, ca: 0, encaisse: 0, fayda: 0, sorties: 0 })
  }

  for (const view of views) {
    if (view.canceled) continue
    const point = base.get(view.sale.businessDate)
    if (!point) continue
    point.ca += view.totalDa
    if (!view.costPending) point.fayda += view.marginDa
  }

  for (const payment of payments) {
    const point = base.get(payment.businessDate)
    if (point) point.encaisse += payment.amountDa
  }

  for (const movement of movements) {
    const point = base.get(movement.businessDate)
    if (!point) continue
    point.sorties += movement.amountDa
    if (movement.marginDeltaDa != null) point.fayda += movement.marginDeltaDa
    if (['masrouf', 'livraison', 'atelier', 'autre'].includes(movement.category)) {
      point.fayda -= movement.amountDa
    }
  }

  return [...base.values()]
}

export interface TopEntry {
  key: string
  labelFr: string
  labelAr: string
  qty: number
  revenueDa: number
  marginDa: number
  sharePct: number
}

export function computeTop(
  views: SaleView[],
  from: string,
  to: string,
  mode: 'product' | 'size',
): TopEntry[] {
  const entries = new Map<string, TopEntry>()
  let totalRevenue = 0

  for (const view of views) {
    if (view.canceled || !inPeriod(view.sale.businessDate, from, to)) continue
    for (const line of view.lines) {
      const key = mode === 'product' ? line.nameFr : line.sizeLabel
      const labelFr = mode === 'product' ? line.nameFr : line.sizeLabel
      const labelAr = mode === 'product' ? line.nameAr : line.sizeLabel
      const revenue = lineNet(line)
      totalRevenue += revenue
      const current = entries.get(key) ?? {
        key,
        labelFr,
        labelAr,
        qty: 0,
        revenueDa: 0,
        marginDa: 0,
        sharePct: 0,
      }
      current.qty += line.qty
      current.revenueDa += revenue
      if (line.costDa != null) current.marginDa += revenue - line.costDa * line.qty
      entries.set(key, current)
    }
  }

  return [...entries.values()]
    .map((entry) => ({
      ...entry,
      sharePct: totalRevenue > 0 ? (entry.revenueDa / totalRevenue) * 100 : 0,
    }))
    .sort((a, b) => b.revenueDa - a.revenueDa)
    .slice(0, 6)
}

export function variationPct(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null
  return ((current - previous) / Math.abs(previous)) * 100
}

export function bestDay(series: DayPoint[]): DayPoint | null {
  let best: DayPoint | null = null
  for (const point of series) {
    if (!best || point.fayda > best.fayda) best = point
  }
  return best && best.fayda > 0 ? best : null
}

export function expectedDrawer(
  payments: Payment[],
  movements: Movement[],
  settings: Settings,
  businessDate: string,
): number {
  const encaisse = payments
    .filter((payment) => payment.businessDate === businessDate)
    .reduce((sum, payment) => sum + payment.amountDa, 0)
  const sorties = movements
    .filter((movement) => movement.businessDate === businessDate)
    .reduce((sum, movement) => sum + movement.amountDa, 0)
  return settings.floatDa + encaisse - sorties
}

export function defaultVariantFor(variants: Variant[], productId: string): Variant | undefined {
  const owned = variants.filter((variant) => variant.productId === productId)
  return owned.find((variant) => variant.isDefault) ?? owned[0]
}

export function priceRange(variants: Variant[], productId: string): { min: number; max: number } {
  const prices = variants
    .filter((variant) => variant.productId === productId)
    .map((variant) => variant.sellPriceDa)
  if (prices.length === 0) return { min: 0, max: 0 }
  return { min: Math.min(...prices), max: Math.max(...prices) }
}
