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
  emblem: Emblem
  sizeLabel: string
  costPriceDa: number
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

  addSale({
    productName: 'Matelas Ortho Confort',
    sizeLabel: '160×190',
    unitPriceDa: 38_000,
    costDa: 28_000,
    paidDa: 38_000,
    paymentKind: 'total',
    dayOffset: -6,
  })

  const capitonneId = addSale({
    productName: 'Lit Capitonné',
    sizeLabel: '160×190',
    unitPriceDa: 65_000,
    costDa: 48_000,
    paidDa: 20_000,
    paymentKind: 'avance',
    dayOffset: -5,
    clientName: 'Karim',
    clientPhone: '0550 12 34 56',
    orderState: 'delivered',
  })

  addSale({
    productName: 'Matelas Ressorts Ferme',
    sizeLabel: '140×190',
    unitPriceDa: 30_000,
    costDa: 22_000,
    paidDa: 30_000,
    paymentKind: 'total',
    dayOffset: -4,
  })

  addSale({
    productName: 'Oreillers & Couettes',
    sizeLabel: 'Oreiller',
    unitPriceDa: 3_500,
    costDa: 2_200,
    paidDa: 3_500,
    paymentKind: 'total',
    dayOffset: -4,
  })

  addSale({
    productName: 'Lit Coffre',
    sizeLabel: '160×190',
    unitPriceDa: 72_000,
    costDa: 55_000,
    paidDa: 30_000,
    paymentKind: 'avance',
    dayOffset: -3,
    clientName: 'Samir',
    clientPhone: '0661 44 55 66',
    orderState: 'ordered',
  })

  addSale({
    productName: 'Matelas Ortho Confort',
    sizeLabel: '140×190',
    unitPriceDa: 34_000,
    costDa: 25_000,
    paidDa: 34_000,
    paymentKind: 'total',
    dayOffset: -2,
  })

  addSale({
    productName: 'Sommier & Tête de lit',
    sizeLabel: '160×190',
    unitPriceDa: 18_000,
    costDa: 13_500,
    paidDa: 18_000,
    paymentKind: 'total',
    dayOffset: -2,
  })

  addSale({
    productName: 'Matelas Enfant Doux',
    sizeLabel: '90×190',
    unitPriceDa: 19_000,
    costDa: 14_000,
    paidDa: 19_000,
    paymentKind: 'total',
    dayOffset: -1,
  })

  addSale({
    productName: 'Oreillers & Couettes',
    sizeLabel: 'Couette',
    unitPriceDa: 7_500,
    costDa: 4_800,
    paidDa: 7_500,
    paymentKind: 'total',
    dayOffset: -1,
  })

  addSale({
    productName: 'Matelas Ortho Confort',
    sizeLabel: '160×190',
    unitPriceDa: 38_000,
    discountDa: 2_000,
    costDa: 28_000,
    paidDa: 36_000,
    paymentKind: 'total',
    dayOffset: 0,
  })

  addSale({
    productName: 'Lit Capitonné',
    sizeLabel: '140×190',
    unitPriceDa: 60_000,
    costDa: null,
    paidDa: 15_000,
    paymentKind: 'avance',
    dayOffset: 0,
    clientName: 'Yacine',
    clientPhone: '0770 88 99 00',
    orderState: 'ordered',
  })

  payments.push({
    id: crypto.randomUUID(),
    saleId: capitonneId,
    amountDa: 45_000,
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
