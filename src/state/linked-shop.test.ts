import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LinkedRange, LinkedSnapshot } from '@/data/linked-shop'

const data = vi.hoisted(() => ({
  fetchLinkedShop: vi.fn(),
  fetchLinkedSnapshot: vi.fn(),
  readLinkedCache: vi.fn(),
  writeLinkedCache: vi.fn(),
  clearLinkedCache: vi.fn(),
}))

vi.mock('@/data/linked-shop', () => data)

import { useLinkedShopStore } from './linked-shop'

const SHOP_ID = '0b8e1f2a-1111-4111-8111-111111111111'
const LINK = { id: SHOP_ID, label: '', shopName: 'Magasin 2' }

function snapshot(from: string, to = from): LinkedSnapshot {
  return {
    from,
    to,
    sales: [],
    lines: [],
    payments: [],
    fetchedAt: `${from}T12:00:00.000Z`,
  }
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((inner) => {
    resolve = inner
  })
  return { promise, resolve }
}

function range(from: string, to = from): LinkedRange {
  return { from, to }
}

beforeEach(() => {
  vi.clearAllMocks()
  data.readLinkedCache.mockReturnValue(null)
  useLinkedShopStore.setState({
    link: LINK,
    snapshot: null,
    loading: false,
    stale: false,
    error: false,
    discovered: true,
  })
})

describe('linked shop store — refresh ordering', () => {
  it('lets the last requested window win over a late answer', async () => {
    const older = deferred<LinkedSnapshot | null>()
    const newer = deferred<LinkedSnapshot | null>()
    data.fetchLinkedSnapshot.mockImplementation((_id: string, requested: LinkedRange) =>
      requested.from === '2026-02-01' ? older.promise : newer.promise,
    )

    // Two period changes faster than the cloud answers: both are sent, neither
    // is dropped because the other is in flight.
    const olderRequest = useLinkedShopStore.getState().refresh(range('2026-02-01'))
    const newerRequest = useLinkedShopStore.getState().refresh(range('2026-02-02'))

    newer.resolve(snapshot('2026-02-02'))
    await newerRequest

    expect(useLinkedShopStore.getState().snapshot?.from).toBe('2026-02-02')
    expect(useLinkedShopStore.getState().loading).toBe(false)
    expect(data.writeLinkedCache).toHaveBeenCalledTimes(1)

    // The old request finally answers: it must not replace the shown window.
    older.resolve(snapshot('2026-02-01'))
    await olderRequest

    expect(useLinkedShopStore.getState().snapshot?.from).toBe('2026-02-02')
    expect(useLinkedShopStore.getState().loading).toBe(false)
    expect(data.writeLinkedCache).toHaveBeenCalledTimes(1)
  })

  it('keeps the previous window when the refresh fails, flagged stale', async () => {
    useLinkedShopStore.setState({ snapshot: snapshot('2026-02-01') })
    data.fetchLinkedSnapshot.mockResolvedValue(null)

    await useLinkedShopStore.getState().refresh(range('2026-02-02'))

    const state = useLinkedShopStore.getState()
    expect(state.snapshot?.from).toBe('2026-02-01')
    expect(state.stale).toBe(true)
    expect(state.error).toBe(false)
    expect(state.loading).toBe(false)
  })

  it('never restores another shop’s tickets after the link changed', async () => {
    const request = deferred<LinkedSnapshot | null>()
    data.fetchLinkedSnapshot.mockReturnValue(request.promise)

    const pending = useLinkedShopStore.getState().refresh(range('2026-02-01'))
    // The owner unlinks (or the link is replaced) while the read is in flight.
    useLinkedShopStore.getState().reset()

    request.resolve(snapshot('2026-02-01'))
    await pending

    expect(useLinkedShopStore.getState().snapshot).toBeNull()
    expect(useLinkedShopStore.getState().loading).toBe(false)
    expect(data.writeLinkedCache).not.toHaveBeenCalled()
  })
})
