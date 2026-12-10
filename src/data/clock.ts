/**
 * A monotonic wall clock shared by the outbox and the stock ledger.
 *
 * Two different problems have the same cause: the system clock can return the
 * same millisecond twice, or step backwards after an NTP correction. The outbox
 * coalescer picks the "latest" row by `createdAt`, and the stock ledger decides
 * whether a movement is newer than the last inventory by `createdAt` — with an
 * unstable clock, either could silently pick the wrong order (a stale sale
 * pushed, or a sale counted twice). Stamps are therefore strictly increasing on
 * this device: `Date.now()` normally, one millisecond more when the clock does
 * not advance.
 *
 * The floor is persisted in `localStorage`: after a reload with the system clock
 * stepped back, a sale written before the reload must still sort after the
 * count that preceded it. It is device-local by nature and never synced.
 *
 * This fixes local ordering only. Across the two phones, the order of a count
 * and a sale still rests on their clocks being roughly in sync — the documented
 * limit of a physical count in a distributed ledger.
 */

const CLOCK_KEY = 'drahmi.clock.floor.v1'

function readFloor(): number {
  try {
    const raw = localStorage.getItem(CLOCK_KEY)
    const value = raw == null ? 0 : Number(raw)
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    // Private mode or a locked store: the in-memory floor still holds.
    return 0
  }
}

let lastStamp = readFloor()

function persistFloor(stamp: number): void {
  try {
    localStorage.setItem(CLOCK_KEY, String(stamp))
  } catch {
    // Storage unavailable: ordering falls back to the in-memory floor.
  }
}

function nextStamp(): number {
  const now = Date.now()
  const stamp = now > lastStamp ? now : lastStamp + 1
  // Only persist when the clock had to be corrected: the common path writes
  // nothing, and a normal timestamp always beats any stored floor.
  if (stamp !== now) persistFloor(stamp)
  lastStamp = stamp
  return stamp
}

/** Strictly increasing timestamp in milliseconds. */
export function monotonicNow(): number {
  return nextStamp()
}

/** Strictly increasing ISO timestamp (`2026-12-10T09:30:00.123Z`). */
export function monotonicIso(): string {
  return new Date(nextStamp()).toISOString()
}

/** Test hook: forgets the monotonic floor so a suite starts from a clean clock. */
export function resetMonotonicClock(): void {
  lastStamp = 0
  try {
    localStorage.removeItem(CLOCK_KEY)
  } catch {
    // Nothing to clear.
  }
}
