import type {
  Closing,
  Movement,
  OutboxItem,
  Payment,
  Product,
  Sale,
  SaleLine,
  Settings,
  Variant,
} from '@/domain/types'

export const DEV_PIN = '1234567'

export interface BackendAdapter {
  kind: 'local' | 'supabase'
  label: string
  verifyPin(pin: string): Promise<boolean>
  pushOutbox(items: OutboxItem[]): Promise<void>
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
}

interface RemoteSession {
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

  async pushOutbox(): Promise<void> {
    // Local mode keeps everything in IndexedDB; the outbox is drained instantly.
  }

  async fetchAll(): Promise<RemoteSnapshot | null> {
    return null
  }
}

type RemoteRow = Record<string, unknown>

const TABLES = {
  product: 'products',
  variant: 'variants',
  sale: 'sales',
  sale_line: 'sale_lines',
  payment: 'sale_payments',
  movement: 'cash_movements',
  closing: 'day_closings',
} as const

type Entity = keyof typeof TABLES | 'settings'

const PUSH_ORDER: Record<Entity, number> = {
  settings: 0,
  product: 1,
  variant: 2,
  sale: 3,
  sale_line: 4,
  payment: 5,
  movement: 6,
  closing: 7,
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
    case 'variant':
      return withShop(shopId, {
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
    case 'sale':
      return withShop(shopId, {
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
    case 'sale_line':
      return withShop(shopId, {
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
    case 'settings':
      return {
        shop_id: shopId,
        shop_name: value.shopName,
        language: value.language,
        theme: value.theme,
        currency: value.currency,
        day_start_hour: value.dayStartHour,
        float_da: value.floatDa,
        onboarded: value.onboarded,
      }
  }
}

function toNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : Number(value ?? fallback)
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export class SupabaseAdapter implements BackendAdapter {
  kind = 'supabase' as const
  label = 'Supabase'
  private readonly url: string

  constructor(url: string) {
    this.url = url
  }

  async verifyPin(pin: string): Promise<boolean> {
    try {
      const response = await fetch('/api/verify-pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin }),
      })
      if (!response.ok) return false
      const data = (await response.json()) as Partial<RemoteSession> & { ok?: boolean }
      if (!data.access_token || !data.refresh_token || !data.user?.id) return false
      writeSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
        user: { id: data.user.id },
      })
      return true
    } catch {
      // Offline: a device that already unlocked once keeps its cloud session.
      return readSession() !== null
    }
  }

  private async session(): Promise<RemoteSession | null> {
    const current = readSession()
    if (!current) return null
    if (current.expires_at * 1000 > Date.now() + 60_000) return current

    try {
      const response = await fetch(`${this.url}/auth/v1/token?grant_type=refresh_token`, {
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

  private async request(
    path: string,
    init: RequestInit,
    session: RemoteSession,
  ): Promise<Response> {
    return fetch(`${this.url}${path}`, {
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

  async pushOutbox(items: OutboxItem[]): Promise<void> {
    if (items.length === 0) return
    const session = await this.session()
    if (!session) throw new Error('Session cloud introuvable')

    // Parents must reach Postgres before their children (FK constraints), and
    // only the latest state of each row may be pushed (create→cancel offline).
    const latest = new Map<string, OutboxItem>()
    for (const item of items) {
      const key = `${item.entity}:${item.entityId}`
      const current = latest.get(key)
      if (!current || current.createdAt.localeCompare(item.createdAt) <= 0) {
        latest.set(key, item)
      }
    }
    const ordered = [...latest.values()].sort(
      (a, b) =>
        (PUSH_ORDER[a.entity as Entity] ?? 99) - (PUSH_ORDER[b.entity as Entity] ?? 99) ||
        a.createdAt.localeCompare(b.createdAt),
    )

    for (const item of ordered) {
      const entity = item.entity as Entity
      if (entity !== 'settings' && !(entity in TABLES)) continue

      if (item.op === 'delete') {
        if (entity === 'settings') continue
        const table = TABLES[entity as keyof typeof TABLES]
        const response = await this.request(
          `/rest/v1/${table}?id=eq.${encodeURIComponent(item.entityId)}`,
          { method: 'DELETE' },
          session,
        )
        if (!response.ok) throw new Error(`Delete ${table} failed`)
        continue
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
        if (!response.ok) throw new Error('Settings sync failed')
        continue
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
      if (!response.ok) throw new Error(`Sync ${table} failed`)
    }
  }

  async fetchAll(): Promise<RemoteSnapshot | null> {
    const session = await this.session()
    if (!session) return null

    try {
      const get = async <T>(path: string): Promise<T[]> => {
        const response = await fetch(`${this.url}${path}`, {
          headers: {
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
            authorization: `Bearer ${session.access_token}`,
          },
        })
        if (!response.ok) return []
        return (await response.json()) as T[]
      }

      const [settingsRows, products, variants, sales, lines, payments, movements, closings] =
        await Promise.all([
          get<RemoteRow>('/rest/v1/shop_settings?select=*'),
          get<RemoteRow>('/rest/v1/products?select=*'),
          get<RemoteRow>('/rest/v1/variants?select=*'),
          get<RemoteRow>('/rest/v1/sales?select=*'),
          get<RemoteRow>('/rest/v1/sale_lines?select=*'),
          get<RemoteRow>('/rest/v1/sale_payments?select=*'),
          get<RemoteRow>('/rest/v1/cash_movements?select=*'),
          get<RemoteRow>('/rest/v1/day_closings?select=*'),
        ])

      const setting = settingsRows[0]
      if (!setting) return null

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
        variants: variants.map((row) => ({
          id: String(row.id),
          productId: String(row.product_id),
          sizeLabel: String(row.size_label),
          sellPriceDa: toNumber(row.sell_price_da),
          costPriceDa: toNumber(row.cost_price_da),
          availability: row.availability === 'commande' ? 'commande' : 'stock',
          isDefault: Boolean(row.is_default),
          sortOrder: toNumber(row.sort_order),
          updatedAt: String(row.updated_at ?? new Date().toISOString()),
        })),
        sales: sales.map((row) => ({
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
          updatedAt: String(row.updated_at ?? row.created_at),
        })),
        lines: lines.map((row) => ({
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
        })),
        payments: payments.map((row) => ({
          id: String(row.id),
          saleId: String(row.sale_id),
          amountDa: toNumber(row.amount_da),
          paidAt: String(row.paid_at),
          businessDate: String(row.business_date),
          kind: row.kind as Payment['kind'],
          note: toStringOrNull(row.note),
        })),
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
      }
    } catch {
      return null
    }
  }
}

function createAdapter(): BackendAdapter {
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY
  if (url && key) return new SupabaseAdapter(url)
  return new LocalDevAdapter()
}

export const adapter: BackendAdapter = createAdapter()
