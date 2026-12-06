import type { OutboxItem } from '@/domain/types'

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
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
    syncedAt: null,
  }
}
