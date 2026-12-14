import { businessDateOf } from '@/domain/dates'
import { buildSaleViews, canVoidSale } from '@/domain/metrics'
import {
  clearedOptionFields,
  duplicateVariantKey,
  optionFields,
  optionSnapshotOf,
  type OptionFields,
} from '@/domain/options'
import { isCardImpact, isCounted } from '@/domain/stock'
import { latestScopedInventory } from '@/domain/stock-view'
import type {
  Closing,
  Movement,
  MovementCategory,
  NewSaleInput,
  Payment,
  PaymentKind,
  Product,
  Sale,
  SaleLine,
  Settings,
  StockCountScope,
  StockId,
  StockMovement,
  Variant,
} from '@/domain/types'
import { isVendeur } from '@/lib/role'

import { getDb, SETTINGS_KEY } from './db'
import { monotonicIso } from './clock'
import { outboxItem } from './outbox'
import { DEFAULT_SETTINGS } from './seed'
import { seedCatalog } from './seed-runner'

export interface Snapshot {
  settings: Settings
  products: Product[]
  variants: Variant[]
  sales: Sale[]
  lines: SaleLine[]
  payments: Payment[]
  movements: Movement[]
  closings: Closing[]
  /** The device's own stock ledger. The linked-shop mirror is not part of it. */
  stockMovements: StockMovement[]
  outboxPending: number
  /** ISO timestamp of the last outbox row accepted by the cloud, if any. */
  lastSyncedAt: string | null
}

export interface ImportBackupOptions {
  /**
   * Re-queue every imported row for upload. Defaults to true for a user
   * backup restore; pass false for a snapshot that came FROM the cloud, which
   * would otherwise echo every remote row back into the outbox. The rows that
   * keep a local colour field the snapshot does not know are queued anyway, so
   * the shade can reach the cloud after migration 008 (see `importBackup`).
   */
  requeue?: boolean
}

export async function loadSnapshot(): Promise<Snapshot> {
  const db = await getDb()
  const [
    settings,
    products,
    variants,
    sales,
    lines,
    payments,
    movements,
    closings,
    stockMovements,
    outbox,
  ] = await Promise.all([
    db.get('settings', SETTINGS_KEY),
    db.getAll('products'),
    db.getAll('variants'),
    db.getAll('sales'),
    db.getAll('lines'),
    db.getAll('payments'),
    db.getAll('movements'),
    db.getAll('closings'),
    db.getAll('stockMovements'),
    db.getAll('outbox'),
  ])

  return {
    settings: settings ?? DEFAULT_SETTINGS,
    products,
    variants,
    sales,
    lines,
    payments,
    movements,
    closings,
    stockMovements,
    outboxPending: outbox.filter((item) => item.syncedAt == null).length,
    lastSyncedAt: outbox.reduce<string | null>(
      (latest, item) =>
        item.syncedAt && (!latest || item.syncedAt > latest) ? item.syncedAt : latest,
      null,
    ),
  }
}

export async function createSale(input: NewSaleInput, settings: Settings): Promise<string> {
  const db = await getDb()
  const now = new Date()
  const iso = now.toISOString()
  const saleId = crypto.randomUUID()
  const businessDate = businessDateOf(now, settings.dayStartHour)

  const sale: Sale = {
    id: saleId,
    createdAt: iso,
    businessDate,
    clientName: input.clientName,
    clientPhone: input.clientPhone,
    note: input.note,
    orderState: input.orderState,
    deliveryDate: input.deliveryDate,
    canceledAt: null,
    cancelReason: null,
    updatedAt: iso,
  }

  const lines: SaleLine[] = input.lines.map((line) => ({
    id: crypto.randomUUID(),
    saleId,
    productId: line.productId,
    variantId: line.variantId,
    nameFr: line.nameFr,
    nameAr: line.nameAr,
    emblem: line.emblem,
    sizeLabel: line.sizeLabel,
    unitPriceDa: line.unitPriceDa,
    discountDa: line.discountDa,
    costDa: line.costDa,
    qty: line.qty,
    categoryId: line.categoryId,
    // ADR 0014: nature choisie pour cette vente + note libre de la ligne,
    // présents seulement quand le comptoir les a donnés (charge historique
    // inchangée sinon).
    ...(line.saleNature ? { saleNature: line.saleNature } : {}),
    ...(line.lineNote ? { lineNote: line.lineNote } : {}),
    // Instantané de couleur, posé d'un seul geste : `{}` pour un article sans
    // couleur (la charge historique ne bouge pas), les cinq champs sinon. Un
    // champ copié à la main finirait par être oublié (R-BLK-3).
    ...optionSnapshotOf(line),
  }))

  const payments: Payment[] = []
  if (input.paymentDa > 0) {
    payments.push({
      id: crypto.randomUUID(),
      saleId,
      amountDa: input.paymentDa,
      paidAt: iso,
      businessDate,
      kind: input.paymentKind,
      note: null,
    })
  }

  // The seller picked which stock this sale belongs to. A mattress line leaves
  // physical pieces (`vente`, negative); a made-to-order line enters the stock
  // as a pending order (`commande`, positive) and leaves it only when the sale
  // is marked delivered. A line without a source (free sale, legacy caller)
  // consumes nothing. The movement id is the line id: deterministic,
  // idempotent, immune to outbox coalescing and retries.
  const tx = db.transaction(
    ['sales', 'lines', 'payments', 'variants', 'stockMovements', 'outbox'],
    'readwrite',
  )
  const stockMovements: StockMovement[] = []
  for (const [index, line] of lines.entries()) {
    const stockId = input.lines[index]?.stockId ?? null
    if (!stockId || !line.variantId) continue
    const variant = await tx.objectStore('variants').get(line.variantId)
    if (!variant) continue
    // ADR 0014: la nature de CETTE vente, choisie au comptoir ; la variante ne
    // fournit que le défaut quand la ligne n'a rien choisi.
    const madeToOrder = (input.lines[index]?.saleNature ?? variant.availability) === 'commande'
    stockMovements.push({
      id: line.id,
      stockId,
      variantId: line.variantId,
      deltaQty: madeToOrder ? line.qty : -line.qty,
      kind: madeToOrder ? 'commande' : 'vente',
      active: true,
      deactivatedBy: null,
      saleId,
      saleLineId: line.id,
      toStockId: null,
      note: null,
      // Strictly increasing on this device: the ledger orders a count against
      // the sales it supersedes by `createdAt`.
      createdAt: monotonicIso(),
      businessDate,
    })
  }

  tx.objectStore('sales').put(sale)
  tx.objectStore('outbox').put(outboxItem('sale', saleId, 'upsert', sale))
  for (const line of lines) {
    tx.objectStore('lines').put(line)
    tx.objectStore('outbox').put(outboxItem('sale_line', line.id, 'upsert', line))
  }
  for (const payment of payments) {
    tx.objectStore('payments').put(payment)
    tx.objectStore('outbox').put(outboxItem('payment', payment.id, 'upsert', payment))
  }
  for (const movement of stockMovements) {
    tx.objectStore('stockMovements').put(movement)
    tx.objectStore('outbox').put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  }
  await tx.done
  return saleId
}

