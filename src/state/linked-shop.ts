import { create } from 'zustand'

import {
  clearLinkedCache,
  fetchLinkedShop,
  fetchLinkedSnapshot,
  readLinkedCache,
  writeLinkedCache,
  type LinkedRange,
  type LinkedShop,
  type LinkedSnapshot,
} from '@/data/linked-shop'

/**
 * The linked shop's read-only view: a separate store on purpose. The main store
 * keeps the owner's shop; nothing here ever reaches IndexedDB or the outbox.
 */
interface LinkedShopState {
  link: LinkedShop | null
  snapshot: LinkedSnapshot | null
  loading: boolean
  /** The last refresh failed but a cached snapshot is on screen. */
  stale: boolean
  /** There is nothing to show and the last read failed. */
  error: boolean
  /** Discovery ran at least once (a failed one only hides the tab). */
  discovered: boolean
  loadLink: () => Promise<void>
  refresh: (range: LinkedRange) => Promise<void>
  reset: () => void
}

/**
 * Request counter: the screen changes period faster than the cloud answers.
 * Numbering each read lets a late answer be dropped instead of overwriting the
 * window the owner asked for last. Module-level on purpose: the sequence must
 * survive re-renders and belongs to the store instance, not to a component.
 */
let refreshSequence = 0

export const useLinkedShopStore = create<LinkedShopState>()((set, get) => ({
  link: null,
  snapshot: null,
  loading: false,
  stale: false,
  error: false,
  discovered: false,

  loadLink: async () => {
    const cached = readLinkedCache()
    if (cached) {
      set({ link: cached.link, snapshot: cached.snapshot, discovered: true })
    }

    const lookup = await fetchLinkedShop().catch(() => ({ status: 'error' as const }))

    if (lookup.status === 'none') {
      // The link row is gone (revoked or never existed): the tab must disappear,
      // and its cached tickets must not outlive it.
      clearLinkedCache()
      set({
        link: null,
        snapshot: null,
        discovered: true,
        loading: false,
        stale: false,
        error: false,
      })
      return
    }

    if (lookup.status === 'error') {
      // No session, migration missing or network down: keep the cached tab.
      set({ discovered: true })
      return
    }

    const shop = lookup.shop
    // A different linked shop invalidates the cached tickets of the old one.
    const changed = get().link?.id !== shop.id
    set({
      link: shop,
      discovered: true,
      error: false,
      ...(changed ? { snapshot: null, stale: false } : {}),
    })

    // Keep the cached label/shop name in sync without touching the tickets.
    const snapshot = get().snapshot
    if (snapshot) writeLinkedCache(shop, snapshot)
  },

  refresh: async (range) => {
    const link = get().link
    if (!link) return

    // Never drop a request because another one is in flight: changing period
    // during a load is a normal gesture. The newest request wins instead.
    const requestId = (refreshSequence += 1)
    set({ loading: true })
    const snapshot = await fetchLinkedSnapshot(link.id, range).catch(() => null)

    // A newer refresh owns the screen now: this answer is stale, keep it out.
    if (requestId !== refreshSequence) return
    // The link changed (revoked or replaced) while reading: never restore the
    // old shop's tickets, even though no newer read superseded this one.
    if (get().link?.id !== link.id) {
      set({ loading: false })
      return
    }

    if (snapshot) {
      writeLinkedCache(link, snapshot)
      set({ snapshot, loading: false, stale: false, error: false })
      return
    }

    // Offline or cloud hiccup: keep showing the last known tickets, flagged.
    // The cache belongs to a shop: never show another shop's window.
    const cached = readLinkedCache()
    const keep = get().snapshot ?? (cached && cached.link.id === link.id ? cached.snapshot : null)
    set({ loading: false, stale: keep !== null, error: keep === null, snapshot: keep })
  },

  reset: () => {
    clearLinkedCache()
    set({
      link: null,
      snapshot: null,
      loading: false,
      stale: false,
      error: false,
      discovered: false,
    })
  },
}))
