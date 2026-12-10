import { addDays, todayKey } from '@/domain/dates'
import type {
  Emblem,
  Movement,
  MovementCategory,
  Payment,
  PaymentKind,
  Sale,
  SaleLine,
  Settings,
  StockId,
  StockMovement,
  Variant,
} from '@/domain/types'

import { getDb } from './db'

interface DemoOpts {
  productName: string
  sizeLabel: string
  unitPriceDa: number
  discountDa?: number
  costDa: number | null
  paidDa: number
  paymentKind: PaymentKind
  dayOffset: number
  clientName?: string
  clientPhone?: string
  orderState?: Sale['orderState']
}

interface ResolvedVariant {
  productId: string
  id: string
  nameFr: string
  nameAr: string
  family: string
  emblem: Emblem
  sizeLabel: string
  costPriceDa: number | null
  availability: Variant['availability']
}

function isoForDay(dateKey: string, hour = 10): string {
  return new Date(`${dateKey}T${String(hour).padStart(2, '0')}:00:00`).toISOString()
}

/** Rich, realistic shop history for `?demo=1` — never written unless the shop is empty. */
export async function seedDemoData(settings: Settings): Promise<void> {
  const db = await getDb()
  if ((await db.count('sales')) > 0) return

  const products = await db.getAll('products')
  const variants = await db.getAll('variants')

  function resolve(productName: string, sizeLabel: string): ResolvedVariant {
    const product = products.find((item) => item.nameFr === productName)
    const variant = variants.find(
      (item: Variant) => item.productId === product?.id && item.sizeLabel === sizeLabel,
    )
    if (!product || !variant) throw new Error(`Demo product missing: ${productName} ${sizeLabel}`)
    return {
      productId: product.id,
      id: variant.id,
      nameFr: product.nameFr,
      nameAr: product.nameAr,
      family: product.family,
      emblem: product.emblem,
      sizeLabel: variant.sizeLabel,
      costPriceDa: variant.costPriceDa,
      availability: variant.availability,
    }
  }

  const today = todayKey(settings.dayStartHour)
  const sales: Sale[] = []
  const lines: SaleLine[] = []
  const payments: Payment[] = []
  const movements: Movement[] = []

  const addSale = (opts: DemoOpts) => {
    const resolved = resolve(opts.productName, opts.sizeLabel)
    const businessDate = addDays(today, opts.dayOffset)
    const createdAt = isoForDay(businessDate, 10)
    const saleId = crypto.randomUUID()

    sales.push({
      id: saleId,
      createdAt,
      businessDate,
      clientName: opts.clientName ?? null,
      clientPhone: opts.clientPhone ?? null,
      note: null,
      orderState: opts.orderState ?? null,
      deliveryDate: opts.orderState === 'delivered' ? businessDate : null,
      canceledAt: null,
      cancelReason: null,
      updatedAt: createdAt,
    })

    lines.push({
      id: crypto.randomUUID(),
      saleId,
      productId: resolved.productId,
      variantId: resolved.id,
      nameFr: resolved.nameFr,
      nameAr: resolved.nameAr,
      emblem: resolved.emblem,
      sizeLabel: resolved.sizeLabel,
      unitPriceDa: opts.unitPriceDa,
      discountDa: opts.discountDa ?? 0,
      costDa: opts.costDa,
      qty: 1,
      categoryId: resolved.family,
    })

    if (opts.paidDa > 0) {
      payments.push({
        id: crypto.randomUUID(),
        saleId,
        amountDa: opts.paidDa,
        paidAt: isoForDay(businessDate, 11),
        businessDate,
        kind: opts.paymentKind,
        note: null,
      })
    }

    return saleId
  }

  // Fictional demo history using the real catalogue. Some lines intentionally
  // have no cost, so the "Fayda en attente" state is also visible in demo mode.
  addSale({
    productName: 'Vitality',
    sizeLabel: '160×190',
    unitPriceDa: 42_000,
    costDa: 30_000,
    paidDa: 42_000,
    paymentKind: 'total',
    dayOffset: -6,
  })

  const pendingId = addSale({
    productName: 'El Assala',
    sizeLabel: '180×200',
    unitPriceDa: 158_000,
    costDa: null,
    paidDa: 40_000,
    paymentKind: 'avance',
    dayOffset: -5,
    clientName: 'Karim',
    clientPhone: '0550 12 34 56',
    orderState: 'ordered',
  })

  // A made-to-order bed sale: the Stock sheet shows it as a pending order with
  // its buyer (Karim) instead of a nameless count. `orderState` is `ordered`,
  // exactly what the sale sheet now sets for any bed cart.
  addSale({
    productName: 'Niva',
    sizeLabel: '160×190',
    unitPriceDa: 87_000,
    costDa: 60_000,
    paidDa: 87_000,
    paymentKind: 'total',
    dayOffset: -1,
    clientName: 'Karim',
    clientPhone: '0550 12 34 56',
    orderState: 'ordered',
  })

  addSale({
    productName: 'Soft Wave',
    sizeLabel: '140×190',
    unitPriceDa: 45_000,
    costDa: 33_000,
    paidDa: 45_000,
    paymentKind: 'total',
    dayOffset: -4,
  })

  addSale({
    productName: 'Magic Life',
    sizeLabel: '160×190',
    unitPriceDa: 78_000,
    costDa: 56_000,
    paidDa: 30_000,
    paymentKind: 'avance',
    dayOffset: -3,
    clientName: 'Samir',
    clientPhone: '0661 44 55 66',
    orderState: 'ordered',
  })

  addSale({
    productName: 'Ortho Best',
    sizeLabel: '160×190',
    unitPriceDa: 82_000,
    costDa: 60_000,
    paidDa: 82_000,
    paymentKind: 'total',
    dayOffset: -2,
  })

  addSale({
    productName: 'Lombostat',
    sizeLabel: '120×190',
    unitPriceDa: 48_000,
    costDa: 35_000,
    paidDa: 48_000,
    paymentKind: 'total',
    dayOffset: -2,
  })

  addSale({
    productName: 'Dynamic',
    sizeLabel: '90×190',
    unitPriceDa: 44_000,
    costDa: 32_000,
    paidDa: 44_000,
    paymentKind: 'total',
    dayOffset: -1,
  })

  addSale({
    productName: 'Vitality',
    sizeLabel: '120×190',
    unitPriceDa: 25_500,
    costDa: 18_000,
    paidDa: 25_500,
    paymentKind: 'total',
    dayOffset: -1,
  })

  addSale({
    productName: 'Otho Spine',
    sizeLabel: '160×190',
    unitPriceDa: 88_000,
    costDa: null,
    paidDa: 20_000,
    paymentKind: 'avance',
    dayOffset: 0,
    clientName: 'Yacine',
    clientPhone: '0770 88 99 00',
    orderState: 'ordered',
  })

  addSale({
    productName: 'El Fakhama',
    sizeLabel: '180×200',
    unitPriceDa: 128_000,
    discountDa: 3_000,
    costDa: 95_000,
    paidDa: 125_000,
    paymentKind: 'total',
    dayOffset: 0,
  })

  payments.push({
    id: crypto.randomUUID(),
    saleId: pendingId,
    amountDa: 60_000,
    paidAt: isoForDay(today, 12),
    businessDate: today,
    kind: 'reste',
    note: null,
  })

  // Demo stock ledger. Written straight to IndexedDB like the demo sales (no
  // outbox): the demo is local-only history, it must never reach the cloud.
  //
  // Only the articles the demo sales actually use are counted — a full
  // 114-variant inventory would hide the « Non compté » state everywhere.
  // Every listed article is counted in both reserves, and one cell is
  // deliberately zero so the « Rupture » state is visible too.
  const stockMovements: StockMovement[] = []
  if ((await db.count('stockMovements')) === 0) {
    /** Counted quantities per demo article, `[stock1, stock2]`. */
    const demoCounts: Record<string, readonly [number, number]> = {
      'Vitality|160×190': [6, 3],
      'El Assala|180×200': [3, 2],
      'Soft Wave|140×190': [4, 2],
      'Magic Life|160×190': [2, 1],
      'Ortho Best|160×190': [3, 2],
      'Lombostat|120×190': [4, 2],
      'Dynamic|90×190': [0, 1],
      'Vitality|120×190': [5, 3],
      'Otho Spine|160×190': [2, 1],
      'El Fakhama|180×200': [2, 1],
      // A bed: one named pending order (Karim, sold above) plus one nameless
      // starting count, so the sheet shows both and the total reconciles.
      'Niva|160×190': [2, 1],
    }

    const countedBusinessDate = addDays(today, -7)
    const countedAt = isoForDay(countedBusinessDate, 9)
    const seen = new Set<string>()
    for (const line of lines) {
      if (!line.variantId || seen.has(line.variantId)) continue
      const variantId = line.variantId
      seen.add(variantId)
      const [stock1Qty, stock2Qty] = demoCounts[`${line.nameFr}|${line.sizeLabel}`] ?? [1, 1]
      const addCount = (stockId: StockId, deltaQty: number): void => {
        stockMovements.push({
          id: crypto.randomUUID(),
          stockId,
          variantId,
          deltaQty,
          kind: 'inventaire',
          active: true,
          saleId: null,
          saleLineId: null,
          toStockId: null,
          note: 'Inventaire de départ',
          createdAt: countedAt,
          businessDate: countedBusinessDate,
        })
      }
      addCount('stock1', stock1Qty)
      addCount('stock2', stock2Qty)
    }

    // Two deliveries give the item sheet a real history above the count.
    const addReception = (
      productName: string,
      sizeLabel: string,
      stockId: StockId,
      qty: number,
      dayOffset: number,
    ): void => {
      const resolved = resolve(productName, sizeLabel)
      const businessDate = addDays(today, dayOffset)
      stockMovements.push({
        id: crypto.randomUUID(),
        stockId,
        variantId: resolved.id,
        deltaQty: qty,
        kind: 'reception',
        active: true,
        saleId: null,
        saleLineId: null,
        toStockId: null,
        note: 'Réception fournisseur',
        createdAt: isoForDay(businessDate, 9),
        businessDate,
      })
    }
    addReception('Vitality', '160×190', 'stock1', 4, -3)
    addReception('Soft Wave', '140×190', 'stock2', 3, -2)

    // Bed sales are **pending orders**, not shelf pieces. The invented starting
    // count already included the beds sold, so each named bed order gets its
    // `commande` row and the stock-1 baseline is reduced by the same quantity:
    // the displayed total stays the demo count and the buyer list reconciles
    // instead of showing a nameless remainder.
    const saleById = new Map(sales.map((sale) => [sale.id, sale]))
    for (const line of lines) {
      if (!line.variantId) continue
      const resolved = resolve(line.nameFr, line.sizeLabel)
      if (resolved.availability !== 'commande') continue
      const sale = saleById.get(line.saleId)
      if (!sale || sale.canceledAt != null || sale.orderState === 'delivered') continue
      stockMovements.push({
        id: line.id,
        stockId: 'stock1',
        variantId: line.variantId,
        deltaQty: line.qty,
        kind: 'commande',
        active: true,
        saleId: line.saleId,
        saleLineId: line.id,
        toStockId: null,
        note: null,
        createdAt: sale.createdAt,
        businessDate: sale.businessDate,
      })
      const baseline = stockMovements.find(
        (movement) =>
          movement.kind === 'inventaire' &&
          movement.variantId === line.variantId &&
          movement.stockId === 'stock1',
      )
      if (baseline) baseline.deltaQty -= line.qty
    }
  }

  const addMovement = (
    category: MovementCategory,
    amountDa: number,
    dayOffset: number,
    note: string,
  ) => {
    const businessDate = addDays(today, dayOffset)
    movements.push({
      id: crypto.randomUUID(),
      category,
      amountDa,
      createdAt: isoForDay(businessDate, 9),
      businessDate,
      note,
      saleId: null,
      marginDeltaDa: null,
    })
  }

  addMovement('masrouf', 1_200, -4, 'Thé et petites fournitures')
  addMovement('livraison', 2_000, -1, 'Porteur')
  addMovement('fournisseur', 30_000, -1, 'Versement grossiste')
  addMovement('retrait', 5_000, -1, 'Retrait propriétaire')
  addMovement('masrouf', 800, 0, 'Essence')

  const tx = db.transaction(
    ['sales', 'lines', 'payments', 'movements', 'stockMovements'],
    'readwrite',
  )
  for (const sale of sales) tx.objectStore('sales').put(sale)
  for (const line of lines) tx.objectStore('lines').put(line)
  for (const payment of payments) tx.objectStore('payments').put(payment)
  for (const movement of movements) tx.objectStore('movements').put(movement)
  for (const movement of stockMovements) tx.objectStore('stockMovements').put(movement)
  await tx.done
}
