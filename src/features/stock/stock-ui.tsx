import { formatNumber, isolateMoney } from '@/domain/money'
import { groupByFamily, normalizeKey } from '@/domain/options'
import type { StockCell, StockIndex } from '@/domain/stock'
import { orderQtyOf, stockLineView } from '@/domain/stock-view'
import type { OrderState, StockId, StockMovementKind, Variant } from '@/domain/types'
import type { I18nKey } from '@/i18n'

/**
 * Small shared vocabulary for the stock screens.
 *
 * Stock is a ledger of whole quantities: nothing here formats an amount. The
 * helpers below only keep a count readable when it is embedded in a translated
 * sentence, a ledger row or a coloured model card (the app's bidi isolation is
 * reused so `12`, `+3` and `−2` never mangle the Arabic interface).
 */

/** The translation function of `useI18n`, without React. */
export type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** The translation key that names a reserve (« Stock 1 » / « Stock 2 »). */
export function stockLabelKey(stockId: StockId): I18nKey {
  return stockId === 'stock1' ? 'stock.tab1' : 'stock.tab2'
}

/** How one ledger row is labelled in the item sheet's history. */
export const MOVEMENT_KIND_KEY: Record<StockMovementKind, I18nKey> = {
  vente: 'stock.sale',
  commande: 'stock.commande',
  reception: 'stock.reception',
  inventaire: 'stock.inventory',
  transfert: 'stock.transfer',
}

/**
 * The buyer-facing state of a pending order, as shown on the stock sheet.
 * `delivered` reuses the ledger's « Livrée » tag: a delivered bed that still
 * had an active order is a legacy inconsistency, never a current flow.
 */
export const ORDER_STATE_KEY: Record<OrderState, I18nKey> = {
  ordered: 'stock.orderStateOrdered',
  workshop: 'stock.orderStateWorkshop',
  ready: 'stock.orderStateReady',
  delivered: 'stock.deliveredTag',
}

/** A whole quantity placed inside a translated sentence. */
export function quantityText(value: number): string {
  return isolateMoney(formatNumber(value))
}

/** A ledger delta with its sign: `+3`, `−2`, `0`. */
export function signedQuantityText(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return isolateMoney(`${sign}${formatNumber(Math.abs(value))}`)
}

/**
 * What one **shade row** of a coloured model card shows. A shade is a variant,
 * so this is exactly the state of its own stock cell — never an aggregate:
 *
 * - a mattress (`En stock`) reads its counted pieces, « Rupture » at zero and
 *   « Non compté » before its first count;
 * - a bed (`Sur Commande`) reads its pending orders and never a rupture, never
 *   an invented zero: an uncounted cell says « En commande » even when orders
 *   are already known, because the operator never verified that queue.
 */
export type ShadeDisplay =
  | { kind: 'available'; qty: number }
  | { kind: 'deficit'; qty: number }
  | { kind: 'rupture' }
  | { kind: 'uncounted' }
  | { kind: 'orderQty'; qty: number }
  | { kind: 'order' }

export function shadeDisplayOf(
  availability: Variant['availability'],
  cell: StockCell,
  pending: { qty: number; counted: boolean } | null,
): ShadeDisplay {
  if (availability === 'commande') {
    // ADR 0013: a bed's quantity is ALWAYS shown — it is the sum of its order
    // cards plus the anonymous baseline, known with or without a count. The
    // old "En commande" placeholder hid a number the ledger already knew.
    return { kind: 'orderQty', qty: Math.max(0, pending?.qty ?? 0) }
  }
  if (!cell.counted) return { kind: 'uncounted' }
  if (cell.qty > 0) return { kind: 'available', qty: cell.qty }
  if (cell.qty < 0) return { kind: 'deficit', qty: cell.qty }
  return { kind: 'rupture' }
}

/** `data-stock-quantity` of one shade row: a number or a readable state. */
export function shadeQuantityOf(display: ShadeDisplay): string {
  switch (display.kind) {
    case 'available':
    case 'deficit':
    case 'orderQty':
      return String(display.qty)
    case 'uncounted':
      return 'uncounted'
    case 'order':
      return 'commande'
    case 'rupture':
      return '0'
  }
}

/** The visible value of a shade row (ink, never crimson). */
export function shadeTextOf(display: ShadeDisplay, t: Translate): string {
  switch (display.kind) {
    case 'available':
      return formatNumber(display.qty)
    case 'deficit':
      return signedTotal(display.qty)
    case 'rupture':
      return t('stock.rupture')
    case 'uncounted':
      return t('stock.notCounted')
    case 'orderQty':
      return t('stock.onOrder', { n: quantityText(display.qty) })
    case 'order':
      return t('stock.onOrderShort')
  }
}

