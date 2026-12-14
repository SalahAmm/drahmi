import { resolveCategories } from '@/domain/categories'
import { optionsOfRow } from '@/domain/options'
import { isStockId } from '@/domain/stock'
import type {
  CancelKind,
  Category,
  Closing,
  Movement,
  OutboxItem,
  Payment,
  Product,
  Sale,
  SaleLine,
  Settings,
  StockMovement,
  Variant,
} from '@/domain/types'

/** Bounded client wait: a dead network must never freeze the UI. */
const REQUEST_TIMEOUT_MS = 12_000

/** Exported for the read-only linked-shop client (same timeout policy). */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export const DEV_PIN = '123456'

/**
 * Thrown by `SupabaseAdapter.verifyPin` when the request never reached the
 * cloud (fetch rejected: offline, airplane mode, DNS down). It deliberately
 * carries no verdict: the store must fall back to the local verifier and never
 * treat "network failure" as "PIN accepted".
 */
export class OfflineUnlockError extends Error {
  readonly code = 'offline'

  constructor() {
    super('Vérification du code impossible hors ligne')
    this.name = 'OfflineUnlockError'
  }
}

export function isOfflineUnlockError(error: unknown): error is OfflineUnlockError {
  if (error instanceof OfflineUnlockError) return true
  return error instanceof Error && error.name === 'OfflineUnlockError'
}

/** One outbox row that could not reach the cloud during this push. */
export interface PushFailure {
  id: string
  error: string
}

/**
 * Per-item outcome of a push. `syncedIds` may be marked as done immediately;
 * `failures` keep `syncedAt = null` so a later refresh/online event retries
 * them. A failure never aborts the rest of the batch.
 */
export interface PushResult {
  syncedIds: string[]
  failures: PushFailure[]
}

export type ChangePinReason =
  | 'invalid_code'
  | 'invalid_new_code'
  | 'unchanged'
  | 'rate_limited'
  | 'no_linked_shop'
  | 'offline'
  | 'cloud_required'
  | 'server_error'

export type ChangePinResult = { ok: true } | { ok: false; reason: ChangePinReason }

/**
 * Tri-state outcome of a cloud PIN check:
 * - `accepted`: the cloud proved the code and returned a usable session.
 * - `rejected`: the cloud made a decision (invalid code, rate limited).
 * - `unavailable`: the cloud gave no verdict (network, timeout, 5xx/408, a 200
 *   without a usable session, or a refusal that says nothing about the code).
 *
 * The distinction matters on the device: only `rejected` may be counted as a
 * failed attempt or invalidate the on-device verifier. A boolean cannot say
 * "we could not ask".
 */
export type PinVerdict = 'accepted' | 'rejected' | 'unavailable'

export interface BackendAdapter {
  kind: 'local' | 'supabase'
  label: string
  verifyPin(pin: string): Promise<boolean>
  /**
   * Optional tri-state variant of `verifyPin`. The store falls back to the
   * boolean when an adapter omits it (`LocalDevAdapter` does), where `false`
   * is a rejection and an `OfflineUnlockError` means "no answer".
   */
  verifyPinDetail?(pin: string): Promise<PinVerdict>
  changePin(currentPin: string, newPin: string): Promise<ChangePinResult>
  /**
   * Changes the PIN of the linked shop's employee. Optional on purpose: the
   * owner's shop is the only target of most adapters (and of every existing
   * test double), and a missing implementation must not break them.
   * `currentPin` is always the owner's code; `newPin` the employee's.
   */
  changeLinkedPin?(currentPin: string, newPin: string): Promise<ChangePinResult>
  pushOutbox(items: OutboxItem[]): Promise<PushResult>
  fetchAll(): Promise<RemoteSnapshot | null>
}

export interface RemoteSnapshot {
  settings: Settings
  products: Product[]
  variants: Variant[]
  sales: Sale[]
  lines: SaleLine[]
  payments: Payment[]
  movements: Movement[]
  closings: Closing[]
  /**
   * The shop's own stock ledger. The linked shop's rows are never part of this
   * snapshot: the owner reads them through the separate `linkedStock` mirror.
   */
  stockMovements: StockMovement[]
}

export interface RemoteSession {
  access_token: string
  refresh_token: string
  expires_at: number
  user: { id: string }
}

const SESSION_KEY = 'drahmi.supabase.session'

function readSession(): RemoteSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RemoteSession>
    if (!parsed.access_token || !parsed.refresh_token || !parsed.expires_at || !parsed.user?.id) {
      return null
    }
    return parsed as RemoteSession
  } catch {
    return null
  }
}

function writeSession(session: RemoteSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    // private mode: session stays in memory for this tab only
  }
}

export class LocalDevAdapter implements BackendAdapter {
  kind = 'local' as const
  label = 'Local'