export async function addPayment(
  saleId: string,
  amountDa: number,
  kind: PaymentKind,
  settings: Settings,
  note: string | null = null,
): Promise<void> {
  const db = await getDb()
  const now = new Date()
  const payment: Payment = {
    id: crypto.randomUUID(),
    saleId,
    amountDa,
    paidAt: now.toISOString(),
    businessDate: businessDateOf(now, settings.dayStartHour),
    kind,
    note,
  }
  const tx = db.transaction(['payments', 'outbox'], 'readwrite')
  tx.objectStore('payments').put(payment)
  tx.objectStore('outbox').put(outboxItem('payment', payment.id, 'upsert', payment))
  await tx.done
}

export async function addMovement(
  input: {
    category: MovementCategory
    amountDa: number
    note: string | null
    saleId?: string | null
    marginDeltaDa?: number | null
  },
  settings: Settings,
): Promise<void> {
  const db = await getDb()
  const now = new Date()
  const movement: Movement = {
    id: crypto.randomUUID(),
    category: input.category,
    amountDa: input.amountDa,
    createdAt: now.toISOString(),
    businessDate: businessDateOf(now, settings.dayStartHour),
    note: input.note,
    saleId: input.saleId ?? null,
    marginDeltaDa: input.marginDeltaDa ?? null,
  }
  const tx = db.transaction(['movements', 'outbox'], 'readwrite')
  tx.objectStore('movements').put(movement)
  tx.objectStore('outbox').put(outboxItem('movement', movement.id, 'upsert', movement))
  await tx.done
}

export async function cancelSale(
  saleId: string,
  refundDa: number,
  note: string,
  settings: Settings,
): Promise<void> {
  const db = await getDb()
  const now = new Date()
  const iso = now.toISOString()
  const businessDate = businessDateOf(now, settings.dayStartHour)
  const tx = db.transaction(
    ['sales', 'lines', 'movements', 'stockMovements', 'outbox'],
    'readwrite',
  )
  const sale = await tx.objectStore('sales').get(saleId)
  if (!sale) throw new Error('Vente introuvable')
  // A deleted-by-mistake sale has its payments out of the drawer: refunding it
  // directly would write a cash outflow that was never counted. The clean path
  // is "restore, then refund". A refunded sale must not be refunded twice.
  if (sale.canceledAt != null) {
    throw new Error(
      sale.cancelKind === 'mistake'
        ? 'Rétablissez la vente avant de la rembourser'
        : 'Vente déjà annulée',
    )
  }

  const canceled: Sale = {
    ...sale,
    canceledAt: iso,
    cancelReason: note,
    // Explicit on purpose: a refund stays a refund even if this sale was once
    // deleted by mistake and then restored (the cloud row must be overwritten).
    cancelKind: 'refund',
    updatedAt: iso,
  }
  tx.objectStore('sales').put(canceled)
  tx.objectStore('outbox').put(outboxItem('sale', saleId, 'upsert', canceled))

  // A live sale puts its goods back on the shelf. A mistake-voided sale has
  // already been restored to stock by `voidMistakenSale`, so only the live
  // transition moves the ledger.
  if (sale.canceledAt == null) {
    const saleLines = await tx.objectStore('lines').index('by-sale').getAll(saleId)
    for (const line of saleLines) {
      const movement = await tx.objectStore('stockMovements').get(line.id)
      // Already inactive because of a size exchange: the article is back on the
      // shelf, nothing to release and no reason to overwrite that reason.
      if (!movement || !movement.active) continue
      const closed: StockMovement = { ...movement, active: false, deactivatedBy: 'cancel' }
      tx.objectStore('stockMovements').put(closed)
      tx.objectStore('outbox').put(outboxItem('stock_movement', closed.id, 'upsert', closed))
    }
  }

  if (refundDa > 0) {
    const movement: Movement = {
      id: crypto.randomUUID(),
      category: 'remboursement',
      amountDa: refundDa,
      createdAt: iso,
      businessDate,
      note,
      saleId,
      // The canceled sale is excluded from Fayda, so the cash refund must not
      // reverse the margin a second time.
      marginDeltaDa: null,
    }
    tx.objectStore('movements').put(movement)
    tx.objectStore('outbox').put(outboxItem('movement', movement.id, 'upsert', movement))
  }

  await tx.done
}

/**
 * Removes a sale the operator entered by mistake from every total.
 *
 * Traceable and cash-free by design: the row, its lines and its payments are
 * kept (rule "aucune suppression dure"), the sale is marked canceled with
 * `cancelKind: 'mistake'`, and no cash movement is written. The sale's
 * payments stop counting as drawer cash (see `expectedDrawer`), which is what
 * "delete" means for a data-entry mistake.
 */
export async function voidMistakenSale(saleId: string): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['sales', 'lines', 'payments', 'stockMovements', 'outbox'], 'readwrite')
  const sale = await tx.objectStore('sales').get(saleId)
  if (!sale) throw new Error('Vente introuvable')
  if (sale.canceledAt != null) throw new Error('Vente déjà annulée')

  const saleLines = await tx.objectStore('lines').index('by-sale').getAll(saleId)
  const salePayments = await tx.objectStore('payments').index('by-sale').getAll(saleId)
  const view = buildSaleViews([sale], saleLines, salePayments)[0]
  if (!view || !canVoidSale(view)) {
    throw new Error('Vente à perte : suppression impossible')
  }

  const iso = new Date().toISOString()
  const voided: Sale = {
    ...sale,
    canceledAt: iso,
    cancelReason: 'Erreur de saisie',
    cancelKind: 'mistake',
    updatedAt: iso,
  }
  tx.objectStore('sales').put(voided)
  tx.objectStore('outbox').put(outboxItem('sale', saleId, 'upsert', voided))

  // The goods come back to the reserve they left: the sale stops counting, so
  // its stock impact stops counting too. `cancel` (not `exchange`) keeps the
  // path open for a restore.
  for (const line of saleLines) {
    const movement = await tx.objectStore('stockMovements').get(line.id)
    if (!movement || !movement.active) continue
    const closed: StockMovement = { ...movement, active: false, deactivatedBy: 'cancel' }
    tx.objectStore('stockMovements').put(closed)
    tx.objectStore('outbox').put(outboxItem('stock_movement', closed.id, 'upsert', closed))
  }

  await tx.done
}

