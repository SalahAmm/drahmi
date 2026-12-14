# src/features/journal/

## Responsibility

Everything that happens **after** a sale, on both builds.

- Owner: the **Journal** tab — today's expected drawer, encaissé/sorties, day closing, filters (`Aujourd’hui`, `À encaisser`, `Sorties`, `Tout`), the sale list, the receivable (avances) list with inline collection, and the three sheets: `SortieSheet` (cash out), `ClosingSheet` (day close), `SaleDetailSheet` (one ticket: collect reste, exchange size/colour, mark delivered, refund/cancel, delete a mistake, restore it, enter a missing purchase cost).
- Vendeur (linked shop): `VendeurSalesScreen` — his own tickets, today and 7 days plus wider views behind an options sheet; reuses `SaleDetailSheet` in `mode="vendeur"`. He sees each ticket's price and reste, **never a daily total, never a Fayda, never a purchase price, never a stock quantity**.
- The Journal is **not** the place that writes sales: it appends payments, movements, closings, line corrections and sale-state changes through the store.

## Design

### Owner screen (`JournalScreen`)

- Purely derived from the store: `settings`, `payments`, `movements`, `closings`, and `useSaleViews()`.
- Business day = `todayKey(settings.dayStartHour)`. `notCash = mistakeVoidedSaleIds(views)` removes the payments of mistake-deleted sales from every cash figure.
- Today's numbers: `encaisse` = today's payments not in `notCash`; `sorties` = today's movements **excluding** `remboursement`; `refunds` = today's `remboursement` movements; `expected = expectedDrawer(views, payments, movements, settings, today)` = `floatDa + encaisse − every movement of the day` (so refunds are subtracted too; mistake payments are excluded). `closing` = latest closing row for the day.
- `receivable` = live views with `resteDa > 0`, oldest first. `visibleSales` = all views newest first, filtered to today for `today`, unfiltered for `all`. `filter === 'out'` instead lists **all** movements newest first with category label, time/date and note.
- `soldToday` (used by the copied closing) counts live sales today **regardless of the active filter**, so the count never follows the screen.
- `copyClosing()` writes a plain-text block to the clipboard: shop + long day, `Encaissé`, `Sorties`, `Caisse attendue`, `Ventes : n`, plus `Remboursement` when > 0, plus `Montant compté` / `Écart` when a closing exists. Success/error toast; no persistence.
- Cards: `SaleCard` (first line title + `+n`, time · variant label · client, total + Mlayen, status chip, amber reste band; canceled cards are dimmed) and `ReceivableCard` (emblem, product, `Taille · couleur · client · phone`, `Avance` and `Reste`). Inline collection keeps its own input + `pending` ref; `submitCollect` calls `addPayment(saleId, min(value, reste), 'reste')`, toasts, closes the panel; errors keep it open.
- `getSaleStatus`: canceled → `Supprimée` / `Annulée` (neutral); `costPending` → `Prix d’achat à définir` (amber); `orderState` `ordered`/`workshop` → `Commande`; reste > 0 → `Reste`; otherwise `Payé` (emerald).
- `CATEGORY_KEYS` is the closed i18n map for every `MovementCategory` (including `remboursement`, which is never chosen manually).

### Sheets (`JournalSheets`)

All three are coss `Drawer`s (max 94 svh, grip bar, visible close, sticky footer with `env(safe-area-inset-bottom)`), mounted by the screen and controlled by local state. Every write is guarded by a `pending`/`busy` ref because `setState` is not synchronous; failures keep the sheet open with `toast.error`.

**`SortieSheet`** — cash out. Six categories only: `Masrouf`, `Livraison`, `Fournisseur`, `Retrait`, `Frais atelier`, `Autre` (no `remboursement`). `Numpad` amount (whole DA via `digitsToAmount`), optional note. Submit disabled at amount ≤ 0; `addMovement({ category, amountDa, note })`; toast `Sortie enregistrée`; closes.