  async verifyPin(pin: string): Promise<boolean> {
    return pin === DEV_PIN
  }

  async changePin(): Promise<ChangePinResult> {
    return { ok: false, reason: 'cloud_required' }
  }

  async changeLinkedPin(): Promise<ChangePinResult> {
    // The local demo shop has no second, cloud-held account to target.
    return { ok: false, reason: 'cloud_required' }
  }

  async pushOutbox(items: OutboxItem[]): Promise<PushResult> {
    // Local mode keeps everything in IndexedDB; the outbox is drained instantly.
    return { syncedIds: items.map((item) => item.id), failures: [] }
  }

  async fetchAll(): Promise<RemoteSnapshot | null> {
    return null
  }
}

export type RemoteRow = Record<string, unknown>
const TABLES = {
  product: 'products',
  variant: 'variants',
  stock_movement: 'stock_movements',
  sale: 'sales',
  sale_line: 'sale_lines',
  payment: 'sale_payments',
  movement: 'cash_movements',
  closing: 'day_closings',
} as const

type Entity = keyof typeof TABLES | 'settings'

/**
 * Parents before children (FK graph). Numbers are spaced by ten so a future
 * entity can be inserted between two existing ones without renumbering the
 * whole order and breaking an offline queue's relative ordering.
 */
const PUSH_ORDER: Record<Entity, number> = {
  settings: 0,
  product: 10,
  variant: 20,
  stock_movement: 25,
  sale: 30,
  sale_line: 40,
  payment: 50,
  movement: 60,
  closing: 70,
}

/** PostgREST's default `max-rows`; paging above it would silently truncate. */
const PAGE_SIZE = 1000
/** Safety net: one shop never reaches 100 pages per table (100k rows). */
const MAX_PAGES = 100

/**
 * One coalesced outbox row, with every outbox id it supersedes: a superseded row
 * is acknowledged together with the state that replaced it.
 */
interface PushEntry {
  item: OutboxItem
  groupIds: string[]
}

/**
 * A colour multiplies the variants of one model (6 sizes × 8 shades = 48 rows).
 * Pushing one HTTP request per row keeps the app in the background longer than
 * iOS allows and leaves the cloud catalogue half-synced (SPEC §8 P1, R-MAJ-6):
 * writes of the same entity are sent as one JSON array, 200 rows at most.
 */
const PUSH_BATCH_SIZE = 200

function isKnownEntity(entity: Entity): boolean {
  return entity === 'settings' || entity in TABLES
}

/**
 * Keeps only the latest row per `entity:entityId` (create→cancel offline) and
 * sorts parents before children so the FK graph is pushed bottom-up. Exported
 * for the sync tests.
 */
export function coalesceOutboxItems(items: OutboxItem[]): OutboxItem[] {
  const latest = new Map<string, OutboxItem>()
  for (const item of items) {
    const key = `${item.entity}:${item.entityId}`
    const current = latest.get(key)
    if (!current || current.createdAt.localeCompare(item.createdAt) <= 0) {
      latest.set(key, item)
    }
  }
  return [...latest.values()].sort(
    (a, b) =>
      (PUSH_ORDER[a.entity as Entity] ?? 99) - (PUSH_ORDER[b.entity as Entity] ?? 99) ||
      a.createdAt.localeCompare(b.createdAt),
  )
}

function withShop(shopId: string, row: RemoteRow): RemoteRow {
  return { ...row, shop_id: shopId }
}

