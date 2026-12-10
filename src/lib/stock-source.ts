import { isStockId } from '@/domain/stock'
import type { StockId } from '@/domain/types'

/**
 * The stock the operator picked last, remembered on this device only.
 *
 * The choice is **always the seller's**, on every sale: the two stocks are
 * shared by both shops and nothing forces one of them by role. This module only
 * remembers the last pick so a normal sale stays quick; a fresh device starts
 * on Stock 1, and the picker is visible and changeable on every sale.
 *
 * `localStorage` is deliberate — a per-phone convenience, never shop data, never
 * the outbox, never the cloud.
 */

export const STOCK_SOURCE_KEY = 'drahmi.stock.source.v1'

export function readStockSource(): StockId {
  try {
    const stored = localStorage.getItem(STOCK_SOURCE_KEY)
    if (isStockId(stored)) return stored
  } catch {
    // Private mode or a locked store: fall back to the first stock.
  }
  return 'stock1'
}

export function rememberStockSource(stockId: StockId): void {
  try {
    localStorage.setItem(STOCK_SOURCE_KEY, stockId)
  } catch {
    // The sale itself must never fail because a preference could not be saved.
  }
}

/** The operator asked for a full reset: the remembered stock goes too. */
export function clearStockSource(): void {
  try {
    localStorage.removeItem(STOCK_SOURCE_KEY)
  } catch {
    // Storage unavailable: nothing to clear.
  }
}