/** Puts a sale deleted by mistake back into the totals, the drawer and the stock. */
export async function restoreVoidedSale(saleId: string): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['sales', 'lines', 'stockMovements', 'outbox'], 'readwrite')
  const sale = await tx.objectStore('sales').get(saleId)
  if (!sale) throw new Error('Vente introuvable')
  if (sale.cancelKind !== 'mistake') {
    throw new Error('Seule une suppression par erreur peut être rétablie')
  }

  const restored: Sale = {
    ...sale,
    canceledAt: null,
    cancelReason: null,
    cancelKind: null,
    updatedAt: new Date().toISOString(),
  }
  tx.objectStore('sales').put(restored)
  tx.objectStore('outbox').put(outboxItem('sale', saleId, 'upsert', restored))

  // Legacy sales (recorded before the stock feature) have no movement: nothing
  // is invented for them. A movement released for good (delivered pending bed,
  // or legacy exchange) must never come back: restoring the old sale cannot
  // undo a delivery.
  const saleLines = await tx.objectStore('lines').index('by-sale').getAll(saleId)
  for (const line of saleLines) {
    const movement = await tx.objectStore('stockMovements').get(line.id)
    if (!movement) continue
    if (movement.deactivatedBy === 'delivered' || movement.deactivatedBy === 'exchange') continue
    const active: StockMovement = { ...movement, active: true, deactivatedBy: null }
    tx.objectStore('stockMovements').put(active)
    tx.objectStore('outbox').put(outboxItem('stock_movement', active.id, 'upsert', active))
  }

  await tx.done
}

/**
 * Marks a sale delivered and releases its pending bed orders from the stock.
 *
 * A delivered order left the shop for good: the `commande` impact stops
 * counting (`deactivatedBy: 'delivered'`) so a later restore of the same sale
 * cannot bring it back. Mattress impacts are already out of the stock at sale
 * time and are left untouched. Idempotent: marking an already delivered sale
 * again writes nothing.
 */
export async function deliverSale(
  saleId: string,
  options: { dayStartHour?: number } = {},
): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['sales', 'lines', 'stockMovements', 'outbox'], 'readwrite')
  const sale = await tx.objectStore('sales').get(saleId)
  if (!sale) throw new Error('Vente introuvable')
  if (sale.orderState === 'delivered') return

  const now = new Date()
  const iso = now.toISOString()
  const delivered: Sale = {
    ...sale,
    orderState: 'delivered',
    // The delivery date is a business day, on the shop's own day boundary.
    deliveryDate: businessDateOf(now, options.dayStartHour ?? 0),
    updatedAt: iso,
  }
  tx.objectStore('sales').put(delivered)
  tx.objectStore('outbox').put(outboxItem('sale', saleId, 'upsert', delivered))

  const saleLines = await tx.objectStore('lines').index('by-sale').getAll(saleId)
  for (const line of saleLines) {
    const movement = await tx.objectStore('stockMovements').get(line.id)
    if (!movement || !movement.active || movement.kind !== 'commande') continue
    const released: StockMovement = {
      ...movement,
      active: false,
      deactivatedBy: 'delivered',
    }
    tx.objectStore('stockMovements').put(released)
    tx.objectStore('outbox').put(outboxItem('stock_movement', released.id, 'upsert', released))
  }

  await tx.done
}

export async function updateSale(saleId: string, patch: Partial<Sale>): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['sales', 'outbox'], 'readwrite')
  const sale = await tx.objectStore('sales').get(saleId)
  if (!sale) throw new Error('Vente introuvable')
  const updated: Sale = { ...sale, ...patch, updatedAt: new Date().toISOString() }
  tx.objectStore('sales').put(updated)
  tx.objectStore('outbox').put(outboxItem('sale', saleId, 'upsert', updated))
  await tx.done
}

export async function setLineCost(lineId: string, costDa: number | null): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['lines', 'outbox'], 'readwrite')
  const line = await tx.objectStore('lines').get(lineId)
  if (!line) throw new Error('Ligne introuvable')
  const updated: SaleLine = { ...line, costDa }
  tx.objectStore('lines').put(updated)
  tx.objectStore('outbox').put(outboxItem('sale_line', lineId, 'upsert', updated))
  await tx.done
}

/**
 * Fields an operator may correct on a sold line. `variantId` is part of the
 * patch because a size exchange must move the stock impact to the new size —
 * rewriting `sizeLabel` alone would leave the line pointing at the old variant.
 * The five colour snapshots ride with it: an exchange between two shades of the
 * same size must move the ticket too, or the stock points at one shade and the
 * ticket displays the other (R-BLK-4). A patch toward a colourless size passes
 * the five fields as `null` (see `clearedOptionFields()`).
 */
export type LinePatch = Partial<
  Pick<
    SaleLine,
    | 'sizeLabel'
    | 'unitPriceDa'
    | 'costDa'
    | 'qty'
    | 'discountDa'
    | 'variantId'
    | 'optionFamily'
    | 'optionFamilyAr'
    | 'optionLabel'
    | 'optionLabelAr'
    | 'optionHex'
    | 'saleNature'
    | 'lineNote'
  >
>

export interface UpdateLineOptions {
  /**
   * Reserve the goods come out of. Only used when the line had no stock impact
   * yet (a `Sur Commande` line exchanged for a stock size); an existing impact
   * keeps its original reserve.
   */
  stockId?: StockId | null
  /**
   * The shop's day boundary, so an impact created by an exchange today is dated
   * with today's business day and not the sale's original one. Defaults to 0.
   */
  dayStartHour?: number
}