function serialize(entity: Entity, payload: unknown, shopId: string): RemoteRow {
  const value = payload as Record<string, unknown>

  switch (entity) {
    case 'product':
      return withShop(shopId, {
        id: value.id,
        name_fr: value.nameFr,
        name_ar: value.nameAr,
        family: value.family,
        emblem: value.emblem,
        pinned: value.pinned,
        sort_order: value.sortOrder,
        created_at: value.createdAt,
        updated_at: value.updatedAt,
      })
    case 'variant': {
      const row = withShop(shopId, {
        id: value.id,
        product_id: value.productId,
        size_label: value.sizeLabel,
        sell_price_da: value.sellPriceDa,
        cost_price_da: value.costPriceDa,
        availability: value.availability,
        is_default: value.isDefault,
        sort_order: value.sortOrder,
        updated_at: value.updatedAt,
      })
      // Tri-état : une clé absente sur l'enregistrement source = article jamais
      // coloré (ou ancienne version de l'app qui rejoue sa file), on n'envoie pas
      // les colonnes. Une clé présente, même `null`, part : « j'ai retiré la
      // couleur » doit atteindre le cloud et ne pas être réanimé par un upsert.
      if ('optionFamily' in value) {
        row.option_family = value.optionFamily ?? null
        row.option_family_ar = value.optionFamilyAr ?? null
        row.option_label = value.optionLabel ?? null
        row.option_label_ar = value.optionLabelAr ?? null
        row.option_hex = value.optionHex ?? null
      }
      return row
    }
    // The stock ledger carries quantities only — never a price, a cost or an
    // amount. The table has no monetary column (migration 007), which is what
    // makes the owner's read-only cross-shop policy safe (ADR 0011).
    // `updated_at` is omitted on purpose: the DB trigger owns it.
    case 'stock_movement': {
      const row = withShop(shopId, {
        id: value.id,
        stock_id: value.stockId,
        variant_id: value.variantId,
        delta_qty: value.deltaQty,
        kind: value.kind,
        active: value.active,
        deactivated_by: value.deactivatedBy ?? null,
        sale_id: value.saleId,
        sale_line_id: value.saleLineId,
        to_stock_id: value.toStockId,
        note: value.note,
        business_date: value.businessDate,
        created_at: value.createdAt,
      })
      // `count_scope` only exists after migration 009 (ADR 0014): send it only
      // when the row carries one, so a lagging base never blocks everyday sync.
      if (value.countScope != null) row.count_scope = value.countScope
      return row
    }
    case 'sale': {
      const row = withShop(shopId, {
        id: value.id,
        created_at: value.createdAt,
        business_date: value.businessDate,
        client_name: value.clientName,
        client_phone: value.clientPhone,
        note: value.note,
        order_state: value.orderState,
        delivery_date: value.deliveryDate,
        canceled_at: value.canceledAt,
        cancel_reason: value.cancelReason,
        updated_at: value.updatedAt,
      })
      // `cancel_kind` only exists after migration 002. Only a deletion by
      // mistake needs the column: a normal sale and a classic refund keep the
      // historical payload, so a lagging migration never blocks everyday sync.
      if (value.cancelKind === 'mistake') row.cancel_kind = 'mistake'
      return row
    }
    case 'sale_line': {
      const row = withShop(shopId, {
        id: value.id,
        sale_id: value.saleId,
        product_id: value.productId,
        variant_id: value.variantId,
        name_fr: value.nameFr,
        name_ar: value.nameAr,
        emblem: value.emblem,
        size_label: value.sizeLabel,
        unit_price_da: value.unitPriceDa,
        discount_da: value.discountDa,
        cost_da: value.costDa,
        qty: value.qty,
      })
      // Legacy lines have no category snapshot: omitting the column keeps the
      // cloud value on an upsert instead of erasing it with null.
      if (value.categoryId != null) row.category_id = value.categoryId
      // ADR 0014 (migration 009): per-sale nature + line note, sent only when
      // present — a lagging base keeps the historical payload untouched.
      if (value.saleNature != null) row.sale_nature = value.saleNature
      if (value.lineNote != null) row.line_note = value.lineNote
      // Même tri-état que la variante : une ligne d'avant V4 n'envoie aucune
      // colonne de couleur ; une ligne colorée — ou une couleur retirée — envoie
      // les cinq, `null` compris (SPEC §4.1).
      if ('optionFamily' in value) {
        row.option_family = value.optionFamily ?? null
        row.option_family_ar = value.optionFamilyAr ?? null
        row.option_label = value.optionLabel ?? null
        row.option_label_ar = value.optionLabelAr ?? null
        row.option_hex = value.optionHex ?? null
      }
      return row
    }
    case 'payment':
      return withShop(shopId, {
        id: value.id,
        sale_id: value.saleId,
        amount_da: value.amountDa,
        paid_at: value.paidAt,
        business_date: value.businessDate,
        kind: value.kind,
        note: value.note,
      })
    case 'movement':
      return withShop(shopId, {
        id: value.id,
        category: value.category,
        amount_da: value.amountDa,
        note: value.note,
        sale_id: value.saleId,
        margin_delta_da: value.marginDeltaDa,
        created_at: value.createdAt,
        business_date: value.businessDate,
      })
    case 'closing':
      return withShop(shopId, {
        id: value.id,
        business_date: value.businessDate,
        counted_da: value.countedDa,
        expected_da: value.expectedDa,
        ecart_da: value.ecartDa,
        note: value.note,
        created_at: value.createdAt,
      })
    case 'settings': {
      const row: RemoteRow = {
        shop_id: shopId,
        shop_name: value.shopName,
        language: value.language,
        theme: value.theme,
        currency: value.currency,
        day_start_hour: value.dayStartHour,
        float_da: value.floatDa,
        onboarded: value.onboarded,
      }
      const categories = Array.isArray(value.categories)
        ? (value.categories as Category[])
        : undefined
      // Send the list whenever this device has one: a deleted custom category
      // must reach the cloud as the default list, otherwise a restore would
      // bring it back. A legacy settings object with no list omits the column,
      // so an old device never erases the cloud's categories.
      if (categories) row.categories = categories
      return row
    }
  }
}

function toNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : Number(value ?? fallback)
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/**
 * The stored kind is only trusted when the row is consistent: a live sale has
 * no kind, and a refund movement proves the cancellation was a return. An old
 * app version can leave a stale `mistake` behind after a restore; normalising
 * here keeps a refund from ever being read as a data-entry mistake.
 */
function cancelKindOf(row: RemoteRow, refundedSaleIds: Set<string>): CancelKind | null {
  if (row.canceled_at == null) return null
  if (refundedSaleIds.has(String(row.id))) return 'refund'
  if (row.cancel_kind === 'mistake') return 'mistake'
  if (row.cancel_kind === 'refund') return 'refund'
  return null
}

/**
 * Row mappers shared by the full snapshot read and by the read-only
 * linked-shop read. Exported so both paths produce exactly the same domain
 * objects — a second copy of this mapping would drift.
 */
export function toSale(row: RemoteRow, refundedSaleIds: Set<string> = new Set()): Sale {
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    businessDate: String(row.business_date),
    clientName: toStringOrNull(row.client_name),
    clientPhone: toStringOrNull(row.client_phone),
    note: toStringOrNull(row.note),
    orderState: (row.order_state as Sale['orderState']) ?? null,
    deliveryDate: toStringOrNull(row.delivery_date),
    canceledAt: toStringOrNull(row.canceled_at),
    cancelReason: toStringOrNull(row.cancel_reason),
    cancelKind: cancelKindOf(row, refundedSaleIds),
    updatedAt: String(row.updated_at ?? row.created_at),
  }
}

export function toSaleLine(row: RemoteRow): SaleLine {
  return {
    id: String(row.id),
    saleId: String(row.sale_id),
    productId: toStringOrNull(row.product_id),
    variantId: toStringOrNull(row.variant_id),
    nameFr: String(row.name_fr),
    nameAr: String(row.name_ar),
    emblem: row.emblem as SaleLine['emblem'],
    sizeLabel: String(row.size_label ?? ''),
    unitPriceDa: toNumber(row.unit_price_da),
    discountDa: toNumber(row.discount_da),
    costDa: row.cost_da == null ? null : toNumber(row.cost_da),
    qty: Math.max(1, toNumber(row.qty, 1)),
    categoryId: toStringOrNull(row.category_id),
    // ADR 0014: absent column (base < 009) stays absent — never invented.
    ...(row.sale_nature === 'stock' || row.sale_nature === 'commande'
      ? { saleNature: row.sale_nature }
      : {}),
    ...(row.line_note != null ? { lineNote: toStringOrNull(row.line_note) } : {}),
    // Aucune clé posée quand la colonne est absente de la réponse (base 007) :
    // voir `optionsOfRow`. Poser `null` effacerait la nuance locale.
    ...optionsOfRow(row),
  }
}

/**
 * A cloud `variants` row. Exported for the sync tests and for the linked-shop
 * catalogue mirror so every reader of a variant row produces the same domain
 * object (a second hand-written copy would silently drop the optional colour
 * fields).
 */
export function toVariant(row: RemoteRow): Variant {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    sizeLabel: String(row.size_label),
    sellPriceDa: toNumber(row.sell_price_da),
    costPriceDa: row.cost_price_da == null ? null : toNumber(row.cost_price_da),
    availability: row.availability === 'commande' ? 'commande' : 'stock',
    isDefault: Boolean(row.is_default),
    sortOrder: toNumber(row.sort_order),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
    ...optionsOfRow(row),
  }
}

export function toPayment(row: RemoteRow): Payment {
  return {
    id: String(row.id),
    saleId: String(row.sale_id),
    amountDa: toNumber(row.amount_da),
    paidAt: String(row.paid_at),
    businessDate: String(row.business_date),
    kind: row.kind as Payment['kind'],
    note: toStringOrNull(row.note),
  }
}

/**
 * A stock ledger row. Shared by the full snapshot read and by the read-only
 * linked-shop mirror so both paths produce exactly the same domain object.
 * Neither path may ever receive an amount: the table has no monetary column.
 */
