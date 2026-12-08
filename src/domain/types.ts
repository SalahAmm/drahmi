export type Language = 'fr' | 'ar'
export type ThemeMode = 'light' | 'dark' | 'system'
export type CurrencyEmphasis = 'da' | 'm'
export type Family = 'matelas' | 'lits' | 'autre'
export type Availability = 'stock' | 'commande'
export type Emblem =
  'ortho' | 'springs' | 'kids' | 'capitonne' | 'coffre' | 'sommier' | 'pillow' | 'custom'

export type OrderState = 'ordered' | 'workshop' | 'ready' | 'delivered'
export type Period = 'today' | '7d' | 'month' | 'all'

/**
 * Why a sale stopped counting. `refund` is a real return: the cash movement
 * exists. `mistake` is a data-entry correction: the sale never happened, so no
 * cash movement is written and its payments are kept out of the drawer.
 */
export type CancelKind = 'refund' | 'mistake'

export interface Settings {
  shopName: string
  language: Language
  theme: ThemeMode
  currency: CurrencyEmphasis
  dayStartHour: number
  floatDa: number
  onboarded: boolean
  createdAt: string
  version: number
  /**
   * Last bundled catalogue version merged into this device. Device-local only
   * (never pushed to the cloud); absent on older backups, which simply makes
   * the next merge run.
   */
  catalogueVersion?: number
}

export interface Product {
  id: string
  nameFr: string
  nameAr: string
  family: Family
  emblem: Emblem
  pinned: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface Variant {
  id: string
  productId: string
  sizeLabel: string
  sellPriceDa: number
  /** null = the shop owner has not entered his purchase cost yet. */
  costPriceDa: number | null
  availability: Availability
  isDefault: boolean
  sortOrder: number
  updatedAt: string
}

export interface Sale {
  id: string
  createdAt: string
  businessDate: string
  clientName: string | null
  clientPhone: string | null
  note: string | null
  orderState: OrderState | null
  deliveryDate: string | null
  canceledAt: string | null
  cancelReason: string | null
  /**
   * Only meaningful while `canceledAt` is set. Absent/null on legacy rows and
   * on a classic refund cancellation keeps the historical behaviour: the
   * payment stays in the drawer.
   */
  cancelKind?: CancelKind | null
  updatedAt: string
}

export interface SaleLine {
  id: string
  saleId: string
  productId: string | null
  variantId: string | null
  nameFr: string
  nameAr: string
  emblem: Emblem
  sizeLabel: string
  unitPriceDa: number
  discountDa: number
  costDa: number | null
  qty: number
}

export type PaymentKind = 'total' | 'avance' | 'reste'

export interface Payment {
  id: string
  saleId: string
  amountDa: number
  paidAt: string
  businessDate: string
  kind: PaymentKind
  note: string | null
}

export type MovementCategory =
  'masrouf' | 'livraison' | 'fournisseur' | 'retrait' | 'atelier' | 'autre' | 'remboursement'

export interface Movement {
  id: string
  category: MovementCategory
  amountDa: number
  createdAt: string
  businessDate: string
  note: string | null
  saleId: string | null
  marginDeltaDa: number | null
}

export interface Closing {
  id: string
  businessDate: string
  countedDa: number
  expectedDa: number
  ecartDa: number
  note: string | null
  createdAt: string
}

export interface OutboxItem {
  id: string
  entity: string
  entityId: string
  op: 'upsert' | 'delete'
  payload: unknown
  createdAt: string
  attempts: number
  lastError: string | null
  syncedAt: string | null
}

export interface SaleView {
  sale: Sale
  lines: SaleLine[]
  payments: Payment[]
  totalDa: number
  costDa: number
  costPending: boolean
  paidDa: number
  resteDa: number
  marginDa: number
  marginPct: number
  canceled: boolean
  cancelKind: CancelKind | null
  pendingCostLines: number
}

export interface NewSaleLineInput {
  productId: string | null
  variantId: string | null
  nameFr: string
  nameAr: string
  emblem: Emblem
  sizeLabel: string
  unitPriceDa: number
  discountDa: number
  costDa: number | null
  qty: number
}

export interface NewSaleInput {
  lines: NewSaleLineInput[]
  clientName: string | null
  clientPhone: string | null
  note: string | null
  orderState: OrderState | null
  deliveryDate: string | null
  paymentDa: number
  paymentKind: PaymentKind
}
