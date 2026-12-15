import { formatNumber, isolateMoney } from '@/domain/money'
import type { OrderState, StockId, StockMovementKind } from '@/domain/types'
import type { I18nKey } from '@/i18n'

/**
 * Small shared vocabulary for the stock screens.
 *
 * Stock is a ledger of whole quantities: nothing here formats an amount. The
 * helpers below only keep a count readable when it is embedded in a translated
 * sentence or a stock row (the app's bidi isolation is reused so `12`, `+3`
 * and `−2` never mangle the Arabic interface).
 */

export type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** The translation key that names a reserve (« Stock 1 » / « Stock 2 »). */
export function stockLabelKey(stockId: StockId): I18nKey {
  return stockId === 'stock1' ? 'stock.tab1' : 'stock.tab2'
}

export const MOVEMENT_KIND_KEY: Record<StockMovementKind, I18nKey> = {
  vente: 'stock.sale',
  commande: 'stock.commande',
  reception: 'stock.reception',
  inventaire: 'stock.inventory',
  transfert: 'stock.transfer',
}

export function movementLabelKey(kind: StockMovementKind, deltaQty: number): I18nKey {
  return kind === 'reception' && deltaQty < 0 ? 'stock.retrait' : MOVEMENT_KIND_KEY[kind]
}

/** The buyer-facing state of a pending order, as shown on the stock sheet. */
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

/** A ledger delta with its sign: `+3`, `−2`, `0` with U+2212. */
export function signedQuantityText(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return isolateMoney(`${sign}${formatNumber(Math.abs(value))}`)
}

/**
 * ADR 0015: the shelf counter stands alone, per reserve. A bed sold from the
 * shelf and a mattress read the same way — the variant's default nature no
 * longer decides which number a row shows.
 */
export type ShelfDisplay =
  | { kind: 'available'; qty: number }
  | { kind: 'deficit'; qty: number }
  | { kind: 'rupture' }
  | { kind: 'uncounted' }

export function shelfDisplayOf(cell: { qty: number | null; counted: boolean }): ShelfDisplay {
  if (!cell.counted) return { kind: 'uncounted' }
  const qty = cell.qty ?? 0
  if (qty > 0) return { kind: 'available', qty }
  if (qty < 0) return { kind: 'deficit', qty }
  return { kind: 'rupture' }
}

/** `data-stock-quantity` of a shelf row: pieces, `0`, or `uncounted`. */
export function shelfQuantityOf(display: ShelfDisplay): string {
  switch (display.kind) {
    case 'available':
    case 'deficit':
      return String(display.qty)
    case 'rupture':
      return '0'
    case 'uncounted':
      return 'uncounted'
  }
}

export function shelfTextOf(display: ShelfDisplay, t: Translate): string {
  switch (display.kind) {
    case 'available':
      return formatNumber(display.qty)
    case 'deficit':
      return signedTotal(display.qty)
    case 'rupture':
      return t('stock.rupture')
    case 'uncounted':
      return t('stock.notCounted')
  }
}

/** The spoken shelf value, always with its unit. */
export function shelfSpokenOf(display: ShelfDisplay, t: Translate): string {
  switch (display.kind) {
    case 'available':
      return `${formatNumber(display.qty)} ${display.qty === 1 ? t('stock.pieceOne') : t('stock.pieces')}`
    case 'deficit':
      return `${signedTotal(display.qty)} ${t('stock.pieces')}`
    case 'rupture':
      return t('stock.rupture')
    case 'uncounted':
      return t('stock.notCounted')
  }
}

function signedTotal(value: number): string {
  return value < 0 ? `−${formatNumber(Math.abs(value))}` : formatNumber(value)
}