export function toStockMovement(row: RemoteRow): StockMovement {
  const kind = row.kind
  const stockId = row.stock_id
  const toStockId = row.to_stock_id
  return {
    id: String(row.id),
    stockId: isStockId(stockId) ? stockId : 'stock1',
    variantId: String(row.variant_id),
    deltaQty: Math.trunc(toNumber(row.delta_qty)),
    kind:
      kind === 'vente' ||
      kind === 'commande' ||
      kind === 'reception' ||
      kind === 'inventaire' ||
      kind === 'transfert'
        ? kind
        : 'inventaire',
    // A legacy row without the column is an active one.
    active: row.active == null ? true : Boolean(row.active),
    deactivatedBy:
      row.deactivated_by === 'cancel' ||
      row.deactivated_by === 'exchange' ||
      row.deactivated_by === 'delivered'
        ? row.deactivated_by
        : null,
    saleId: toStringOrNull(row.sale_id),
    saleLineId: toStringOrNull(row.sale_line_id),
    toStockId: isStockId(toStockId) ? toStockId : null,
    note: toStringOrNull(row.note),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    businessDate: String(row.business_date ?? ''),
    // ADR 0014: absent on pre-009 rows — the scope then follows the variant's
    // historical nature (see domain/stock-view.ts).
    ...(row.count_scope === 'shelf' || row.count_scope === 'orders'
      ? { countScope: row.count_scope }
      : {}),
  }
}

/**
 * The shop's cloud session, refreshed when it is about to expire. Shared by the
 * sync adapter and by the read-only linked-shop client: both must use the same
 * tokens and the same storage key, or one of them would read the shop under a
 * stale identity.
 */
export async function getSession(url: string): Promise<RemoteSession | null> {
  const current = readSession()
  if (!current) return null
  if (current.expires_at * 1000 > Date.now() + 60_000) return current

  try {
    const response = await fetchWithTimeout(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: current.refresh_token }),
    })
    if (!response.ok) return null
    const data = (await response.json()) as {
      access_token?: string
      refresh_token?: string
      expires_at?: number
      expires_in?: number
      user?: { id?: string }
    }
    if (!data.access_token || !data.refresh_token || !data.user?.id) return null
    const next: RemoteSession = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
      user: { id: data.user.id },
    }
    writeSession(next)
    return next
  } catch {
    return null
  }
}

export class SupabaseAdapter implements BackendAdapter {
  kind = 'supabase' as const
  label = 'Supabase'
  private readonly url: string

  constructor(url: string) {
    this.url = url
  }

  /**
   * Posts the PIN and maps the cloud's answer to a verdict:
   * - 200 with a usable session → `accepted` (the session is stored);
   * - 401 (invalid_code) or 429 (rate_limited) → `rejected`, a real decision;
   * - anything else → `unavailable`: network failure, timeout, 5xx/408, a 200
   *   without a usable session, and the refusals that say nothing about the
   *   code (400/405/413/415 from a broken client or proxy).
   */
  private async requestPin(pin: string): Promise<PinVerdict> {
    let response: Response
    try {
      response = await fetchWithTimeout('/api/verify-pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin }),
      })
    } catch {
      // The request never reached the cloud.
      return 'unavailable'
    }

    if (!response.ok) {
      // 401/429 are the cloud judging the attempt (a rate limit must not be
      // bypassed offline). A degraded cloud (5xx/408) and every other refusal
      // (400/405/413/415) mean no verdict on the PIN: never a failed attempt.
      if (response.status === 401 || response.status === 429) return 'rejected'
      return 'unavailable'
    }

