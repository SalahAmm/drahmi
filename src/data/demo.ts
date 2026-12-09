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

  const tx = db.transaction(['sales', 'lines', 'payments', 'movements'], 'readwrite')
  for (const sale of sales) tx.objectStore('sales').put(sale)
  for (const line of lines) tx.objectStore('lines').put(line)
  for (const payment of payments) tx.objectStore('payments').put(payment)
  for (const movement of movements) tx.objectStore('movements').put(movement)
  await tx.done
}