export async function updateLine(
  lineId: string,
  patch: LinePatch,
  options: UpdateLineOptions = {},
): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['lines', 'sales', 'variants', 'stockMovements', 'outbox'], 'readwrite')
  const line = await tx.objectStore('lines').get(lineId)
  if (!line) throw new Error('Ligne introuvable')
  const updated: SaleLine = { ...line, ...patch }
  tx.objectStore('lines').put(updated)
  tx.objectStore('outbox').put(outboxItem('sale_line', lineId, 'upsert', updated))

  // Keep the stock impact in phase with the line.
  //
  // A price/quantity correction keeps the sale's current decision (only the
  // signed quantity is refreshed). A real size change **re-decides the nature**:
  // a mattress size takes pieces out (`vente`, negative), a made-to-order size
  // becomes a pending order (`commande`, positive). The impact stays active
  // unless the sale is canceled or already delivered.
  const sale = line.saleId ? await tx.objectStore('sales').get(line.saleId) : undefined
  const variantId = updated.variantId
  const variant = variantId ? await tx.objectStore('variants').get(variantId) : undefined
  const counting = sale == null || (sale.canceledAt == null && sale.orderState !== 'delivered')
  const movement = await tx.objectStore('stockMovements').get(lineId)
  const variantChanged = patch.variantId !== undefined && patch.variantId !== line.variantId

  const natureChanged = patch.saleNature !== undefined && patch.saleNature !== line.saleNature
  if (movement) {
    let nextKind = movement.kind
    let nextDelta = movement.kind === 'commande' ? updated.qty : -updated.qty
    let nextActive = movement.active
    let nextReason = movement.deactivatedBy ?? null
    // ADR 0014: un changement de variante OU un nouveau choix de nature au
    // Journal re-décide le sens de l'impact (pièce sortie ↔ commande entrée).
    if (counting && (variantChanged || natureChanged) && variant) {
      const madeToOrder =
        (patch.saleNature ?? updated.saleNature ?? variant.availability) === 'commande'
      nextKind = madeToOrder ? 'commande' : 'vente'
      nextDelta = madeToOrder ? updated.qty : -updated.qty
      nextActive = true
      nextReason = null
    }
    const next: StockMovement = {
      ...movement,
      variantId: variantId ?? movement.variantId,
      deltaQty: nextDelta,
      kind: nextKind,
      active: nextActive,
      deactivatedBy: nextReason,
    }
    tx.objectStore('stockMovements').put(next)
    tx.objectStore('outbox').put(outboxItem('stock_movement', next.id, 'upsert', next))
  } else if (counting && variant && variantId && options.stockId) {
    const createdAt = monotonicIso()
    const madeToOrder = (updated.saleNature ?? variant.availability) === 'commande'
    const next: StockMovement = {
      id: lineId,
      stockId: options.stockId,
      variantId,
      deltaQty: madeToOrder ? updated.qty : -updated.qty,
      kind: madeToOrder ? 'commande' : 'vente',
      active: true,
      deactivatedBy: null,
      saleId: line.saleId,
      saleLineId: lineId,
      toStockId: null,
      note: null,
      createdAt,
      // The physical movement happens today, even when the sale being corrected
      // is older: dating it with the sale would place it before shelf counts it
      // did not influence.
      businessDate: businessDateOf(new Date(), options.dayStartHour ?? 0),
    }
    tx.objectStore('stockMovements').put(next)
    tx.objectStore('outbox').put(outboxItem('stock_movement', next.id, 'upsert', next))
  }

  await tx.done
}

/**
 * Manual stock operations. Only the owner manages stock: the vendeur app
 * records its sales' impacts automatically and never adjusts a quantity.
 *
 * A count is absolute and reads nothing (see `countStock`). A reception and a
 * transfer do read the device's own ledger **and** the linked-shop mirror in
 * the same transaction, because the counted / not-counted state they check is
 * the sum of both sources. Writing one own row is enough: the ledger is
 * additive.
 */

interface StockOperationBase {
  variantId: string
  stockId: StockId
  note?: string | null
}

/**
 * Counting a bed below the orders already named by sales would store a
 * negative anonymous baseline and make the displayed total disagree with the
 * buyer list (ADR 0013, INV-S1). The count is refused — nothing is written —
 * and the sheet reconciles by delivering (or confirming) the named orders
 * first. `namedQty` lets the UI say exactly how many orders wait.
 */
export class StockCountNeedsReconciliationError extends Error {
  readonly namedQty: number
  readonly countedQty: number
  constructor(namedQty: number, countedQty: number) {
    super('Le nombre compté est inférieur aux commandes déjà vendues.')
    this.name = 'StockCountNeedsReconciliationError'
    this.namedQty = namedQty
    this.countedQty = countedQty
  }
}

export function isStockCountNeedsReconciliation(
  error: unknown,
): error is StockCountNeedsReconciliationError {
  return error instanceof StockCountNeedsReconciliationError
}

/**
 * Counts what is really on the shelf.
 *
 * A count is an **absolute** fact, not a correction of what the app believed:
 * `deltaQty` stores the quantity itself. At read time the ledger ignores every
 * row older than this count (`cellQtyOf` in domain/stock.ts), which is what
 * keeps a delivery made on the employee's phone *before* the count but synced
 * *after* it from being subtracted twice. The operator still sees a gap in the
 * sheet ("D'après l'application : n / Écart : d"), computed by the UI, not
 * stored.
 */
export async function countStock(
  input: StockOperationBase & {
    countedQty: number
    /** ADR 0014: what was counted — shelf pieces or pending orders. Legacy
     * callers omit it: the scope follows the variant's historical nature. */
    countScope?: StockCountScope
  },
  settings: Settings,
): Promise<StockMovement> {
  if (isVendeur()) throw new Error('Le stock se gère depuis la boutique propriétaire.')
  const db = await getDb()
  const now = new Date()
  const counted = Math.max(0, Math.trunc(input.countedQty))

  const tx = db.transaction(['stockMovements', 'linkedStock', 'variants', 'outbox'], 'readwrite')
  const variant = await tx.objectStore('variants').get(input.variantId)
  // For a made-to-order cell the operator types the real number of pending
  // orders. Named orders already counted by the ledger must not be counted a
  // second time: the baseline only stores the part **no sale explains** (the
  // orders sold before the app). The displayed quantity is then
  // `baseline + every active commande row`, whenever the row was created.
  const scope: StockCountScope =
    input.countScope ?? (variant?.availability === 'commande' ? 'orders' : 'shelf')
  let deltaQty = counted
  if (scope === 'orders') {
    const [ownRows, linkedRows] = await Promise.all([
      tx.objectStore('stockMovements').index('by-variant').getAll(input.variantId),
      tx.objectStore('linkedStock').index('by-variant').getAll(input.variantId),
    ])
    let named = 0
    for (const row of [...ownRows, ...linkedRows]) {
      if (row.stockId !== input.stockId) continue
      if (!isCardImpact(row)) continue
      named += Math.trunc(row.deltaQty)
    }
    // ADR 0013: never store a negative baseline — it made the displayed bed
    // total smaller than the buyer list it claims to count. The operator
    // reconciles (deliver / confirm the named orders) and counts again.
    if (counted < named) throw new StockCountNeedsReconciliationError(named, counted)
    deltaQty = counted - named
  }

  const movement: StockMovement = {
    id: crypto.randomUUID(),
    stockId: input.stockId,
    variantId: input.variantId,
    deltaQty,
    kind: 'inventaire',
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: input.note ?? null,
    createdAt: monotonicIso(),
    businessDate: businessDateOf(now, settings.dayStartHour),
    countScope: scope,
  }
  tx.objectStore('stockMovements').put(movement)
  tx.objectStore('outbox').put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  await tx.done
  return movement
}

