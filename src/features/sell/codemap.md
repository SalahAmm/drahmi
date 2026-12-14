# src/features/sell/

## Responsibility

The **Vendre** tab — the counter surface and the only place a sale is created by hand.

- Owner build (`VITE_ROLE=owner`): a cockpit (period selector, _Fayda_ hero, Caisse/Capital split, margin and pending-cost chips) above the catalogue of product cards, category filters and the full-width **Vente libre** tile. Tapping a card or the tile opens `SaleSheet`.
- Vendeur build (`VITE_ROLE=vendeur`, linked shop): the same catalogue chrome with **no cockpit**, **no purchase price, no Fayda, no stock quantity**, plus a read-only mirror status card (`Catalogue en cours de chargement…`, `Catalogue indisponible hors ligne.`, `Le propriétaire n’a encore aucun produit.`, stale banner with `Réessayer`). The catalogue comes from `linked_catalogue()` via `syncVendeurCatalogue()` and is re-read on foreground and every 5 minutes.
- `OptionPicker` is the **single** size → couleur → nuance picker of the app; it is shared with the Journal exchange. `option-picker.ts` holds its pure resolution rules.

No IndexedDB, no money persistence, no outbox code lives here: the screen reads the Zustand store and calls store actions.

## Design

### Screen composition

