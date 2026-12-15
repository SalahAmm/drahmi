export type Language = 'fr' | 'ar'
export type ThemeMode = 'light' | 'dark' | 'system'
export type CurrencyEmphasis = 'da' | 'm'
/** A product category id. The three default ids are `matelas`, `lits`, `autre`. */
export type CategoryId = string
/**
 * Legacy name of `CategoryId`. Kept because products have always stored their
 * category in `Product.family` (IndexedDB rows, backups and the Supabase
 * `products.family` column). A family IS a category.
 */
export type Family = CategoryId
export type Availability = 'stock' | 'commande'
/**
 * Product mark. The first block is the current Hugeicons picker set; the
 * second block is kept for products, sale lines and backups created by older
 * versions. Legacy ids render through `resolveEmblem()` and are never offered
 * in the picker.
 */
export type Emblem =
  | 'matelas'
  | 'lit'
  | 'litSuperpose'
  | 'chevet'
  | 'armoire'
  | 'commode'
  | 'oreiller'
  | 'surMesure'
  | 'ortho'
  | 'springs'
  | 'kids'
  | 'capitonne'
  | 'coffre'
  | 'sommier'
  | 'pillow'
  | 'custom'
  | 'teteDeLit'

export type OrderState = 'ordered' | 'workshop' | 'ready' | 'delivered'
export type Period = 'today' | '7d' | 'month' | 'all'

/**
 * Why a sale stopped counting. `refund` is a real return: the cash movement
 * exists. `mistake` is a data-entry correction: the sale never happened, so no
 * cash movement is written and its payments are kept out of the drawer.
 */
export type CancelKind = 'refund' | 'mistake'

/** One product category. Persisted in `Settings.categories`. */
export interface Category {
  id: CategoryId
  nameFr: string
  nameAr: string
  sortOrder: number
}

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
  /**
   * Operator-defined categories. Absent on v1 backups and on a cloud row that
   * predates categories: `resolveCategories()` then returns the three defaults.
   */
  categories?: Category[]
  /**
   * Set once a cloud snapshot has been imported into this device. Device-local
   * only (never pushed): it stops a catalogue-only device from pulling the whole
   * cloud again on every unlock.
   */
  remoteImportedAt?: string
}