/** The spoken value of a shade row: a quantity always carries its unit. */
export function shadeSpokenOf(display: ShadeDisplay, t: Translate): string {
  switch (display.kind) {
    case 'available':
      return `${formatNumber(display.qty)} ${
        display.qty === 1 ? t('stock.pieceOne') : t('stock.pieces')
      }`
    case 'deficit':
      return `${signedTotal(display.qty)} ${t('stock.pieces')}`
    case 'rupture':
      return t('stock.rupture')
    case 'uncounted':
      return t('stock.notCounted')
    case 'orderQty':
      return t('stock.onOrder', { n: quantityText(display.qty) })
    case 'order':
      return t('stock.onOrderShort')
  }
}

/**
 * The total of one **size** of a coloured model card, for its rail pill.
 *
 * A rail pill aggregates several shades: it can never carry one variant's
 * quantity (the `data-stock-quantity` hook stays on the shade rows). When a
 * size holds only beds it reads the pending queue; otherwise it reads the
 * counted physical pieces. The machine value follows the QA contract
 * (`"12"` | `"uncounted"` | `"commande"`).
 */
export type SizeTotalDisplay =
  | { kind: 'pieces'; qty: number }
  | { kind: 'rupture' }
  | { kind: 'uncounted' }
  | { kind: 'orderQty'; qty: number }
  | { kind: 'order' }

export interface SizeTotal {
  display: SizeTotalDisplay
  value: string
}

export function sizeTotalOf(
  variants: readonly Pick<Variant, 'id' | 'availability' | 'productId'>[],
  stockIndex: StockIndex,
): SizeTotal {
  const allBeds =
    variants.length > 0 && variants.every((variant) => variant.availability === 'commande')
  if (allBeds) {
    // ADR 0013: both reserves, always a number (cards + anonymous baseline).
    let qty = 0
    for (const variant of variants) {
      qty += orderQtyOf(stockIndex, variant.id, 'stock1', variant.availability)
      qty += orderQtyOf(stockIndex, variant.id, 'stock2', variant.availability)
    }
    return { display: { kind: 'orderQty', qty }, value: String(qty) }
  }

  let counted = false
  let qty = 0
  for (const variant of variants) {
    if (variant.availability !== 'stock') continue
    const line = stockLineView(stockIndex, variant)
    if (line.shelfState === 'inconnu') continue
    counted = true
    qty += line.shelfTotal
  }
  // An uncounted size has no known physical quantity: « — », not an invented 0.
  if (!counted) return { display: { kind: 'uncounted' }, value: 'uncounted' }
  if (qty === 0) return { display: { kind: 'rupture' }, value: '0' }
  return { display: { kind: 'pieces', qty }, value: String(qty) }
}

/** The visible value of a size pill (ink, amber only for a known deficit). */
export function sizeTotalTextOf(total: SizeTotal, t: Translate): string {
  switch (total.display.kind) {
    case 'pieces':
      return signedTotal(total.display.qty)
    case 'rupture':
      return t('stock.rupture')
    case 'uncounted':
      return t('stock.notCountedShort')
    case 'orderQty':
      return t('stock.onOrder', { n: quantityText(total.display.qty) })
    case 'order':
      return t('stock.onOrderShort')
  }
}

/**
 * The collapsed header of a coloured model card: how many colours, how many
 * shades and how many beds are still pending. Counts are distinct by normalised
 * key — two sizes of the same shade are one shade. « Sans couleur » is a
 * defensive group, never a colour of its own.
 */
export interface ColorSummary {
  colors: number
  shades: number
  /** Pending bed orders of every shade of the displayed reserve. */
  onOrder: number
}

export function colorSummaryOf(variants: readonly Variant[], stockIndex: StockIndex): ColorSummary {
  let colors = 0
  const shadeKeys = new Set<string>()
  let onOrder = 0
  for (const group of groupByFamily(variants)) {
    const colorless = group.familyKey === ''
    if (!colorless) colors += 1
    for (const variant of group.variants) {
      const shade = normalizeKey(variant.optionLabel ?? '')
      if (!colorless && shade) shadeKeys.add(`${group.familyKey}|${shade}`)
      // ADR 0014: orders can pend on ANY variant — sum them all.
      onOrder += orderQtyOf(stockIndex, variant.id, 'stock1', variant.availability)
      onOrder += orderQtyOf(stockIndex, variant.id, 'stock2', variant.availability)
    }
  }
  return { colors, shades: shadeKeys.size, onOrder }
}

/**
 * History label of one ledger row (ADR 0013): a negative `reception` is a
 * removal ("Retrait"), never a reception — there is no extra ledger kind.
 */
export function movementLabelKey(kind: StockMovementKind, signedQty: number): I18nKey {
  if (kind === 'reception' && signedQty < 0) return 'stock.retrait'
  return MOVEMENT_KIND_KEY[kind]
}

/** `1 couleur` / `{n} couleurs` — the house singular/plural pattern. */
export function countText(t: Translate, one: I18nKey, many: I18nKey, n: number): string {
  return n === 1 ? t(one) : t(many, { n })
}

function signedTotal(value: number): string {
  return value < 0 ? `−${formatNumber(Math.abs(value))}` : formatNumber(value)
}