- `SellScreen` is a plain tab root, memoised by `AppShell`. State: `period` (today/month; the selector and cockpit are owner-only), `categoryId` (`'all'` or a `CategoryId`), and `sheet: { productId: string | null; custom: boolean } | null`. A single `SaleSheet` instance at the bottom is controlled by that object; `open` is `sheet !== null`.
- `visibleProducts` filters on `product.family === categoryId`, then sorts **pinned first**, then `sortOrder`. A category removed while the filter is active resets the filter to `'all'` in an effect.
- `ProductCard` (internal `memo`) shows: emblem, `Populaire` or `Sur commande` pill, stock pill (owner only), name (FR/AR), category · default size or `{n} tailles`, and `dès <min price>` via `MoneyDual` (cheapest variant, not the default size).
- Owner stock pill (`stockByProduct`): sums every variant with `availability === 'stock'` across **both** reserves, counted cells only. A made-to-order size contributes nothing. A model with no counted cell has **no entry** (unknown ≠ zero). Counted 0 → `Rupture`, 1 → `En stock`, n → `{n} en stock`. Never computed for the vendeur.
- Cockpit metrics come from `usePeriodMetrics(period)` (`computeMetrics` + previous period): `faydaNette`, `encaisse`, `rasElMal` (Capital / prix d'achat), `pendingCostCount/Value`, `resteEnAttente`, `marginPct`. Three hero states: no sale (`Pas encore de vente` / `Touchez un matelas, puis VENDU.`), all costs pending (`—` + `Fayda en attente des prix d’achat`), normal value + Mlayen secondary + `DeltaPill` vs previous period. Ratio bar capital vs Fayda; crimson only when Fayda < 0.

### Sale sheet state model

The sheet is a **cart of `DraftLine`** plus one negotiated money state:

```
DraftLine extends OptionFields = {
  key, productId|null, variantId|null, nameFr, nameAr, emblem, categoryId,
  sizeLabel, catalogUnitDa, costDa|null, qty, customName,
  // five colour snapshots, tri-state (absent = never coloured, null = removed)
}
```

- `activeLineKey` selects which line the size/colour picker edits; every added product is its own line with its own size, shade, price and cost. Removing the active line hands the rail to the first remaining line. `activeVariantText` (`lineVariantLabel`) is always written in the fixed header, prefixed by `Ligne n sur m · ` when there is more than one line — the anti-wrong-shade guard.
- **Single source of money truth**: `negotiatedDa` (signed difference, negative = discount) is the only editable money state. `totalDa = max(0, catalogTotal + negotiatedDa)`, so a size/colour change moves the total by that line's own price difference while the negotiation and every other line survive. The keypad and the ± stepper write `negotiatedDa`, never `totalDa`. `buffer` is the keypad digit string; it resets on size change, add, remove and keypad toggle so digits never concatenate across contexts.
- `qty` is carried on every line and in every calculation but **no quantity control exists in this sheet**: a catalogue line and a free line are always `qty: 1`. (Historical/imported rows may hold more and are handled by the Journal exchange as line nets.)
- **Live catalogue resolution**: `variantById` is rebuilt every render. A line whose `productId` is set but whose `variantId` is missing from the catalogue is a `staleCatalogueLine` → CTA disabled and `submit()` refuses (it re-reads `useAppStore.getState().variants` at submit time, so a hold started before a sync cannot slip a ghost sale through). A still-valid variant that disappears from the active line is re-resolved to the model's default variant by an effect.
- **Stock source**: `stockSource: 'stock1' | 'stock2'` is a per-device habit read from `readStockSource()` / written by `rememberStockSource()` (`localStorage` key `drahmi.stock.source.v1`, Stock 1 on a fresh device). It is never forced by role and never stored in the cloud/outbox. The selector is rendered for any cart with at least one catalogue line and is **always visible** (`Quel stock ?`, trailing hint `D’où sort la marchandise ?` or `Sera ajouté en commande à ce stock` when the cart is all made-to-order). Counts are shown only to the owner and only when every sold size is counted in that reserve _and_ no bed is in the cart; `countsForLines` dedupes variant ids so two lines of the same size do not double the shelf count. A zero count never blocks a sale.
- **Nature split**: `catalogueLines` (real variants), `onlyOrderLines`, `hasOrderLine`. The repository decides `vente` (negative) vs `commande` (positive) from `variant.availability`; the sheet only passes `stockId` for catalogue lines. A free sale passes `stockId: null` and consumes nothing.
- **Buyer fields** (`BuyerFields`, internal): name + phone, shown when `mode === 'avance'` **or** the cart holds a bed. Both optional; empty never blocks. `orderState: 'ordered'` when a bed is in the cart **or** an avance leaves a reste; `paymentKind: 'avance'` only when `paymentDa < totalDa`, else `'total'`.
- **Perte guardrail** (`isLoss = marginDa != null && marginDa < 0`, owner-computed from the cost snapshot; the vendeur never sees margin and is never flagged): the CTA is crimson whenever `isLoss`. The first tap only **arms** (`lossArmed`), revealing motif chips `Déstockage / Modèle d’expo / Client fidèle / Autre`; once armed (and a motif chosen) it reads `Maintenez pour confirmer la perte` and requires a 700 ms pointer hold (progress bar `scaleX`), with `onPointerUp/Leave/Cancel` cancelling. Enter/Space and a dedicated `data-loss-confirm` button give the same explicit path for keyboard/screen readers. The motif is mandatory (CTA disabled while armed without it) and its **id** is stored in `sale.note` (e.g. `destockage`).
- **Free sale** (`custom`): one draft line `key: 'custom'`, `productId: null`, `variantId: null`, emblem `custom`, category `autre`, `qty: 1`; no picker, no reserve, no items section. The price keypad is open on open; the price IS the line's unit price (`discountDa: 0`). Owner-only cost block: presets `10 000 … 50 000`, `Autre montant` (numpad), `Définir plus tard` (`costDa: null` = unknown, never zero).
- **Avance**: `Reste (El Baki) = max(0, totalDa − avanceDa)`. Entering the mode pre-fills 50 % rounded to the thousand; quick chips `50 %`, `10 000`, `20 000`, `30 000`; numpad clamps to the total. The avance amount is what the CTA announces (`COMMANDER`), cash announces the full total (`VENDU`).
- **Line allocation** on submit: each line's net is proportional to `catalogUnitDa * qty`, rounded, with the **last line absorbing the rounding**, so Σ line nets = `totalDa` exactly whenever at least one catalogue price is non-zero. (Degenerate edge case: a cart whose catalogue prices are all 0 gives every line the whole total — unreachable from the UI, which opens on real prices.) `discountDa = gross − net`; a free line gets `unitPriceDa: totalDa, discountDa: 0`. The five colour snapshots are copied with `optionSnapshotOf(line)` (no hand-built fields).
- The sheet never submits a dead `variantId`, a `totalDa <= 0`, an unarmed/unmotived loss, or a double submit (`submitting` ref + `saving` state, because `setState` is not synchronous).
- i18n: all copy through `useI18n().t`, RTL-safe logical utilities, `tabular-nums`, CTA 64 px, all money integer DA.

### OptionPicker contract (`OptionPicker.tsx` + `option-picker.ts`)

- Props: `{ variants: readonly Variant[]; value: string | null; onChange: (variant: Variant) => void; lang: Language; idPrefix?: string }` (`idPrefix` defaults `sale`; Journal passes `exchange`). Each tap calls `onChange` with **exactly one** variant; when `hasPickerChoices` is false the component renders `null`, and the sheet hides its section label too — the legacy single-size, single-shade model is visually unchanged.
- Layout: size rail only when `> 1` distinct size (normalised `sizeKey`, `160 x 190` ≡ `160×190`); each chip shows the price the tap would produce (`formatDa` + `formatM`). Colour rows only when `> 1` family at the active size, one open at a time; a single-shade colour is a direct selection (tap selects, tap again is a no-op), a multi-shade colour opens and selects its first shade. Shade grid is **2 columns** with a `#rrggbb` dot (never the only signal), full name, optional price when shades of that family differ, and a check mark on the active shade. `prefers-reduced-motion` disables the height animation.
- Resolution rules (pure, unit-tested):
  - shade tap → that variant;
  - size tap → same colour **and** shade if present, else same colour's first shade, else the size's first variant; tapping the active size is a no-op so a loss confirmation is not disarmed;
  - colour tap → that colour's first shade at the active size.
- QA hooks: `data-{idPrefix}-size`, `-color`, `-color-open`, `-shade`, `-shade-active`, `-variant`.

## Flow

### Owner, three taps to a sale

1. **Vendre** tab → cockpit + `Catalogue` grid (category tabs `Tout`, then each `resolveCategories(settings)` entry).
2. **Tap a product card** (tap 1). `SaleSheet` opens on the model's default variant (or the first variant); `negotiatedDa = 0`, `mode = 'cash'`, `stockSource` = last used.
3. _(Optional)_ tap a size chip, a colour row, a shade in the nuancier — or nothing at all: the default size is already selected. Header reads `Taille 160×190 · Beige Sable`. With a colour choice this is the guide's middle tap (tap 2).
4. _(Optional)_ choose `Quel stock ?` → `Stock 1` / `Stock 2`. The choice is remembered on this device and submitted on every catalogue line.
5. **Tap `VENDU 42 000 DA`** (tap 2 without a size choice, tap 3 with one). `createSale` writes sale + lines + payment + stock impacts locally, then `refresh()`.
6. Toast `Vente enregistrée`. If the new sale is voidable (`canVoidSale`), the toast offers `Annuler la vente` → `voidMistakenSale` (data-entry correction, no cash movement) and a second toast `Vente supprimée`. A loss gets a plain toast (the Journal refund flow stays the only way out). The sheet closes.

### Owner, negotiated sale

- Tap the price block → numpad (`digitsToAmount`: typed digits are whole DA, max 8 digits); or `−2 000 / −1 000 / +1 000 / +2 000` steppers. A discount shows `Remise <amount>` (emerald); a surcharge shows `+<amount>` (amber).
- Owner margin panel: bar of cost vs margin, `Prix d’achat <totalCost>`, `Fayda +/−amount (pct)`, crimson `Sous le prix d’achat ! Perte de <amount>`, or `Prix d’achat à définir` notice when any line cost is `null`.
- If the margin is negative: motif + hold guardrail above, then submit.

### Owner, avance / commande

- Toggle `Comptant total` / `Avance`. Avance prefilled 50 %; numpad and chips; `Reste (El Baki)` shown in amber.
- Buyer name/phone appear (also when the cart holds a bed) — optional.
- CTA becomes `COMMANDER <avance>`; `orderState: 'ordered'` is written when a reste remains or a bed is sold, so the Journal shows a `Commande` and `Marquer livré` can release the pending bed.

### Owner, multi-line cart

- `+` in the header (or the top-of-panel picker) opens `Ajouter un article`: every product with its `dès <cheapest size>`; picking one appends a line and makes it active.
- `Articles` rows appear when `lines.length > 1`: tap a row to edit that line's size/colour, `X` to remove it. The total keeps the negotiated difference (floored, never raised by a removal).

### Owner, free sale

- Bottom tile `Vente libre — Article hors catalogue` → sheet titled `Vente libre`, one line, numpad open, `Nom de l’article` input (`Lit sur mesure 150×200` placeholder), price = the typed amount, optional cost presets/numpad/`Définir plus tard`, cash or avance. It writes `productId/variantId = null`, category `autre`, no stock impact.

### Owner, loss

Cash CTA tap 1 → red armed state + `Motif` chips; pick a motif; hold the CTA 700 ms (or press Enter/Space, or use the explicit second confirm button) → sale saved, `sale.note = motif id`. `disabled` while saving, empty cart, stale line, or armed without motif.

### Vendeur

Card tap → sheet with `Taille`/`Taille et couleur` picker, `Quel stock ?` (names only, no counts), optional cruise through the add picker, total, `Comptant total`/`Avance`, buyer fields for avance/bed, `VENDU`/`COMMANDER`. **No margin panel, no cost block, no Fayda, no stock quantity, no cost in the submitted lines** (`costDa: null` because the mirror never carries one). The toast/undo path is the same (a data-entry mistake can be undone).

### Vendeur catalogue mirror

`init()` already triggered a background sync. If the mirror is still empty, `SellScreen` forces one sync and surfaces the real answer (`offline` / `empty` / `idle`) instead of an endless “chargement…” — `Réessayer` is disabled while syncing and answers with an error toast when offline. A non-empty catalogue whose last fetch did not succeed (any non-`idle` mirror state) keeps selling with an amber `Catalogue peut-être pas à jour.` banner. A 5-minute interval plus `visibilitychange` refresh the mirror (non-forced, TTL-throttled).

## Integration

- Mounted by `src/app/AppShell.tsx` as `SellTab` (memoised, always mounted; owner warm-loads the other tabs, vendeur never loads owner chunks).
- `SaleSheet` is used **only** here. `OptionPicker` is imported by `src/features/journal/JournalSheets.tsx` for the exchange; its rules come from `@/domain/options` (labels, grouping, tri-state snapshots).
- Store: `useAppStore` selectors (`products`, `variants`, `settings`, `createSale`, `voidMistakenSale`, `refresh`); `useStockIndex()` (`buildStockIndex` of own ledger + linked mirror); `usePeriodMetrics()`.
- Data: `syncVendeurCatalogue()` (`@/data/vendeur-catalogue`, RPC mirror, IndexedDB write, no outbox, never a purchase price). `createSale` is the repo transaction that also writes `stockMovements` (id = line id) and the outbox.
- Domain: `categories` (`resolveCategories`, `resolveProductCategory`, `categoryName`, `categoryLabel`), `money` (`digitsToAmount`, `formatDa`, `formatDual`, `formatNumber`, `formatPct`, `marginTone`, `sizeText`), `metrics` (`buildSaleViews`, `canVoidSale`, `variationPct`), `options`, `stock` (`cellOf`, `STOCK_IDS`), `types`.
- Lib: `isVendeur()`, `readStockSource`/`rememberStockSource`, `cn`. UI: `FilterTabs`, `Numpad`, `SectionLabel`, `MoneyDual`, `DeltaPill`, `ProductEmblem`, `Drawer*`, `toastManager`, `Spinner`.
- ADR 0011 (two reserves, seller always chooses) and ADR 0012 (colour = variant, five tri-state fields, no purchase price on the linked shop).

## File inventory

| File                         | Exports                                                                                                                            | Role                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SellScreen.tsx`             | `SellScreen` (no props); internal `ProductCard` (memo)                                                                             | Vendre tab: owner cockpit, vendeur mirror status, category filters, product grid, free-sale tile, opens `SaleSheet`.                                                                                                                                                                                                   |
| `SaleSheet.tsx`              | `SaleSheet` (props: `open`, `productId`, `custom`, `onClose`, `lang`); internal `BuyerFields`, `draftFromVariant`, `AnimatedPrice` | The sale drawer: cart of `DraftLine`, derived total, size/colour picker, reserve picker, margin, free-sale cost, cash/avance, buyer, loss guardrail, submit/undo.                                                                                                                                                      |
| `OptionPicker.tsx`           | `OptionPicker`, `OptionPickerProps`; internal `familyKeyOf`, `shadeCountKey`                                                       | Shared size rail + collapsible colour rows + 2-column shade grid; emits exactly one variant per tap.                                                                                                                                                                                                                   |
| `option-picker.ts`           | `sizeGroupFor`, `resolvedVariantForSize`, `resolveVariantForSize`, `resolveVariantForFamily`, `hasPickerChoices`                   | Pure resolution rules and visibility predicate of the picker (unit-testable, no React).                                                                                                                                                                                                                                |
| `codemap.md`                 | —                                                                                                                                  | This map.                                                                                                                                                                                                                                                                                                              |
| `SellScreen.test.tsx`        | —                                                                                                                                  | Test: category filters/labels, vendeur mirror `offline`/`empty`/stale/retry/5-min refresh, stock badge (both reserves, no made-to-order, mixed natures, silent until counted, rupture, never for vendeur).                                                                                                             |
| `SaleSheet.test.tsx`         | —                                                                                                                                  | Test: free-sale cost (typed/preset/later) + `autre` snapshot, undo voids a mistake with no cash, loss requires explicit confirm, reserve selector (counts, uncounted hides, remembered, submitted, zero never blocks, exactly two, bed as pending order, per-line, free sale consumes nothing), buyer fields optional. |
| `sale-lines.test.tsx`        | —                                                                                                                                  | Test: multi-product independent sizing with negotiated total, active-line handover on removal, AR localisation, free sale stays one custom line.                                                                                                                                                                       |
| `sale-fixes.test.tsx`        | —                                                                                                                                  | Test: numpad buffer resets, ghost catalogue line (empty state, default re-resolution, remove-and-sell-the-rest, loss-hold race), removal keeps/floor the discount, reserve count dedupe, no surcharge badge on a free sale, add-picker “dès” cheapest, negotiated total across size round-trips.                       |
| `sale-colors.test.tsx`       | —                                                                                                                                  | Test: rail + nuancier, shade tap moves the total, colour open selects first shade, shade persistence across sizes, per-line shades, five snapshots submitted, single-colour and single-shade layouts, legacy colourless model, shade prices, stock impact by nature, vendeur colours without quantity.                 |
| `SaleSheet.vendeur.test.tsx` | —                                                                                                                                  | Test: no purchase price/Fayda panel, saves a sale with no cost, reserve names without quantity, Stock 1 default, remembered/submitted reserve, bed as pending order.                                                                                                                                                   |
| `option-picker.test.ts`      | —                                                                                                                                  | Test: normalised size lookup, size-tap fallback chain, colour-tap first shade, `hasPickerChoices` visibility rules.                                                                                                                                                                                                    |

## ADR 0014 � nature par vente (2026-12-14)

DraftLine carries nature (default = variant availability, reset on variant change) + lineNote. UI under 'Quel stock ?': FilterTabs Cette vente (En stock/Sur commande) for the active line + note input. hasOrderLine/onlyOrderLines read line.nature; reserve counts cover shelf-nature lines only (shelfQtyOf scoped). Payload sends saleNature + trimmed lineNote per catalogue line. Identical in the vendeur build.
