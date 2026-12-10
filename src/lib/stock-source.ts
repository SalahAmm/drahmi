import { isStockId } from '@/domain/stock'
import type { StockId } from '@/domain/types'
import { isVendeur } from '@/lib/role'

/**
 * The reserve the operator picked last, remembered on this device only.
 *
 * The two reserves are physically shared by the two shops, but each counter
 * keeps its own habit: the owner starts on Stock 1, the linked shop's employee
 * on Stock 2. `localStorage` is deliberate — this is a per-phone convenience,
 * not shop data, and it must never reach the outbox or the cloud.
 *
 * Shared by the sale sheet and the Journal's size exchange, so both flows start
 * from the same choice without duplicating the storage key.
 */

export const STOCK_SOURCE_KEY = 'drahmi.stock.source.v1'

export function readStockSource(): StockId {
  try {
    const stored = localStorage.getItem(STOCK_SOURCE_KEY)
    if (isStockId(stored)) return stored
  } catch {
    // Private mode or a locked store: the role default is still correct.
  }
  return isVendeur() ? 'stock2' : 'stock1'
}

export function rememberStockSource(stockId: StockId): void {
  try {
    localStorage.setItem(STOCK_SOURCE_KEY, stockId)
  } catch {
    // The sale itself must never fail because a preference could not be saved.
  }
}

/** The operator asked for a full reset: the remembered reserve goes too. */
export function clearStockSource(): void {
  try {
    localStorage.removeItem(STOCK_SOURCE_KEY)
  } catch {
    // Storage unavailable: nothing to clear.
  }
}
