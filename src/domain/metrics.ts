import { categoryOfEmblem } from './categories'
import { optionFields, type OptionFields } from './options'
import { eachDay, isInRange, rangeFor, todayKey } from './dates'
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
      // A kind only means something while the sale is actually canceled: an old
      // device or the cloud can leave a live sale carrying a stale marker.
      cancelKind: sale.canceledAt != null ? (sale.cancelKind ?? null) : null,
      pendingCostLines,
    }
  })
}

/**
 * Sales canceled as a data-entry mistake. Their payments are not cash: the
 * operator never received the money, so they must stay out of the drawer.
 * Legacy rows (no `cancelKind`) are refunds and keep the historical behaviour.
 */
export function mistakeVoidedSaleIds(views: SaleView[]): Set<string> {
  return new Set(
    views
      .filter((view) => view.canceled && view.cancelKind === 'mistake')
      .map((view) => view.sale.id),
  )
}

/** Why a sale cannot be deleted from Bilans; null when it can. */
export type VoidBlock = 'canceled' | 'loss' | 'line'

/**
 * A sale may be deleted when it is a plain, live sale: not already canceled,
 * not a loss, and no line sold under its cost. A loss keeps the Journal
 * return/refund flow so profit is never quietly hidden.
 */
export function voidSaleBlock(view: SaleView): VoidBlock | null {
  if (view.canceled) return 'canceled'
  if (view.marginDa < 0) return 'loss'
  const underCost = view.lines.some(
    (line) => line.costDa != null && lineNet(line) - line.costDa * line.qty < 0,
  )
  return underCost ? 'line' : null
}

export function canVoidSale(view: SaleView): boolean {
  return voidSaleBlock(view) === null
}