/**
 * Adds goods to a reserve. Always a `reception` delta (ADR 0013): writing an
 * absolute `inventaire` here — the old behaviour on a never-counted cell —
 * silently erased every earlier movement (a sale made before the first count
 * vanished from the quantity). A reception never rewrites the past; the cell
 * stays "not counted" until the operator counts it, and the first count then
 * absorbs this row like any other.
 */
export async function receiveStock(
  input: StockOperationBase & { qty: number },
  settings: Settings,
): Promise<StockMovement> {
  if (isVendeur()) throw new Error('Le stock se gère depuis la boutique propriétaire.')
  const qty = Math.trunc(input.qty)
  if (qty <= 0) throw new Error('Quantité invalide')

  const db = await getDb()
  const now = new Date()
  const tx = db.transaction(['stockMovements', 'outbox'], 'readwrite')

  const movement: StockMovement = {
    id: crypto.randomUUID(),
    stockId: input.stockId,
    variantId: input.variantId,
    deltaQty: qty,
    kind: 'reception',
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: input.note ?? null,
    createdAt: monotonicIso(),
    businessDate: businessDateOf(now, settings.dayStartHour),
  }
  tx.objectStore('stockMovements').put(movement)
  tx.objectStore('outbox').put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  await tx.done
  return movement
}

/**
 * Takes pieces OUT of a shelf: damage, loss, supplier return. Written as a
 * negative `reception` — no new ledger kind exists, so the row is valid in
 * the current SQL schema and an older app version reads it harmlessly
 * (ADR 0013). Shelf cells only, and only once counted: removing from an
 * unknown quantity would invent knowledge the operator does not have. Beds
 * leave the queue by delivery, never by removal.
 */
export async function removeStock(
  input: StockOperationBase & { qty: number },
  settings: Settings,
): Promise<StockMovement> {
  if (isVendeur()) throw new Error('Le stock se gère depuis la boutique propriétaire.')
  const qty = Math.trunc(input.qty)
  if (qty <= 0) throw new Error('Quantité invalide')

  const db = await getDb()
  const now = new Date()
  const tx = db.transaction(['stockMovements', 'linkedStock', 'variants', 'outbox'], 'readwrite')
  const variant = await tx.objectStore('variants').get(input.variantId)
  const [ownRows, linkedRows] = await Promise.all([
    tx.objectStore('stockMovements').index('by-variant').getAll(input.variantId),
    tx.objectStore('linkedStock').index('by-variant').getAll(input.variantId),
  ])
  // ADR 0014: a removal takes SHELF pieces out — allowed on any variant (a
  // bought bed is shelf stock too), but only once the shelf itself was
  // counted. An orders count does not prove the shelf.
  const shelfCounted =
    latestScopedInventory(
      [...ownRows, ...linkedRows],
      input.variantId,
      input.stockId,
      'shelf',
      variant?.availability ?? 'stock',
    ) != null
  if (!shelfCounted) {
    throw new Error('Comptez d’abord ce stock.')
  }

  const movement: StockMovement = {
    id: crypto.randomUUID(),
    stockId: input.stockId,
    variantId: input.variantId,
    deltaQty: -qty,
    kind: 'reception',
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: null,
    note: input.note ?? null,
    createdAt: monotonicIso(),
    businessDate: businessDateOf(now, settings.dayStartHour),
  }
  tx.objectStore('stockMovements').put(movement)
  tx.objectStore('outbox').put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  await tx.done
  return movement
}

/**
 * Undoes the operator's LAST manual stock action on one variant (count,
 * reception, removal or transfer): the row is deactivated in place
 * (`deactivatedBy: 'cancel'`, already allowed by the SQL constraint), never
 * edited or deleted. Sale impacts are never touched here — a mistaken sale
 * is voided from the Journal, where the cash and the trace live together.
 * Idempotent: an already inactive (or superseded) row is a no-op.
 */
export async function undoStockMovement(movementId: string): Promise<StockMovement | null> {
  if (isVendeur()) throw new Error('Le stock se gère depuis la boutique propriétaire.')
  const db = await getDb()
  const tx = db.transaction(['stockMovements', 'outbox'], 'readwrite')
  const store = tx.objectStore('stockMovements')
  const row = await store.get(movementId)
  if (!row || !row.active || row.saleId !== null || row.saleLineId !== null) return null

  const siblings = await store.index('by-variant').getAll(row.variantId)
  let latest: StockMovement | null = null
  for (const candidate of siblings) {
    if (!candidate.active || candidate.saleId !== null || candidate.saleLineId !== null) continue
    if (
      !latest ||
      candidate.createdAt > latest.createdAt ||
      (candidate.createdAt === latest.createdAt && candidate.id > latest.id)
    ) {
      latest = candidate
    }
  }
  if (!latest || latest.id !== movementId) return null

  const next: StockMovement = { ...row, active: false, deactivatedBy: 'cancel' }
  store.put(next)
  tx.objectStore('outbox').put(outboxItem('stock_movement', next.id, 'upsert', next))
  await tx.done
  return next
}

/**
 * Repairs a sold line that never got its stock impact (free sale of a bed,
 * sale recorded before the stock existed): writes the impact the sale should
 * have written, with the deterministic id `saleLineId`, so replaying it is a
 * no-op and the outbox can never double-count. Refused for a canceled or
 * delivered sale — its card must not come back (ADR 0013).
 */
export async function backfillStockImpact(
  input: { saleLineId: string; stockId: StockId },
  settings: Settings,
): Promise<StockMovement | null> {
  if (isVendeur()) throw new Error('Le stock se gère depuis la boutique propriétaire.')
  const db = await getDb()
  const tx = db.transaction(['lines', 'sales', 'variants', 'stockMovements', 'outbox'], 'readwrite')
  const line = await tx.objectStore('lines').get(input.saleLineId)
  if (!line) throw new Error('Ligne introuvable')
  if (await tx.objectStore('stockMovements').get(input.saleLineId)) return null
  const sale = await tx.objectStore('sales').get(line.saleId)
  if (!sale || sale.canceledAt || sale.orderState === 'delivered') return null
  const variant = line.variantId ? await tx.objectStore('variants').get(line.variantId) : undefined
  if (!variant) return null

  const madeToOrder = (line.saleNature ?? variant.availability) === 'commande'
  const movement: StockMovement = {
    id: input.saleLineId,
    stockId: input.stockId,
    variantId: variant.id,
    deltaQty: madeToOrder ? line.qty : -line.qty,
    kind: madeToOrder ? 'commande' : 'vente',
    active: true,
    deactivatedBy: null,
    saleId: line.saleId,
    saleLineId: line.id,
    toStockId: null,
    note: null,
    createdAt: monotonicIso(),
    businessDate: businessDateOf(new Date(), settings.dayStartHour),
  }
  tx.objectStore('stockMovements').put(movement)
  tx.objectStore('outbox').put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  await tx.done
  return movement
}

