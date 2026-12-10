import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearStockSource,
  readStockSource,
  rememberStockSource,
  STOCK_SOURCE_KEY,
} from './stock-source'

/**
 * `readStockSource` is the device's memory of the last reserve picked. It is a
 * UI convenience, never shop data: a fresh device must start on Stock 1 for
 * both roles (the linked-shop employee included), and a tap must be remembered
 * locally without ever reaching the outbox or the cloud.
 */

beforeEach(() => {
  localStorage.clear()
})

describe('stock source memory', () => {
  it('defaults to Stock 1 on a fresh device', () => {
    expect(readStockSource()).toBe('stock1')
    // Reading writes nothing: a fresh device stays unset until a deliberate tap.
    expect(localStorage.getItem(STOCK_SOURCE_KEY)).toBeNull()
  })

  it('remembers the reserve the operator picked', () => {
    rememberStockSource('stock2')
    expect(readStockSource()).toBe('stock2')
    rememberStockSource('stock1')
    expect(readStockSource()).toBe('stock1')
  })

  it('ignores a corrupted or unknown stored value', () => {
    localStorage.setItem(STOCK_SOURCE_KEY, 'stock3')
    expect(readStockSource()).toBe('stock1')
    localStorage.setItem(STOCK_SOURCE_KEY, 'nonsense')
    expect(readStockSource()).toBe('stock1')
  })

  it('forgets the pick on a deliberate reset', () => {
    rememberStockSource('stock2')
    clearStockSource()
    expect(readStockSource()).toBe('stock1')
  })
})