**`ClosingSheet`** — day close. Shows `Attendu` (= `expectedDa` passed by the screen) and `Montant compté` (numpad initialised to the expected amount), then `Écart = counted − expected` with three tones (0 emerald, > 0 amber, < 0 crimson). A non-zero gap **requires a note** (button disabled, `Expliquez l’écart avec une note.`). `closeDay({ businessDate, countedDa, expectedDa, note })`; toast `Journée clôturée`; closes. Re-opening a closed day is not implemented (the i18n `journal.reopen` key exists unused).

**`SaleDetailSheet`** — the ticket. Props `{ open, saleId, onClose, mode?: 'owner' | 'vendeur' }` (`mode` defaults `owner`; `hideCost = mode !== 'owner'`). It rebuilds a `SaleView` from the store arrays for that one sale (`buildSaleViews([sale], lines, payments)`), so it always renders the refreshed truth.

- Header: emblem, first-line title, time · client · provenance (`Pris de Stock 1` / `En commande — Stock 2`, derived from the **first line's** movement; no quantity in either mode).
- Status chips: order (`Commande`/`Livré`), canceled (`Supprimée`/`Annulée`), owner-only pending cost, `Payé` or `Reste <amount>`. Note paragraph (`data-sale-note`) is the durable exchange/loss trace, muted, never money.
- Lines: name, full variant label on its own wrapping line (`data-line-variant`; size only for pre-colour tickets, nothing for a free line), `qty × unit` and `−discount`, line net; owner-only `Saisir le prix d’achat` when `costDa == null` (hidden on canceled sales) or the cost hint.
- Money card: `Total`, `Payé`, `Reste`; owner adds the divider and `Fayda` (`Prix d’achat à définir` or signed amount + pct, tone by margin).
- Payments list: time · `Avance`/`Reste`/`Payé`, amount.
- Live-sale block (rendered only when not canceled): collect, delivered, exchange, owner refund, delete. The canceled-mistake block carries the note, **Rétablir la vente** and no other action. The cost panel is owner-only and reachable only from a live line.

### `SaleDetailSheet` actions in detail

- **Encaisser le reste**: button shows the reste, opens a numpad pre-filled with it; `addPayment(id, min(amount, reste), 'reste')`, toast `Encaissement enregistré`, closes the panel.
- **Marquer livré**: shown when `orderState !== 'delivered'` **and** (`orderState != null` **or** a live `commande` movement exists for any line — a cash-paid bed carries no `orderState` but still has an order to release). Calls `markSaleDelivered`, which sets `orderState: 'delivered'`, dates the delivery on the shop's day boundary and deactivates the `commande` rows with `deactivatedBy: 'delivered'` (idempotent). Error → toast.
- **Échange de taille ou de couleur**: shown when the first line's product has `> 1` variant and the sale is not delivered. Opens the shared `OptionPicker` (`idPrefix="exchange"`) preselected on the ticket's current variant (`oldVariant`, null for a legacy line/unknown variant), so reselecting it is a blocked no-op (`C’est la nuance actuelle.`, `data-exchange-same`, confirm disabled). Shows:
  - `Écart` (`data-exchange-delta`) = `new sellPrice × qty − old line net` (line net, not unit price);
  - a nature warning when availability changes (`Cette nuance est Sur Commande : un lit en attente sera créé.` / `Cette nuance est En stock : une pièce sortira du stock.`);
  - `L’échange ne concerne que la première ligne.` on a multi-line sale;
  - if the line had **no** stock impact yet, a `Quel stock ?` `FilterTabs` (remembered per device) so the new impact can be created on the chosen reserve.

  On confirm (`updateLine` first, then money, then trace): patch = new `variantId`, `sizeLabel`, `unitPriceDa`, `discountDa: 0`, `costDa`, plus the five shade snapshots (`optionSnapshotOf`) or five explicit `null` (`clearedOptionFields`) toward a colourless target. The stock impact follows `variantId` (kind re-decided by the new variant's availability, same reserve, or the chosen one when created). A cheaper exchange books a `remboursement` movement equal to `max(0, paidDa − newTotal − alreadyRefundedDa)` (payments are immutable; a previous exchange's refund is not handed back twice) with note `t('journal.exchange')` (`Échange de taille ou de couleur`); the positive difference is deliberately **not** recorded as a payment — the operator uses `Encaisser le reste`. The sale note gets `Échange <from> → <to>` appended (`·`). `orderState` is kept only while a pending bed remains: a `commande → stock` exchange clears `orderState` and `deliveryDate`. A mid-sequence failure shows an error toast, announces no success and leaves the panel open on the refreshed ticket.

- **Retour / remboursement** (owner only): reason chips `Dimension`, `Défaut`, `Changement d’avis`, `Erreur de saisie`, `Autre` (mandatory) + free note; hint shows the refundable amount. `refundableDa = max(0, paidDa − alreadyRefundedDa)`, so an exchange difference is never returned twice. Confirm `Rembourser et annuler` → `cancelSale(id, refundableDa, note || reasonLabel)` → `cancelKind: 'refund'`, every active stock impact released (`deactivatedBy: 'cancel'`), `remboursement` movement, toast `Annulée`, sheet closes. (No try/catch around this call: a repo failure leaves `busy` true and the panel open with no toast.)
- **Supprimer la vente** (owner **and** vendeur, since it is a counter correction): only when `voidSaleBlock(view) === null` — a canceled sale, a loss (`marginDa < 0`) or a line sold under its cost (`lineNet − cost×qty < 0`) shows the amber blocker text and no button. Confirm panel `Supprimer la vente` → `useVoidSale().voidSale`; the sheet deliberately stays open, the ticket becomes `Supprimée pour erreur de saisie` and the **Rétablir la vente** button appears.
- **Rétablir la vente**: only for `canceled && cancelKind === 'mistake'`; `restoreVoidedSale` reactivates the sale and its stock movements except those released by a delivery or the legacy exchange reason, toast `Vente rétablie`, closes.
- **Saisir le prix d’achat** (owner only): per line, numpad, `setLineCost(lineId, value)`; an emptied field saves `null` (unknown again, never a zero cost), toast `Prix d’achat enregistré`.
- Owner-only guards: `hideCost` removes the refund panel, the cost triggers, the cost panel, the margin row and the pending-cost chip. Everything else (collect, exchange, deliver, delete/restore, provenance, ticket price/reste) stays for the vendeur. Nuance: the **automatic** refund movement of a cheaper exchange is written in both modes; only the manual refund flow is owner-only.

### Vendeur screen (`VendeurSalesScreen`)

- No props. `useSaleViews()` + `settings.dayStartHour`. Two tabs `Aujourd’hui` / `7 jours`; `Ce mois`, `À encaisser`, `Tout` live in an options drawer and, when chosen, **join the tab bar** as a temporary extra tab that leaves when a base tab is tapped.
- Filters are recomputed on every render and on `visibilitychange` (a `useState` tick forces a fresh `rangeFor`), so a ticket sold before midnight leaves `Aujourd’hui` the next morning — the employee is never tempted to key it twice.
- `receivable` is date-independent (`!canceled && resteDa > 0`), so an old order stays collectable. `Tout` is the whole history.
- `SaleTile`: emblem, distinct product names, distinct full variant labels, client, date (only outside `today`) + time, **ticket price** (`totalDa`) and status chips (`Supprimée`/`Annulée`, `Commande`/`Livré`, `Reste`, `Payé`). No quantity, no daily sum, no Fayda.
- Tapping opens `SaleDetailSheet mode="vendeur"`.

## Flow

### Owner, day in the Journal

1. **Journal** tab → `Caisse attendue` hero (float + encaissé − sorties, with Mlayen), `Encaissé` and `Sorties` cards, optional `Remboursement` chip, closing chip or `Clôturer`.
2. `Copier la clôture` copies the text block (toast).
3. `− Sortie caisse` → pick a category, type the amount on the numpad, optional note → `Sortie caisse · <amount>` → movement written, toast, sheet closes. The drawer total drops immediately.
4. `Clôturer` → counted pre-filled; adjust; if `Écart ≠ 0` type a note; confirm → closing row; the button is replaced by `Clôturée à HH:MM` (+ écart).
5. Filter `À encaisser` → old avances; tap `Encaisser <reste>` on a card, adjust the amount, confirm → `Encaissement enregistré`; the card leaves the list once the reste is 0.
6. Filter `Sorties` → all movements with category/note; `Tout`/`Aujourd’hui` → sale cards.
7. Tap a card → `SaleDetailSheet` (actions above). Closing the sheet returns to the list, which refreshes from the store after every write.

### Owner, collect / exchange / deliver / refund / delete / restore

1. Open a ticket from the Journal or from a toast/route that shares `SaleDetailSheet`.
2. `Encaisser le reste` → numpad → confirm.
3. `Marquer livré` → order released (pending bed disappears from Stock), button disappears.
4. `Échange de taille ou de couleur` → pick size → colour → shade → see `Écart`/warnings → confirm → line, stock and note updated; `Encaisser le reste` handles any extra cash.
5. `Retour / remboursement` (owner) → reason + note → `Rembourser et annuler` → sale canceled as `refund`, cash movement written, goods back in stock, ticket stays in the Journal as `Annulée`.
6. `Supprimer la vente` → confirm → sale canceled as `mistake`, **no cash movement**, payments excluded from the drawer, goods back, ticket `Supprimée`, `Rétablir la vente` available. Loss/under-cost sales cannot be deleted; they keep the refund flow.
7. `Saisir le prix d’achat` on a pending line → numpad → save; the margin row becomes real.

### Vendeur

1. Second dock tab `Mes ventes` (`Vos tickets, sans total ni marge.`). Default `Aujourd’hui`, then `7 jours`.
2. Options button (filter icon) → `Vues des ventes`: `Ce mois`, `À encaisser`, `Tout`, each with a count. Choosing one adds it to the tab bar; tapping `Aujourd’hui`/`7 jours` drops it.
3. Tap a ticket → `SaleDetailSheet mode="vendeur"`: price/paid/reste, lines, payments, provenance, `Encaisser le reste`, `Marquer livré`, `Échange`, `Supprimer`/`Rétablir`. No refund panel, no margin, no cost, no quantity.

## Integration

- `JournalScreen` is lazy-loaded and memoised by `AppShell`; `VendeurSalesScreen` replaces it when `isVendeur()`.
- Cross-feature imports: `SaleDetailSheet` imports `OptionPicker` from `@/features/sell/OptionPicker` and `useVoidSale` from `@/features/sales/useVoidSale`. `VendeurSalesScreen` imports `SaleDetailSheet`.
- Store actions used: `addPayment`, `addMovement`, `setLineCost`, `updateLine`, `updateSale`, `markSaleDelivered`, `cancelSale`, `restoreVoidedSale`, `voidMistakenSale` (via hook), `closeDay`, plus `useSaleViews()`.
- Repo semantics behind them: `addPayment` (immutable payment), `addMovement` (`remboursement` keeps `marginDeltaDa: null`), `cancelSale` (refund: cancelKind `refund`, active stock impacts released, movement), `voidMistakenSale` (cancelKind `mistake`, no movement, stock impacts released, refuses a loss), `restoreVoidedSale` (only `mistake`), `deliverSale` (`delivered`, releases `commande`), `updateLine` (line + stock impact in phase, creates an impact only with `stockId`), `setLineCost`, `addClosing`.
- Domain: `dates` (`todayKey`, `formatTime`, `formatDateShort`, `formatLongDay`, `formatDayLabel`, `isInRange`, `rangeFor`), `metrics` (`buildSaleViews`, `expectedDrawer`, `mistakeVoidedSaleIds`, `voidSaleBlock`), `money` (`digitsToAmount`, `formatDa`, `formatM`, `formatPct`), `options` (`lineVariantLabel`, `hasOptions`, `optionSnapshotOf`, `clearedOptionFields`), `stock` (`StockId`), `types` (`SaleView`, `Sale`, `MovementCategory`).
- Lib: `readStockSource`/`rememberStockSource` (exchange reserve), `cn`. UI: `FilterTabs`, `Numpad`, `SectionLabel`, `ProductEmblem`, `Drawer*`, `toastManager`.
- ADR 0010 (vendeur restrictions), 0011 (delivery releases the pending order), 0012 (exchange moves the five snapshots and the stock impact).

## File inventory

| File                          | Exports                                                                                                                                                                                                                                  | Role                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JournalScreen.tsx`           | `JournalScreen` (no props); internal `SaleCard`, `ReceivableCard`, `getSaleStatus`, `CATEGORY_KEYS`                                                                                                                                      | Owner Journal: drawer hero, filters, sale/avance/out lists, closing copy, mounts the three sheets.                                                                                                                                                                                                                                                                                                |
| `JournalSheets.tsx`           | `SortieSheet({ open, onClose })`, `ClosingSheet({ open, expectedDa, businessDate, onClose })`, `SaleDetailSheet({ open, saleId, onClose, mode? })`; internal `AnimatePresencePanel`, `Row`, `StatusChip`, `CATEGORIES`, `REFUND_REASONS` | Cash-out, day-close and the full ticket sheet (collect, exchange, deliver, refund, delete/restore, cost) shared by owner and vendeur.                                                                                                                                                                                                                                                             |
| `VendeurSalesScreen.tsx`      | `VendeurSalesScreen` (no props); internal `SaleTile`, `StatusChip`                                                                                                                                                                       | Linked-shop employee's own tickets: today/7d tabs, options drawer, no totals/Fayda/cost/quantity; opens the ticket in vendeur mode.                                                                                                                                                                                                                                                               |
| `codemap.md`                  | —                                                                                                                                                                                                                                        | This map.                                                                                                                                                                                                                                                                                                                                                                                         |
| `JournalSheets.test.tsx`      | —                                                                                                                                                                                                                                        | Test: mistake deletion + restore, loss blocks deletion, closing copy counts live sales regardless of filter, double-tap guards (movement, closing), provenance caption, exchange moves/creates the stock impact on the right reserve, legacy bed exchange then delivery, `En commande — Stock 2`, exchange hidden after delivery, delivery from owner and vendeur, cash bed with no `orderState`. |
| `journal-fixes.test.tsx`      | —                                                                                                                                                                                                                                        | Test: J1 refund never returns an exchange difference twice; J2 exchange invents no payment for an erased discount; J3 `commande → stock` clears `orderState`/`deliveryDate`; J5/J6 exchange delta is a line net; J7 trace displayed once; J8 free sale has no empty variant line; J9 failed exchange resets busy, shows an error and never claims success.                                        |
| `journal-colors.test.tsx`     | —                                                                                                                                                                                                                                        | Test: exchange size then shade moves the stock impact, other colour first shade, colourless target clears the five snapshots + nature warnings, no-op blocked, multi-line warning, labels on owner/vendeur/legacy tickets and in the lists.                                                                                                                                                       |
| `VendeurSalesScreen.test.tsx` | —                                                                                                                                                                                                                                        | Test: ticket price + reste with no aggregate total, ticket opens with salesman actions and no owner panels, empty states, old receivable kept, back to today drops the extra tab, options sheet without money terms, `Tout` vs `À encaisser`, midnight rollover on foreground.                                                                                                                    |