/** Moves pieces from one reserve to the other, atomically, in one ledger row. */
export async function moveStock(
  input: Omit<StockOperationBase, 'stockId'> & {
    fromStockId: StockId
    toStockId: StockId
    qty: number
  },
  settings: Settings,
): Promise<StockMovement> {
  if (isVendeur()) throw new Error('Le stock se gère depuis la boutique propriétaire.')
  if (input.fromStockId === input.toStockId) throw new Error('Réserve identique')
  const qty = Math.trunc(input.qty)
  if (qty <= 0) throw new Error('Quantité invalide')

  const db = await getDb()
  const now = new Date()
  const tx = db.transaction(['stockMovements', 'linkedStock', 'outbox'], 'readwrite')
  const [ownRows, linkedRows] = await Promise.all([
    tx.objectStore('stockMovements').index('by-variant').getAll(input.variantId),
    tx.objectStore('linkedStock').index('by-variant').getAll(input.variantId),
  ])
  const movements = [...ownRows, ...linkedRows]
  const countedFrom = isCounted(movements, input.variantId, input.fromStockId)
  const countedTo = isCounted(movements, input.variantId, input.toStockId)
  if (!countedFrom || !countedTo) throw new Error('Comptez les deux stocks avant de déplacer.')

  const movement: StockMovement = {
    id: crypto.randomUUID(),
    stockId: input.fromStockId,
    variantId: input.variantId,
    deltaQty: -qty,
    kind: 'transfert',
    active: true,
    saleId: null,
    saleLineId: null,
    toStockId: input.toStockId,
    note: input.note ?? null,
    createdAt: monotonicIso(),
    businessDate: businessDateOf(now, settings.dayStartHour),
  }
  tx.objectStore('stockMovements').put(movement)
  tx.objectStore('outbox').put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  await tx.done
  return movement
}

export async function addClosing(input: {
  businessDate: string
  countedDa: number
  expectedDa: number
  note: string | null
}): Promise<void> {
  const db = await getDb()
  const closing: Closing = {
    id: crypto.randomUUID(),
    businessDate: input.businessDate,
    countedDa: input.countedDa,
    expectedDa: input.expectedDa,
    ecartDa: input.countedDa - input.expectedDa,
    note: input.note,
    createdAt: new Date().toISOString(),
  }
  const tx = db.transaction(['closings', 'outbox'], 'readwrite')
  tx.objectStore('closings').put(closing)
  tx.objectStore('outbox').put(outboxItem('closing', closing.id, 'upsert', closing))
  await tx.done
}

export async function saveProduct(product: Product, variants: Variant[]): Promise<void> {
  // The linked shop's catalogue belongs to the owner: the vendeur app mirrors
  // it and must never enqueue a product or a variant of its own.
  if (isVendeur()) throw new Error('Le catalogue du vendeur est en lecture seule.')
  // F2 : deux variantes de même `(taille, famille, nuance)` — la clé `null`
  // comprise — seraient deux cellules de stock indiscernables. Le dépôt refuse
  // d'écrire quoi que ce soit ; l'éditeur valide avant, ce throw est le garde-fou
  // du contrat (SPEC §3.2).
  const duplicate = duplicateVariantKey(variants)
  if (duplicate) throw new Error(`Nuance en double : ${duplicate}`)

  const db = await getDb()
  const tx = db.transaction(
    ['products', 'variants', 'stockMovements', 'linkedStock', 'outbox'],
    'readwrite',
  )
  const existingRows = await tx.objectStore('variants').index('by-product').getAll(product.id)
  const existing = existingRows.map((row) => row.id)
  const keep = new Set(variants.map((variant) => variant.id))
  // ADR 0014 : `availability` n'est plus que le défaut présélectionné à la
  // vente. Le changer ne réinterprète aucun mouvement passé — chaque impact
  // du registre porte son propre sens (`vente`/`commande`, portée de comptage)
  // — donc la bascule du défaut devient libre, même avec un historique. Les
  // lignes historiques sans portée gardent leur interprétation d'origine
  // (`stock-view.ts`, `countScopeOf`).
  const ownHistory = tx.objectStore('stockMovements').index('by-variant')
  const linkedHistory = tx.objectStore('linkedStock').index('by-variant')

  tx.objectStore('products').put(product)
  tx.objectStore('outbox').put(outboxItem('product', product.id, 'upsert', product))

  // R-BLK-2 : une variante qui a bougé du stock ne disparaît jamais. Le registre
  // n'a aucune clé étrangère (migration 007) : supprimer la variante rendrait ses
  // lignes invisibles (ni fiche, ni héros, ni ruptures). On garde la variante et
  // on ne pousse aucun `delete` ; l'opérateur la voit réapparaître à la
  // réouverture de l'éditeur (R-MAJ-10).
  for (const key of existing) {
    if (keep.has(String(key))) continue
    const id = String(key)
    const [own, linked] = await Promise.all([ownHistory.count(id), linkedHistory.count(id)])
    if (own > 0 || linked > 0) continue
    await tx.objectStore('variants').delete(key)
    tx.objectStore('outbox').put(outboxItem('variant', id, 'delete', { id }))
  }
  for (const variant of variants) {
    tx.objectStore('variants').put(variant)
    tx.objectStore('outbox').put(outboxItem('variant', variant.id, 'upsert', variant))
  }
  await tx.done
}

export async function deleteProduct(productId: string): Promise<void> {
  if (isVendeur()) throw new Error('Le catalogue du vendeur est en lecture seule.')
  const db = await getDb()
  const tx = db.transaction(
    ['products', 'variants', 'stockMovements', 'linkedStock', 'outbox'],
    'readwrite',
  )
  // Same rule as a shade deletion: a model with any stock history is kept so
  // its ledger rows never become invisible. The editor disables the button;
  // this is the repository guard for every other caller.
  const variantKeys = await tx.objectStore('variants').index('by-product').getAllKeys(productId)
  const ownHistory = tx.objectStore('stockMovements').index('by-variant')
  const linkedHistory = tx.objectStore('linkedStock').index('by-variant')
  for (const key of variantKeys) {
    const [own, linked] = await Promise.all([
      ownHistory.count(String(key)),
      linkedHistory.count(String(key)),
    ])
    if (own > 0 || linked > 0) {
      throw new Error('Ce modèle a un historique de stock : il ne peut pas être supprimé.')
    }
  }
  tx.objectStore('products').delete(productId)
  tx.objectStore('outbox').put(outboxItem('product', productId, 'delete', { id: productId }))
  for (const key of variantKeys) {
    tx.objectStore('variants').delete(key)
    tx.objectStore('outbox').put(outboxItem('variant', String(key), 'delete', { id: key }))
  }
  await tx.done
}

