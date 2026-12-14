import { addDays, todayKey } from '@/domain/dates'
import { normalizeKey, optionSnapshotOf, sizeKey, type OptionFields } from '@/domain/options'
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
  /**
   * Nuance visée, exactement telle que saisie (SPEC R-MAJ-8). Sans elle, la
   * résolution retombe sur la variante sans couleur : jamais sur « la première
   * nuance de la taille », qui donnerait un comptage et un ticket faux.
   */
  shade?: string | null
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

/** Une nuance de démonstration : les cinq champs du contrat V4. */
interface DemoShade {
  optionFamily: string
  optionFamilyAr: string
  optionLabel: string
  optionLabelAr: string
  optionHex: string
}

/**
 * Les cinq nuances du lit « Niva » en démonstration : deux familles (Beige ×3,
 * Bleu ×2) pour que la QA visuelle voie de vrais rails (SPEC §4.6). Le catalogue
 * livré (`catalogue.json`, `seed.ts`, `supabase/seed.sql`) ne gagne **aucune**
 * couleur : ses ids stables sont des slots partagés (D6).
 */
const NIVA_SHADES: readonly DemoShade[] = [
  {
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Beige sable',
    optionLabelAr: 'بيج رملي',
    optionHex: '#D8C3A5',
  },
  {
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Beige clair',
    optionLabelAr: 'بيج فاتح',
    optionHex: '#EFE3CE',
  },
  {
    optionFamily: 'Beige',
    optionFamilyAr: 'بيج',
    optionLabel: 'Beige foncé',
    optionLabelAr: 'بيج غامق',
    optionHex: '#B49B78',
  },
  {
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Bleu nuit',
    optionLabelAr: 'أزرق ليلي',
    optionHex: '#1F3A5F',
  },
  {
    optionFamily: 'Bleu',
    optionFamilyAr: 'أزرق',
    optionLabel: 'Bleu ciel',
    optionLabelAr: 'أزرق سماوي',
    optionHex: '#8FB8DE',
  },
]

/**
 * Un lit « acheté » pour la démonstration : le catalogue livré ne propose que
 * des lits `Sur Commande`, donc `?demo=1` ne montrerait jamais un lit en stock
 * (pièce physique, vente −1). Ce modèle reste dans son état de démo local, sans
 * outbox : il ne part jamais vers le cloud.
 */
const BOUGHT_BED_MODEL = 'HK'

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
  /** Instantané de couleur à poser sur la ligne de vente (`{}` sans couleur). */
  option: OptionFields
}

function isoForDay(dateKey: string, hour = 10): string {
  return new Date(`${dateKey}T${String(hour).padStart(2, '0')}:00:00`).toISOString()
}

