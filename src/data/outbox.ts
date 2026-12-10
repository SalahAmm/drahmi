import type { OutboxItem } from '@/domain/types'

import { monotonicIso } from './clock'

/** A pending row waiting to reach the cloud; shared by the repository and the catalogue merge. */
export function outboxItem(
  entity: string,
  entityId: string,
  op: 'upsert' | 'delete',
  payload: unknown,
): OutboxItem {
  return {
    id: crypto.randomUUID(),
    entity,
    entityId,
    op,
    payload,
    // Strictly increasing on this device: the coalescer keeps the latest row
    // per entity and must never push a stale state because the clock repeated
    // or stepped backwards (see `clock.ts`).
    createdAt: monotonicIso(),
    attempts: 0,
    lastError: null,
    syncedAt: null,
  }
}