export async function saveSettings(settings: Settings): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['settings', 'outbox'], 'readwrite')
  tx.objectStore('settings').put(settings, SETTINGS_KEY)
  tx.objectStore('outbox').put(outboxItem('settings', SETTINGS_KEY, 'upsert', settings))
  await tx.done
}

/**
 * Records that this device has already asked the cloud for its snapshot.
 *
 * Device-local only and never queued: an empty cloud is still an answer, and a
 * shop with no sales must not pull all eight tables again on every local
 * unlock. The operator keeps the explicit "Restaurer depuis le cloud" path.
 */
export async function markRemoteImported(at = new Date().toISOString()): Promise<void> {
  const db = await getDb()
  const settings = (await db.get('settings', SETTINGS_KEY)) ?? DEFAULT_SETTINGS
  await db.put('settings', { ...settings, remoteImportedAt: at }, SETTINGS_KEY)
}

export async function markOutboxSynced(ids: string[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction('outbox', 'readwrite')
  const syncedAt = new Date().toISOString()
  for (const id of ids) {
    const item = await tx.store.get(id)
    if (item) tx.store.put({ ...item, syncedAt, attempts: item.attempts + 1, lastError: null })
  }
  await tx.done
}

export async function markOutboxFailed(ids: string[], error: string): Promise<void> {
  await markOutboxFailures(ids.map((id) => ({ id, error })))
}

/** Cheap sync status read: avoids reloading the whole shop after an upload. */
export async function loadOutboxMeta(): Promise<{
  outboxPending: number
  lastSyncedAt: string | null
}> {
  const db = await getDb()
  const items = await db.getAll('outbox')
  let outboxPending = 0
  let lastSyncedAt: string | null = null
  for (const item of items) {
    if (item.syncedAt == null) outboxPending += 1
    else if (!lastSyncedAt || item.syncedAt > lastSyncedAt) lastSyncedAt = item.syncedAt
  }
  return { outboxPending, lastSyncedAt }
}

/**
 * Records one failure per outbox row, leaving rows that were never attempted
 * untouched. Only failed rows get an extra attempt and a `lastError`; rows
 * pushed successfully are marked with `markOutboxSynced` instead.
 */
export async function markOutboxFailures(
  failures: readonly { id: string; error: string }[],
): Promise<void> {
  if (failures.length === 0) return
  const db = await getDb()
  const tx = db.transaction('outbox', 'readwrite')
  for (const failure of failures) {
    const item = await tx.store.get(failure.id)
    if (item) {
      tx.store.put({
        ...item,
        attempts: item.attempts + 1,
        lastError: failure.error.slice(0, 280),
      })
    }
  }
  await tx.done
}

export async function exportBackup(): Promise<string> {
  const snapshot = await loadSnapshot()
  return JSON.stringify(
    {
      app: 'drahmi',
      // Version 2 added the stock ledger. A version-1 backup restores into a
      // device without touching its stock (see `importBackup`).
      version: 2,
      exportedAt: new Date().toISOString(),
      settings: snapshot.settings,
      products: snapshot.products,
      variants: snapshot.variants,
      sales: snapshot.sales,
      lines: snapshot.lines,
      payments: snapshot.payments,
      movements: snapshot.movements,
      closings: snapshot.closings,
      stockMovements: snapshot.stockMovements,
    },
    null,
    2,
  )
}

/**
 * Garde anti-écrasement des couleurs (R-BLK-1, SPEC §4.3).
 *
 * Une lecture cloud peut précéder la migration 008 : la réponse ne porte alors
 * **aucune** clé de couleur, et importer ces enregistrements tels quels
 * effacerait toutes les nuances saisies localement (puis le push suivant les
 * effacerait dans le cloud, sans erreur). Les clés absentes de la source sont
 * donc complétées par les valeurs locales. Une source qui porte la clé — même à
 * `null` — reste autoritaire : « j'ai retiré la couleur » doit atteindre le
 * cloud (D3).
 *
 * Une restauration de sauvegarde utilisateur (`requeue: true`) n'utilise PAS
 * cette fusion : elle restaure le catalogue tel qu'il était, sans couleur.
 * Quand la fusion garde des champs locaux, `importBackup` ré-empile la ligne
 * fusionnée (S-1) : sans cela, la nuance resterait sur l'appareil et
 * n'atteindrait jamais le cloud, donc jamais le vendeur.
 */
function mergeOptionFields<T extends OptionFields & { id: string }>(
  incoming: T,
  local: OptionFields | undefined,
): T {
  if (!local || 'optionFamily' in incoming) return incoming
  const kept = optionFields(local)
  return Object.keys(kept).length > 0 ? { ...incoming, ...kept } : incoming
}

/** Vrai quand l'enregistrement porte au moins une des cinq clés de couleur. */
function carriesOptionFields(record: OptionFields): boolean {
  // Même détection que la lecture distante (`optionsOfRow`) : famille et nuance
  // sont toujours posées ou retirées ensemble (F1).
  return 'optionFamily' in record || 'optionLabel' in record
}

/**
 * S-2 — une restauration de sauvegarde utilisateur (`requeue: true`) est
 * autoritaire : le fichier gagne en local, il doit donc gagner aussi dans le
 * cloud. Un enregistrement restauré **sans aucune clé** de couleur (sauvegarde
 * écrite avant V4) sérialiserait sans colonne `option_*` : l'upsert PostgREST
 * conserverait alors les anciennes couleurs du cloud, que l'opérateur vient de
 * « retirer » — et que le vendeur continuerait de recevoir. Matérialiser les
 * cinq clés à `null` fait envoyer un effacement explicite (D3).
 *
 * Le chemin « pull cloud » (`requeue: false`) n'applique jamais ceci : une clé
 * absente y signifie « la base ne connaît pas encore les colonnes », pas
 * « retire les couleurs » (garde R-BLK-1, `mergeOptionFields` ci-dessus).
 */
function materializeRestoredOptions<T extends OptionFields & { id: string }>(record: T): T {
  if (carriesOptionFields(record)) return record
  return { ...record, ...clearedOptionFields() }
}

export async function importBackup(raw: string, options: ImportBackupOptions = {}): Promise<void> {
  const parsed = JSON.parse(raw) as Partial<Snapshot> & { app?: string }
  if (parsed.app !== 'drahmi') throw new Error('Format inconnu')
  const db = await getDb()
  const tx = db.transaction(
    [
      'settings',
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'stockMovements',
      'linkedStock',
      'outbox',
    ],
    'readwrite',
  )
  // Les enregistrements locaux sont lus AVANT les `clear()` : ce sont eux qui
  // portent les nuances qu'un snapshot cloud d'avant 008 ne connaît pas.
  const preserveOptions = options.requeue === false
  const localVariants = preserveOptions
    ? new Map((await tx.objectStore('variants').getAll()).map((variant) => [variant.id, variant]))
    : null
  const localLines = preserveOptions
    ? new Map((await tx.objectStore('lines').getAll()).map((line) => [line.id, line]))
    : null
  // A backup written before the stock feature has no `stockMovements` key.
  // Clearing the ledger then would erase a count the operator made after that
  // backup: preserve the local stock and only replace what the file carries.
  const hasStock = Array.isArray(parsed.stockMovements)
  await Promise.all([
    tx.objectStore('settings').clear(),
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('outbox').clear(),
    // The linked-shop mirror is derived data: always safe to drop and re-pull.
    tx.objectStore('linkedStock').clear(),
  ])
  if (hasStock) await tx.objectStore('stockMovements').clear()
  // S-1 — une source d'avant 008 ne connaît pas les couleurs. Quand la fusion
  // garde une nuance locale, la ligne fusionnée doit repartir dans l'outbox
  // (vidé juste au-dessus) pour atteindre le cloud après la migration 008.
  // Seules les lignes réellement fusionnées sont ré-empilées : un pull cloud ne
  // doit jamais renvoyer les lignes distantes inchangées. L'outbox est celle de
  // cette transaction, donc aucun doublon ne peut être créé (le clear a déjà eu
  // lieu) et `outboxItem` donne un `createdAt` monotone qui la place en dernier
  // pour le coalesceur.
  const queueMergedOptions = <T extends OptionFields & { id: string }>(
    entity: 'variant' | 'sale_line',
    incoming: T,
    local: OptionFields | undefined,
  ): T => {
    const merged = mergeOptionFields(incoming, local)
    if (merged !== incoming) {
      tx.objectStore('outbox').put(outboxItem(entity, incoming.id, 'upsert', merged))
    }
    return merged
  }

  if (parsed.settings) tx.objectStore('settings').put(parsed.settings, SETTINGS_KEY)
  for (const product of parsed.products ?? []) tx.objectStore('products').put(product)
  for (const variant of parsed.variants ?? []) {
    tx.objectStore('variants').put(
      preserveOptions
        ? queueMergedOptions('variant', variant, localVariants?.get(variant.id))
        : materializeRestoredOptions(variant),
    )
  }
  for (const sale of parsed.sales ?? []) tx.objectStore('sales').put(sale)
  for (const line of parsed.lines ?? []) {
    tx.objectStore('lines').put(
      preserveOptions
        ? queueMergedOptions('sale_line', line, localLines?.get(line.id))
        : materializeRestoredOptions(line),
    )
  }
  for (const payment of parsed.payments ?? []) tx.objectStore('payments').put(payment)
  for (const movement of parsed.movements ?? []) tx.objectStore('movements').put(movement)
  for (const closing of parsed.closings ?? []) tx.objectStore('closings').put(closing)
  for (const movement of parsed.stockMovements ?? []) {
    tx.objectStore('stockMovements').put(movement)
  }
  await tx.done
  // A cloud snapshot is already the source of truth: re-queueing it would push
  // every remote row back to Postgres. Only the rows that kept a local colour
  // were queued (in the transaction above), and only a user backup re-uploads
  // everything.
  if (options.requeue !== false) await requeueAllLocalRecords()
}

/** After a restore, every record must reach the cloud again. */
async function requeueAllLocalRecords(): Promise<void> {
  const db = await getDb()
  const [
    settings,
    products,
    variants,
    sales,
    lines,
    payments,
    movements,
    closings,
    stockMovements,
  ] = await Promise.all([
    db.get('settings', SETTINGS_KEY),
    db.getAll('products'),
    db.getAll('variants'),
    db.getAll('sales'),
    db.getAll('lines'),
    db.getAll('payments'),
    db.getAll('movements'),
    db.getAll('closings'),
    db.getAll('stockMovements'),
  ])

  const tx = db.transaction('outbox', 'readwrite')
  if (settings) tx.store.put(outboxItem('settings', SETTINGS_KEY, 'upsert', settings))
  for (const product of products) tx.store.put(outboxItem('product', product.id, 'upsert', product))
  for (const variant of variants) tx.store.put(outboxItem('variant', variant.id, 'upsert', variant))
  for (const sale of sales) tx.store.put(outboxItem('sale', sale.id, 'upsert', sale))
  for (const line of lines) tx.store.put(outboxItem('sale_line', line.id, 'upsert', line))
  for (const payment of payments) tx.store.put(outboxItem('payment', payment.id, 'upsert', payment))
  for (const movement of movements) {
    tx.store.put(outboxItem('movement', movement.id, 'upsert', movement))
  }
  // Only the device's own ledger is re-uploaded: the linked-shop mirror belongs
  // to the employee and must never enter the owner's outbox.
  for (const movement of stockMovements) {
    tx.store.put(outboxItem('stock_movement', movement.id, 'upsert', movement))
  }
  for (const closing of closings) tx.store.put(outboxItem('closing', closing.id, 'upsert', closing))
  await tx.done
}

export async function resetEverything(settings: Settings): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'stockMovements',
      'linkedStock',
      'outbox',
      'settings',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
    tx.objectStore('outbox').clear(),
  ])
  const resetAt = new Date().toISOString()
  tx.objectStore('settings').put(
    {
      ...DEFAULT_SETTINGS,
      language: settings.language,
      theme: settings.theme,
      currency: settings.currency,
      shopName: settings.shopName,
      dayStartHour: settings.dayStartHour,
      floatDa: settings.floatDa,
      onboarded: true,
      createdAt: resetAt,
      // Device-local marker (never pushed): a deliberate reset must not be
      // silently undone by the next automatic cloud pull. The operator can
      // still restore the cloud backup explicitly from the settings screen.
      remoteImportedAt: resetAt,
    },
    SETTINGS_KEY,
  )
  await tx.done
  await seedCatalog()
}