/** Rich, realistic shop history for `?demo=1` — never written unless the shop is empty. */
export async function seedDemoData(settings: Settings): Promise<void> {
  const db = await getDb()
  if ((await db.count('sales')) > 0) return

  const products = await db.getAll('products')
  const variants: Variant[] = await db.getAll('variants')

  function resolve(
    productName: string,
    sizeLabel: string,
    shade: string | null = null,
  ): ResolvedVariant {
    const product = products.find((item) => item.nameFr === productName)
    if (!product) throw new Error(`Demo product missing: ${productName}`)
    // La taille est comparée par `sizeKey` (160 x 190 ≡ 160×190) : une faute de
    // frappe d'affichage ne doit pas rendre la démo introuvable.
    const candidates = variants.filter(
      (item) => item.productId === product.id && sizeKey(item.sizeLabel) === sizeKey(sizeLabel),
    )
    const wanted = shade == null ? '' : normalizeKey(shade)
    const variant =
      shade == null
        ? (candidates.find((item) => !item.optionLabel) ?? candidates[0])
        : candidates.find((item) => normalizeKey(item.optionLabel ?? '') === wanted)
    if (!variant)
      throw new Error(`Demo variant missing: ${productName} ${sizeLabel} ${shade ?? ''}`)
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
      option: optionSnapshotOf(variant),
    }
  }

  // ---------------------------------------------------------------------------
  // Couleurs de démonstration : une nuance EST une variante (ADR 0012). La
  // première nuance **adopte** la variante existante — son id, donc son
  // éventuel historique de stock, est conservé — et les suivantes sont créées
  // par taille en copiant prix / coût / nature (F7). `sortOrder` est aplati
  // dans l'ordre d'affichage : tailles, puis familles, puis nuances (SPEC §1.4).
  // ---------------------------------------------------------------------------
  const now = new Date().toISOString()
  const variantWrites: Variant[] = []
  const replaceProductVariants = (productId: string, rows: Variant[]): void => {
    for (let index = variants.length - 1; index >= 0; index -= 1) {
      if (variants[index]?.productId === productId) variants.splice(index, 1)
    }
    variants.push(...rows)
  }

  const niva = products.find((product) => product.nameFr === 'Niva')
  if (niva) {
    const baseSizes = variants
      .filter((variant) => variant.productId === niva.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
    const rows: Variant[] = []
    baseSizes.forEach((base, sizeIndex) => {
      NIVA_SHADES.forEach((shade, shadeIndex) => {
        const variant: Variant = {
          ...base,
          id: shadeIndex === 0 ? base.id : crypto.randomUUID(),
          isDefault: shadeIndex === 0 ? base.isDefault : false,
          sortOrder: sizeIndex * NIVA_SHADES.length + shadeIndex,
          updatedAt: now,
          ...optionSnapshotOf(shade),
        }
        rows.push(variant)
        variantWrites.push(variant)
      })
    })
    replaceProductVariants(niva.id, rows)
  }

  const boughtBed = products.find((product) => product.nameFr === BOUGHT_BED_MODEL)
  if (boughtBed) {
    const rows = variants
      .filter((variant) => variant.productId === boughtBed.id)
      .map((variant) => {
        const next: Variant = { ...variant, availability: 'stock', updatedAt: now }
        variantWrites.push(next)
        return next
      })
    replaceProductVariants(boughtBed.id, rows)
  }

  const today = todayKey(settings.dayStartHour)
  const sales: Sale[] = []
  const lines: SaleLine[] = []
  const payments: Payment[] = []
  const movements: Movement[] = []

  const addSale = (opts: DemoOpts) => {
    const resolved = resolve(opts.productName, opts.sizeLabel, opts.shade ?? null)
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
      // Le ticket de démonstration garde sa nuance (instantané, comme en vrai).
      ...resolved.option,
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
  // exactly what the sale sheet now sets for any bed cart. The shade is explicit
  // (R-MAJ-8): two shades of `160×190` must never share a ticket or a count.
  addSale({
    productName: 'Niva',
    sizeLabel: '160×190',
    shade: 'Beige sable',
    unitPriceDa: 87_000,
    costDa: 60_000,
    paidDa: 87_000,
    paymentKind: 'total',
    dayOffset: -1,
    clientName: 'Karim',
    clientPhone: '0550 12 34 56',
    orderState: 'ordered',
  })

  // Two more pending orders, on two different shades of the same size/model:
  // the side-by-side buyer list proves the per-shade stock identity.
  addSale({
    productName: 'Niva',
    sizeLabel: '160×190',
    shade: 'Bleu nuit',
    unitPriceDa: 87_000,
    costDa: 60_000,
    paidDa: 30_000,
    paymentKind: 'avance',
    dayOffset: -2,
    clientName: 'Sofiane',
    clientPhone: '0770 11 22 33',
    orderState: 'ordered',
  })

  addSale({
    productName: 'Niva',
    sizeLabel: '180×200',
    shade: 'Beige sable',
    unitPriceDa: 97_000,
    costDa: 68_000,
    paidDa: 97_000,
    paymentKind: 'total',
    dayOffset: -1,
    clientName: 'Rachid',
    clientPhone: '0555 66 77 88',
    orderState: 'ordered',
  })

  // A bought bed (En stock): physical pieces, sold from the shelf like a
  // mattress. It demonstrates the `availability: 'stock'` side of a bed.
  addSale({
    productName: BOUGHT_BED_MODEL,
    sizeLabel: '160×190',
    unitPriceDa: 102_000,
    costDa: 78_000,
    paidDa: 102_000,
    paymentKind: 'total',
    dayOffset: -3,
    clientName: 'Nadir',
    clientPhone: '0661 99 88 77',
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
    /**
     * Quantities per **variant id** (R-MAJ-8), `[stock1, stock2]` : two shades
     * of the same size must never share a quantity (the old `nom|taille` key
     * gave every shade of a size the same count).
     */
    const demoCounts = new Map<string, readonly [number, number]>()
    const planCount = (
      productName: string,
      sizeLabel: string,
      shade: string | null,
      counts: readonly [number, number],
    ): void => {
      demoCounts.set(resolve(productName, sizeLabel, shade).id, counts)
    }

    // Comptages par nuance du lit coloré (deux familles, cinq nuances).
    planCount('Niva', '160×190', 'Beige sable', [2, 1])
    planCount('Niva', '160×190', 'Beige clair', [1, 1])
    planCount('Niva', '160×190', 'Beige foncé', [0, 1])
    planCount('Niva', '160×190', 'Bleu nuit', [2, 1])
    planCount('Niva', '160×190', 'Bleu ciel', [1, 1])
    planCount('Niva', '180×200', 'Beige sable', [1, 1])
    planCount('Niva', '180×200', 'Beige clair', [0, 2])
    planCount('Niva', '180×200', 'Beige foncé', [1, 0])
    planCount('Niva', '180×200', 'Bleu nuit', [1, 1])
    planCount('Niva', '180×200', 'Bleu ciel', [2, 1])

    // Le lit acheté `En stock` : pièces physiques, un stock à zéro pour « Rupture ».
    planCount(BOUGHT_BED_MODEL, '90×190', null, [2, 1])
    planCount(BOUGHT_BED_MODEL, '120×190', null, [1, 1])
    planCount(BOUGHT_BED_MODEL, '160×190', null, [3, 1])
    planCount(BOUGHT_BED_MODEL, '180×200', null, [0, 1])

    planCount('Vitality', '160×190', null, [6, 3])
    planCount('El Assala', '180×200', null, [3, 2])
    planCount('Soft Wave', '140×190', null, [4, 2])
    planCount('Magic Life', '160×190', null, [2, 1])
    planCount('Ortho Best', '160×190', null, [3, 2])
    planCount('Lombostat', '120×190', null, [4, 2])
    planCount('Dynamic', '90×190', null, [0, 1])
    planCount('Vitality', '120×190', null, [5, 3])
    planCount('Otho Spine', '160×190', null, [2, 1])
    planCount('El Fakhama', '180×200', null, [2, 1])

    const countedBusinessDate = addDays(today, -7)
    const countedAt = isoForDay(countedBusinessDate, 9)
    // Every planned shade is counted, plus any variant only a sale line uses.
    const countedVariants = new Set<string>(demoCounts.keys())
    for (const line of lines) {
      if (line.variantId) countedVariants.add(line.variantId)
    }
    for (const variantId of countedVariants) {
      const [stock1Qty, stock2Qty] = demoCounts.get(variantId) ?? [1, 1]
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
      shade: string | null,
      stockId: StockId,
      qty: number,
      dayOffset: number,
    ): void => {
      const resolved = resolve(productName, sizeLabel, shade)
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
    addReception('Vitality', '160×190', null, 'stock1', 4, -3)
    addReception('Soft Wave', '140×190', null, 'stock2', 3, -2)
    // The bought bed's history: a shade-free reception on the physical pieces.
    addReception(BOUGHT_BED_MODEL, '160×190', null, 'stock1', 2, -2)

    // Bed sales are **pending orders**, not shelf pieces. The invented starting
    // count already included the beds sold, so each named bed order gets its
    // `commande` row and the stock-1 baseline is reduced by the same quantity:
    // the displayed total stays the demo count and the buyer list reconciles
    // instead of showing a nameless remainder. The match is by **variant id**
    // (via the shade), so two shades of `160×190` stay two separate orders.
    const saleById = new Map(sales.map((sale) => [sale.id, sale]))
    for (const line of lines) {
      if (!line.variantId) continue
      const resolved = resolve(line.nameFr, line.sizeLabel, line.optionLabel ?? null)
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
    ['sales', 'lines', 'payments', 'movements', 'stockMovements', 'variants'],
    'readwrite',
  )
  for (const sale of sales) tx.objectStore('sales').put(sale)
  for (const line of lines) tx.objectStore('lines').put(line)
  for (const payment of payments) tx.objectStore('payments').put(payment)
  for (const movement of movements) tx.objectStore('movements').put(movement)
  for (const movement of stockMovements) tx.objectStore('stockMovements').put(movement)
  for (const variant of variantWrites) tx.objectStore('variants').put(variant)
  await tx.done
}