export interface PeriodMetrics {
  from: string
  to: string
  ca: number
  encaisse: number
  sorties: number
  caisseAttendue: number
  rasElMal: number
  faydaBrute: number
  marginReversals: number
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
      pendingCostValue += view.lines
        .filter((line) => line.costDa == null)
        .reduce((sum, line) => sum + lineNet(line), 0)
    } else {
      rasElMal += view.costDa
      faydaBrute += view.marginDa
    }
  }

  // A mistake-voided sale never received cash: its payment stays out of the
  // drawer. A *refunded* sale keeps both its payment and its refund movement,
  // which cancel each other exactly like `expectedDrawer` already does.
  const notCash = mistakeVoidedSaleIds(views)
  const periodPayments = payments.filter(
    (payment) => inPeriod(payment.businessDate, from, to) && !notCash.has(payment.saleId),
  )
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
    faydaBrute,
    marginReversals,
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
  const notCash = mistakeVoidedSaleIds(views)

  for (const view of views) {
    if (view.canceled) continue
    const point = base.get(view.sale.businessDate)
    if (!point) continue
    point.ca += view.totalDa
    if (!view.costPending) point.fayda += view.marginDa
  }

  for (const payment of payments) {
    if (notCash.has(payment.saleId)) continue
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
  emblem: SaleLine['emblem']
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
        emblem: line.emblem,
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

const CHARGE_CATEGORIES = new Set<MovementCategory>(['masrouf', 'livraison', 'atelier', 'autre'])

export interface ChartBucket {
  key: string
  kind: 'hour' | 'day' | 'week' | 'month'
  startKey: string
  endKey: string
  ca: number
  encaisse: number
  fayda: number
  count: number
}

function hourBucketIndex(iso: string): number {
  const hour = new Date(iso).getHours()
  if (hour < 11) return 0
  if (hour < 15) return 1
  if (hour < 18) return 2
  return 3
}

/**
 * A chart granularity a non-technical owner can read: 4 moments for today,
 * one bar per day for a week/month, one bar per month for "Tout".
 */
export function computeChartBuckets(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  period: 'today' | '7d' | 'month' | 'all',
  settings: Settings,
): ChartBucket[] {
  const today = todayKey(settings.dayStartHour)
  const range = rangeFor(period, settings.dayStartHour)
  const buckets = new Map<string, ChartBucket>()
  const notCash = mistakeVoidedSaleIds(views)

  const add = (bucket: ChartBucket) => buckets.set(bucket.key, bucket)

  if (period === 'today') {
    for (let index = 0; index < 4; index += 1) {
      add({
        key: String(index),
        kind: 'hour',
        startKey: today,
        endKey: today,
        ca: 0,
        encaisse: 0,
        fayda: 0,
        count: 0,
      })
    }
  } else if (period === 'all') {
    const months = new Set<string>()
    for (const view of views) {
      if (!view.canceled) months.add(view.sale.businessDate.slice(0, 7))
    }
    // A deleted sale must not leave an empty month bar behind.
    for (const payment of payments) {
      if (!notCash.has(payment.saleId)) months.add(payment.businessDate.slice(0, 7))
    }
    const ordered = [...months].sort()
    const kept = ordered.slice(-12)
    for (const month of kept) {
      const start = `${month}-01`
      const endDate = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)
      const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`
      add({
        key: month,
        kind: 'month',
        startKey: start,
        endKey: end,
        ca: 0,
        encaisse: 0,
        fayda: 0,
        count: 0,
      })
    }
    if (kept.length === 0) {
      add({
        key: today.slice(0, 7),
        kind: 'month',
        startKey: `${today.slice(0, 7)}-01`,
        endKey: today,
        ca: 0,
        encaisse: 0,
        fayda: 0,
        count: 0,
      })
    }
  } else if (period === 'month') {
    // One wide bar per week keeps the month readable and tappable.
    for (const day of eachDay(range.from, range.to, 32)) {
      const week = Math.floor((Number(day.slice(8, 10)) - 1) / 7) + 1
      const key = `w${week}`
      const existing = buckets.get(key)
      if (existing) existing.endKey = day
      else {
        add({
          key,
          kind: 'week',
          startKey: day,
          endKey: day,
          ca: 0,
          encaisse: 0,
          fayda: 0,
          count: 0,
        })
      }
    }
  } else {
    for (const day of eachDay(range.from, range.to, 32)) {
      add({
        key: day,
        kind: 'day',
        startKey: day,
        endKey: day,
        ca: 0,
        encaisse: 0,
        fayda: 0,
        count: 0,
      })
    }
  }

  const bucketForDate = (dateKey: string, iso: string): ChartBucket | undefined => {
    if (period === 'today') return buckets.get(String(hourBucketIndex(iso)))
    if (period === 'all') return buckets.get(dateKey.slice(0, 7))
    if (period === 'month') {
      return buckets.get(`w${Math.floor((Number(dateKey.slice(8, 10)) - 1) / 7) + 1}`)
    }
    return buckets.get(dateKey)
  }

  for (const view of views) {
    if (view.canceled) continue
    if (!isInRange(view.sale.businessDate, range.from, range.to)) continue
    if (period === 'today' && view.sale.businessDate !== today) continue
    const bucket = bucketForDate(view.sale.businessDate, view.sale.createdAt)
    if (!bucket) continue
    bucket.ca += view.totalDa
    bucket.count += 1
    if (!view.costPending) bucket.fayda += view.marginDa
  }

  for (const payment of payments) {
    if (notCash.has(payment.saleId)) continue
    if (!isInRange(payment.businessDate, range.from, range.to)) continue
    if (period === 'today' && payment.businessDate !== today) continue
    const bucket = bucketForDate(payment.businessDate, payment.paidAt)
    if (bucket) bucket.encaisse += payment.amountDa
  }

  for (const movement of movements) {
    if (!isInRange(movement.businessDate, range.from, range.to)) continue
    const bucket = bucketForDate(movement.businessDate, movement.createdAt)
    if (!bucket) continue
    if (CHARGE_CATEGORIES.has(movement.category)) bucket.fayda -= movement.amountDa
  }

  return [...buckets.values()]
}

export interface SoldItemEntry extends OptionFields {
  lineId: string
  saleId: string
  saleCreatedAt: string
  businessDate: string
  nameFr: string
  nameAr: string
  emblem: SaleLine['emblem']
  /** Category snapshot of the line, or the product's current category. */
  categoryId: string
  sizeLabel: string
  qty: number
  priceDa: number
  marginDa: number | null
  clientName: string | null
  resteDa: number
}

/**
 * Every sold line, newest first — the receipt archive, cancellations excluded.
 *
 * The category is the one snapshotted on the line at sale time. Only legacy
 * lines (before `categoryId`) fall back to the product's current category, and
 * only when the product is gone does the emblem decide. This is what keeps a
 * product sold in "Autres" out of "Matelas" in the Bilans archive.
 */
export function computeSoldItems(
  views: SaleView[],
  from: string,
  to: string,
  categoryByProductId: ReadonlyMap<string, string> = new Map(),
): SoldItemEntry[] {
  const items: SoldItemEntry[] = []
  for (const view of views) {
    if (view.canceled || !isInRange(view.sale.businessDate, from, to)) continue
    for (const line of view.lines) {
      items.push({
        lineId: line.id,
        saleId: view.sale.id,
        saleCreatedAt: view.sale.createdAt,
        businessDate: view.sale.businessDate,
        nameFr: line.nameFr,
        nameAr: line.nameAr,
        emblem: line.emblem,
        categoryId:
          line.categoryId ??
          (line.productId ? categoryByProductId.get(line.productId) : undefined) ??
          categoryOfEmblem(line.emblem),
        sizeLabel: line.sizeLabel,
        ...optionFields(line),
        qty: line.qty,
        priceDa: lineNet(line),
        marginDa: line.costDa == null ? null : lineNet(line) - line.costDa * line.qty,
        clientName: view.sale.clientName,
        resteDa: view.resteDa,
      })
    }
  }
  return items.sort(
    (a, b) => b.saleCreatedAt.localeCompare(a.saleCreatedAt) || a.nameFr.localeCompare(b.nameFr),
  )
}

/**
 * What should physically sit in the drawer at the end of a business date:
 * the float, plus every payment received, minus every cash movement.
 * Payments of a sale deleted as a data-entry mistake are not cash and are
 * excluded; a refunded sale keeps both its payment and its refund movement, so
 * the two cancel each other out exactly as before.
 */
export function expectedDrawer(
  views: SaleView[],
  payments: Payment[],
  movements: Movement[],
  settings: Settings,
  businessDate: string,
): number {
  const notCash = mistakeVoidedSaleIds(views)
  const encaisse = payments
    .filter((payment) => payment.businessDate === businessDate && !notCash.has(payment.saleId))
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