    let data: (Partial<RemoteSession> & { ok?: boolean }) | null = null
    try {
      data = (await response.json()) as Partial<RemoteSession> & { ok?: boolean }
    } catch {
      data = null
    }
    if (!data?.access_token || !data.refresh_token || !data.user?.id) {
      // A 200 without a usable session means the auth proxy is broken, not
      // that the PIN is wrong.
      return 'unavailable'
    }
    writeSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
      user: { id: data.user.id },
    })
    return 'accepted'
  }

  async verifyPin(pin: string): Promise<boolean> {
    const verdict = await this.requestPin(pin)
    // Historical boolean contract: "no verdict" keeps throwing the typed
    // offline error the local-verifier fallback understands. Never accept the
    // PIN here: the store checks the local verifier and enforces the lockout.
    if (verdict === 'unavailable') throw new OfflineUnlockError()
    return verdict === 'accepted'
  }

  /**
   * Tri-state variant of `verifyPin`, used when the on-device verifier refuses
   * a code: the store must tell "the cloud refused" apart from "the cloud never
   * answered", because only the former may be counted as a failed attempt.
   *
   * Shares `requestPin` with `verifyPin`, so both always agree; the
   * `OfflineUnlockError` thrown by the boolean method is translated back into
   * the `unavailable` verdict instead of escaping.
   */
  async verifyPinDetail(pin: string): Promise<PinVerdict> {
    try {
      return (await this.verifyPin(pin)) ? 'accepted' : 'rejected'
    } catch {
      // Fail closed: never treat an adapter failure as an accepted PIN.
      return 'unavailable'
    }
  }

  /**
   * Posts a PIN change and maps the server's answer to a typed reason. Both
   * endpoints share the same contract (generic `{ok:false,error}` bodies); only
   * `/api/change-linked-pin` can answer `no_linked_shop`, which is harmless for
   * the owner endpoint because it never emits that error.
   */
  private async requestChangePin(
    path: '/api/change-pin' | '/api/change-linked-pin',
    currentPin: string,
    newPin: string,
  ): Promise<ChangePinResult> {
    let response: Response
    try {
      response = await fetchWithTimeout(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPin, newPin }),
      })
    } catch {
      return { ok: false, reason: 'offline' }
    }

    if (response.ok) return { ok: true }
    let reason: ChangePinReason = 'server_error'
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error === 'invalid_code') reason = 'invalid_code'
      else if (body.error === 'invalid_new_code') reason = 'invalid_new_code'
      else if (body.error === 'rate_limited') reason = 'rate_limited'
      else if (body.error === 'unchanged') reason = 'unchanged'
      else if (body.error === 'no_linked_shop') reason = 'no_linked_shop'
    } catch {
      // keep generic
    }
    return { ok: false, reason }
  }

  async changePin(currentPin: string, newPin: string): Promise<ChangePinResult> {
    return this.requestChangePin('/api/change-pin', currentPin, newPin)
  }

  /** Owner-initiated change of the linked shop's employee code. */
  async changeLinkedPin(currentPin: string, newPin: string): Promise<ChangePinResult> {
    return this.requestChangePin('/api/change-linked-pin', currentPin, newPin)
  }

  private session(): Promise<RemoteSession | null> {
    return getSession(this.url)
  }

  private async request(
    path: string,
    init: RequestInit,
    session: RemoteSession,
  ): Promise<Response> {
    return fetchWithTimeout(`${this.url}${path}`, {
      ...init,
      headers: {
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
        prefer: 'resolution=merge-duplicates,return=minimal',
        ...(init.headers ?? {}),
      },
    })
  }

  async pushOutbox(items: OutboxItem[]): Promise<PushResult> {
    const result: PushResult = { syncedIds: [], failures: [] }
    if (items.length === 0) return result

    // Parents must reach Postgres before their children (FK constraints), and
    // only the latest state of each row may be pushed (create→cancel offline).
    const ordered = coalesceOutboxItems(items)
    const idsByKey = new Map<string, string[]>()
    for (const item of items) {
      const key = `${item.entity}:${item.entityId}`
      const ids = idsByKey.get(key) ?? []
      ids.push(item.id)
      idsByKey.set(key, ids)
    }

    const session = await this.session().catch(() => null)
    if (!session) {
      result.failures = items.map((item) => ({
        id: item.id,
        error: 'Session cloud introuvable',
      }))
      return result
    }

    const entries: PushEntry[] = ordered.map((item) => ({
      item,
      groupIds: idsByKey.get(`${item.entity}:${item.entityId}`) ?? [item.id],
    }))

    // R-MAJ-6 — batch the writes of one entity into a single array POST
    // (`on_conflict=id`), 200 rows per request. Deletes and the settings row
    // (keyed by `shop_id`) keep the row-by-row path; a 400 or 409 refusal is
    // replayed row by row so one bad row never hides the others' success.
    let pendingEntity: Entity | null = null
    let pending: PushEntry[] = []
    const flush = async (): Promise<void> => {
      const entity = pendingEntity
      const members = pending
      pendingEntity = null
      pending = []
      if (entity && members.length > 0) await this.pushBatch(entity, members, session, result)
    }

    for (const entry of entries) {
      const entity = entry.item.entity as Entity
      if (!isKnownEntity(entity) || entity === 'settings' || entry.item.op === 'delete') {
        await flush()
        await this.pushEntry(entry, session, result)
        continue
      }
      if (pendingEntity !== null && pendingEntity !== entity) await flush()
      pendingEntity = entity
      pending.push(entry)
      if (pending.length >= PUSH_BATCH_SIZE) await flush()
    }
    await flush()
    return result
  }

  /** Pushes one row and reports its outcome, keeping superseded ids in phase. */
  private async pushEntry(
    entry: PushEntry,
    session: RemoteSession,
    result: PushResult,
  ): Promise<void> {
    try {
      await this.pushItem(entry.item, session)
      result.syncedIds.push(...entry.groupIds)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Envoi impossible'
      for (const id of entry.groupIds) result.failures.push({ id, error: message })
    }
  }

  /** One array POST for every upsert of the same entity (≤ 200 rows). */
  private async pushBatch(
    entity: Entity,
    members: PushEntry[],
    session: RemoteSession,
    result: PushResult,
  ): Promise<void> {
    const only = members.length === 1 ? members[0] : undefined
    if (only) {
      await this.pushEntry(only, session, result)
      return
    }

    const table = TABLES[entity as keyof typeof TABLES]
    try {
      const rows = members.map((entry) => serialize(entity, entry.item.payload, session.user.id))
      const response = await this.request(
        `/rest/v1/${table}?on_conflict=id`,
        { method: 'POST', body: JSON.stringify(rows) },
        session,
      )
      if (response.ok) {
        for (const entry of members) result.syncedIds.push(...entry.groupIds)
        return
      }
      const message = `Envoi ${table} refusé (${response.status})`
      // Two whole-array refusals must be isolated per row: a 400 (missing
      // column — PGRST204 before migration 008 — or non-uniform keys,
      // PGRST102) and a 409 (23503 FK, 23505 unique). Replay each row alone so
      // the valid ones still reach the cloud and `pushFailures` stay per item.
      if (response.status === 400 || response.status === 409) {
        for (const entry of members) await this.pushEntry(entry, session, result)
        return
      }
      for (const entry of members) {
        for (const id of entry.groupIds) result.failures.push({ id, error: message })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Envoi impossible'
      for (const entry of members) {
        for (const id of entry.groupIds) result.failures.push({ id, error: message })
      }
    }
  }

  private async pushItem(item: OutboxItem, session: RemoteSession): Promise<void> {
    const entity = item.entity as Entity
    if (entity !== 'settings' && !(entity in TABLES)) {
      throw new Error(`Entité inconnue : ${item.entity}`)
    }

    if (item.op === 'delete') {
      if (entity === 'settings') return
      const table = TABLES[entity as keyof typeof TABLES]
      const response = await this.request(
        `/rest/v1/${table}?id=eq.${encodeURIComponent(item.entityId)}`,
        { method: 'DELETE' },
        session,
      )
      if (!response.ok) throw new Error(`Suppression ${table} refusée (${response.status})`)
      return
    }

    const row = serialize(entity, item.payload, session.user.id)
    if (entity === 'settings') {
      const response = await this.request(
        `/rest/v1/shop_settings?on_conflict=shop_id`,
        {
          method: 'POST',
          body: JSON.stringify([row]),
        },
        session,
      )
      if (!response.ok) throw new Error(`Envoi des réglages refusé (${response.status})`)
      return
    }

    const table = TABLES[entity as keyof typeof TABLES]
    const response = await this.request(
      `/rest/v1/${table}?on_conflict=id`,
      {
        method: 'POST',
        body: JSON.stringify([row]),
      },
      session,
    )
    if (!response.ok) throw new Error(`Envoi ${table} refusé (${response.status})`)
  }

  private readHeaders(session: RemoteSession): Record<string, string> {
    return {
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
      authorization: `Bearer ${session.access_token}`,
    }
  }

  /**
   * Reads a whole table **for the current shop only**. PostgREST caps a
   * response at `max-rows` (1000 by default), so a single request silently
   * truncates the shop history — the exact bug that made old phones lose their
   * journal. Pages use a stable `order=id.asc` so offset pagination never skips
   * or repeats rows; the page cap aborts the read (fetchAll then returns null)
   * instead of handing back a truncated history that an import would write over
   * local data.
   *
   * The `shop_id` filter is not redundant with RLS: the linked-shop policies
   * (migration 006) deliberately widen `select` for the owner, so a read that
   * trusted RLS alone would return the employee's rows too — and
   * `applyRemoteSnapshot` clears the local tables before writing them back.
   */
  private async fetchTable(
    session: RemoteSession,
    table: string,
    options: { paginated?: boolean } = {},
  ): Promise<RemoteRow[]> {
    const scope = `&shop_id=eq.${encodeURIComponent(session.user.id)}`
    if (options.paginated === false) {
      const response = await fetchWithTimeout(
        `${this.url}/rest/v1/${table}?select=*&limit=${PAGE_SIZE}${scope}`,
        {
          headers: this.readHeaders(session),
        },
      )
      if (!response.ok) throw new Error(`Lecture ${table} impossible (${response.status})`)
      const rows = (await response.json()) as unknown
      if (!Array.isArray(rows)) throw new Error(`Réponse ${table} invalide`)
      return rows as RemoteRow[]
    }

    const rows: RemoteRow[] = []
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const offset = page * PAGE_SIZE
      const path = `/rest/v1/${table}?select=*&limit=${PAGE_SIZE}&offset=${offset}&order=id.asc${scope}`
      const response = await fetchWithTimeout(`${this.url}${path}`, {
        headers: this.readHeaders(session),
      })
      if (!response.ok) throw new Error(`Lecture ${table} impossible (${response.status})`)
      const batch = (await response.json()) as unknown
      if (!Array.isArray(batch)) throw new Error(`Réponse ${table} invalide`)
      rows.push(...(batch as RemoteRow[]))
      if (batch.length < PAGE_SIZE) return rows
    }
    throw new Error(`Pagination ${table} interrompue après ${MAX_PAGES} pages`)
  }

  async fetchAll(): Promise<RemoteSnapshot | null> {
    const session = await this.session()
    if (!session) return null

    try {
      const [
        settingsRows,
        products,
        variants,
        sales,
        lines,
        payments,
        movements,
        closings,
        stockMovements,
      ] = await Promise.all([
        this.fetchTable(session, 'shop_settings', { paginated: false }),
        this.fetchTable(session, 'products'),
        this.fetchTable(session, 'variants'),
        this.fetchTable(session, 'sales'),
        this.fetchTable(session, 'sale_lines'),
        this.fetchTable(session, 'sale_payments'),
        this.fetchTable(session, 'cash_movements'),
        this.fetchTable(session, 'day_closings'),
        // Scoped to the session shop like every other read. The linked shop's
        // ledger is read by `stock-link.ts` through its own mirror, never here.
        this.fetchTable(session, 'stock_movements'),
      ])

      const setting = settingsRows[0]
      if (!setting) return null

      const refundedSaleIds = new Set(
        movements
          .filter((row) => row.category === 'remboursement' && typeof row.sale_id === 'string')
          .map((row) => String(row.sale_id)),
      )

      return {
        settings: {
          shopName: String(setting.shop_name ?? 'Literie & Lits'),
          language: setting.language === 'ar' ? 'ar' : 'fr',
          theme: setting.theme === 'dark' || setting.theme === 'light' ? setting.theme : 'system',
          currency: setting.currency === 'm' ? 'm' : 'da',
          dayStartHour: toNumber(setting.day_start_hour),
          floatDa: toNumber(setting.float_da),
          onboarded: Boolean(setting.onboarded),
          createdAt: String(setting.created_at ?? new Date().toISOString()),
          version: 1,
          categories: Array.isArray(setting.categories)
            ? resolveCategories({ categories: setting.categories as Category[] })
            : undefined,
        },
        products: products.map((row) => ({
          id: String(row.id),
          nameFr: String(row.name_fr),
          nameAr: String(row.name_ar),
          family: row.family as Product['family'],
          emblem: row.emblem as Product['emblem'],
          pinned: Boolean(row.pinned),
          sortOrder: toNumber(row.sort_order),
          createdAt: String(row.created_at ?? new Date().toISOString()),
          updatedAt: String(row.updated_at ?? new Date().toISOString()),
        })),
        variants: variants.map(toVariant),
        sales: sales.map((row) => toSale(row, refundedSaleIds)),
        lines: lines.map(toSaleLine),
        payments: payments.map(toPayment),
        movements: movements.map((row) => ({
          id: String(row.id),
          category: row.category as Movement['category'],
          amountDa: toNumber(row.amount_da),
          createdAt: String(row.created_at),
          businessDate: String(row.business_date),
          note: toStringOrNull(row.note),
          saleId: toStringOrNull(row.sale_id),
          marginDeltaDa: row.margin_delta_da == null ? null : toNumber(row.margin_delta_da),
        })),
        closings: closings.map((row) => ({
          id: String(row.id),
          businessDate: String(row.business_date),
          countedDa: toNumber(row.counted_da),
          expectedDa: toNumber(row.expected_da),
          ecartDa: toNumber(row.ecart_da),
          note: toStringOrNull(row.note),
          createdAt: String(row.created_at),
        })),
        stockMovements: stockMovements.map(toStockMovement),
      }
    } catch {
      return null
    }
  }
}

/** Fails closed when a production build was shipped without cloud config. */
export class UnconfiguredAdapter implements BackendAdapter {
  kind = 'local' as const
  label = 'Non configuré'

  async verifyPin(): Promise<boolean> {
    return false
  }

  async changePin(): Promise<ChangePinResult> {
    return { ok: false, reason: 'cloud_required' }
  }

  async changeLinkedPin(): Promise<ChangePinResult> {
    return { ok: false, reason: 'cloud_required' }
  }

  async pushOutbox(): Promise<PushResult> {
    return { syncedIds: [], failures: [] }
  }

  async fetchAll(): Promise<RemoteSnapshot | null> {
    return null
  }
}

function createAdapter(): BackendAdapter {
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY
  if (url && key) return new SupabaseAdapter(url)
  // The test PIN must never be accepted by a production build. Dev mode and
  // an explicit local-QA build flag are the only ways to get LocalDevAdapter.
  if (import.meta.env.DEV || import.meta.env.VITE_ALLOW_LOCAL === '1') {
    return new LocalDevAdapter()
  }
  return new UnconfiguredAdapter()
}

export const adapter: BackendAdapter = createAdapter()