export interface Product {
  id: string
  nameFr: string
  nameAr: string
  /** Category id. Field name kept from v1 for IndexedDB/cloud compatibility. */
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
  /**
   * Couleur : famille de teintes (« Beige ») et nuance nommée (« Beige sable »).
   * Une nuance EST la variante : elle porte son prix, son coût, sa nature et sa
   * ligne de stock. Les cinq champs sont posés ou retirés ensemble ; « clé
   * absente » = article qui n'a jamais eu de couleur (enregistrement d'avant V4),
   * « null » = couleur retirée. Voir ADR 0012.
   */
  optionFamily?: string | null
  optionFamilyAr?: string | null
  optionLabel?: string | null
  optionLabelAr?: string | null
  /** Pastille cosmétique `#rrggbb`. Jamais utilisée comme couleur de texte. */
  optionHex?: string | null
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
  /**
   * Category snapshot at sale time. Absent on v1 lines (and on a cloud row that
   * predates migration 005): readers fall back to the product's category, then
   * to the emblem.
   */
  categoryId?: string | null
  /**
   * Couleur : famille de teintes (« Beige ») et nuance nommée (« Beige sable »).
   * Une nuance EST la variante : elle porte son prix, son coût, sa nature et sa
   * ligne de stock. Les cinq champs sont posés ou retirés ensemble ; « clé
   * absente » = article qui n'a jamais eu de couleur (enregistrement d'avant V4),
   * « null » = couleur retirée. Voir ADR 0012.
   */
  optionFamily?: string | null
  optionFamilyAr?: string | null
  optionLabel?: string | null
  optionLabelAr?: string | null
  /** Pastille cosmétique `#rrggbb`. Jamais utilisée comme couleur de texte. */
  optionHex?: string | null
  /**
   * Nature choisie POUR CETTE VENTE (ADR 0014) : `stock` = pièce prise dans le
   * stock, `commande` = commande en attente. Absent/null sur les lignes
   * historiques : la nature retombe sur celle de la variante au moment du
   * calcul. Le vendeur choisit à chaque ligne ; la variante ne fournit que le
   * défaut présélectionné.
   */
  saleNature?: 'stock' | 'commande' | null
  /**
   * Note libre de cette ligne (« le client veut du beige », pieds en bois…),
   * saisie au comptoir et affichée sur la carte de commande du Stock et le
   * ticket. Absente/null sur les lignes historiques. ADR 0014.
   */
  lineNote?: string | null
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

/**
 * The two physical reserves. They are fixed on purpose: the shop has exactly
 * two places where merchandise sits, and both boutiques draw from both. A sale
 * always names the reserve the goods came out of.
 */
export type StockId = 'stock1' | 'stock2'

/**
 * What a ledger row means: a sale took goods out (`vente`, negative), a
 * delivery put them in (`reception`), an inventory reconciled the count
 * (`inventaire`, the delta between counted and displayed) or a transfer moved
 * them to the other reserve (`transfert`, negative on the source).
 */
/**
 * What a ledger row means. `vente` (negative) takes physical pieces out;
 * `commande` (positive) records a sold bed that is now a pending order and
 * will leave the pending count at delivery; `reception` puts physical pieces
 * in; `inventaire` is the absolute count; `transfert` moves pieces between
 * reserves.
 */
export type StockMovementKind = 'vente' | 'commande' | 'reception' | 'inventaire' | 'transfert'

/**
 * One row of the stock ledger. Quantities are derived from the sum of the
 * rows, never from a stored balance: two devices can sell offline and the
 * deltas add up instead of overwriting each other.
 *
 * No amount, cost or price ever lives here — the stock is not money.
 */
export interface StockMovement {
  /**
   * A sale impact reuses the sale line id (`saleLineId`), which makes the write
   * deterministic and idempotent: retrying or coalescing an outbox push can
   * never double-count. A manual row uses a random uuid.
   */
  id: string
  stockId: StockId
  variantId: string
  /**
   * Signed integer for a real movement (a sale is negative, a reception
   * positive, a transfer negative on its source). For `inventaire` this field
   * carries the **absolute quantity counted on the shelf**, never a delta: the
   * reader (`cellQtyOf`) ignores every row older than the count.
   */
  deltaQty: number
  kind: StockMovementKind
  /**
   * Sale impacts flip to false when the sale stops counting (refund or
   * data-entry deletion) and back to true when it is restored. Manual rows
   * stay true forever.
   */
  active: boolean
  /**
   * Why a sale impact is currently inactive — it decides whether a restore
   * revives it:
   * - `cancel`: the sale was refunded or deleted by mistake; restoring the sale
   *   must bring the movement back into the ledger;
   * - `delivered`: the pending bed was delivered, so its order left the stock
   *   for good; a restore must not bring it back;
   * - `exchange`: legacy value from the previous model (an exchange to a
   *   made-to-order size); never written anymore, tolerated on old rows.
   * Absent/null on manual rows and on legacy rows.
   */
  deactivatedBy?: 'cancel' | 'exchange' | 'delivered' | null
  saleId: string | null
  saleLineId: string | null
  /** Destination of a `transfert`; null for every other kind. */
  toStockId: StockId | null
  note: string | null
  createdAt: string
  businessDate: string
  /**
   * Pour un `inventaire` uniquement (ADR 0014) : ce que le comptage a compté —
   * les pièces de l'étagère (`shelf`) ou les commandes en attente (`orders`).
   * Une variante peut désormais vendre des deux natures : sans ce marqueur,
   * les deux baselines se marcheraient dessus. Absent sur les lignes
   * historiques : la portée se déduit de la nature historique de la variante.
   */
  countScope?: StockCountScope | null
  /**
   * LOCAL ONLY (ADR 0017) — never pushed to the server (the adapter builds
   * its payload field by field): the instant THIS device first persisted the
   * row. The server's `created_at` is the originating device's clock (the
   * push payload sends it), so receipt order across shops is otherwise
   * unknowable. The projection compares it against a count baseline's own
   * receipt time to flag movements that arrived after the count although
   * stamped before it. Absent on own-device and legacy rows: own rows are
   * received at creation by definition, and the fallback is `createdAt`.
   */
  receivedAt?: string
}

/** What an inventory row counted (ADR 0014). */
export type StockCountScope = 'shelf' | 'orders'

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
  /** Category snapshot, resolved from the product at sale time. */
  categoryId: string
  /**
   * Reserve the goods come out of. Present for a catalogue line whose variant
   * is `availability: 'stock'`; null/absent for a free sale, a `Sur Commande`
   * line and a legacy caller. Its presence is the single signal that the line
   * consumes stock — the repository never guesses.
   */
  stockId?: StockId | null
  /**
   * Nature choisie pour cette vente (ADR 0014). Absente = défaut de la variante.
   */
  saleNature?: 'stock' | 'commande' | null
  /** Note libre de la ligne (couleur voulue, remarque). Vide = aucune. */
  lineNote?: string | null
  /**
   * Couleur : famille de teintes (« Beige ») et nuance nommée (« Beige sable »).
   * Une nuance EST la variante : elle porte son prix, son coût, sa nature et sa
   * ligne de stock. Les cinq champs sont posés ou retirés ensemble ; « clé
   * absente » = article qui n'a jamais eu de couleur (enregistrement d'avant V4),
   * « null » = couleur retirée. Voir ADR 0012.
   */
  optionFamily?: string | null
  optionFamilyAr?: string | null
  optionLabel?: string | null
  optionLabelAr?: string | null
  /** Pastille cosmétique `#rrggbb`. Jamais utilisée comme couleur de texte. */
  optionHex?: string | null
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
