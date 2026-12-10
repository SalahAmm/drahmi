import { formatNumber, isolateMoney } from '@/domain/money'
import type { OrderState, StockId, StockMovementKind } from '@/domain/types'
import type { I18nKey } from '@/i18n'

/**
 * Small shared vocabulary for the stock screens.
 *
 * Stock is a ledger of whole quantities: nothing here formats an amount. The
 * two helpers below only keep a count readable when it is embedded in a
 * translated sentence or a ledger row (the app's bidi isolation is reused so
 * `12`, `+3` and `−2` never mangle the Arabic interface).
 */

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
