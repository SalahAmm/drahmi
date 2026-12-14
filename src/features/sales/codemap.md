# src/features/sales/

## Responsibility

The **shared "delete a mistaken sale" flow**, used by more than one surface. It is the only place that packages the "delete = traceable correction, never a hard delete" rule into UI + hook:

- `DeleteSaleSheet` — the confirmation drawer opened from **Bilans** (`InsightsScreen`) when the operator taps the delete action on a sale.
- `useVoidSale` — the hook that performs the deletion, shows the undo toast, and reports busy state. Used by `DeleteSaleSheet` **and** by the Journal's `SaleDetailSheet`, so both flows behave identically.

It never owns a sale, a payment or a stock row: it delegates to `useAppStore().voidMistakenSale` / `restoreVoidedSale`, which delegate to `repo.voidMistakenSale` / `repo.restoreVoidedSale`.

## Design

### `useVoidSale`

- State: `busy` + a `pending` ref (a `setState` is not synchronous, so the ref stops a same-frame double tap).
- `voidSale(saleId): Promise<boolean>`:
  1. refuses while pending;
  2. `await voidMistakenSale(saleId)` → `repo.voidMistakenSale`: refuses an already-canceled sale, recomputes `buildSaleViews` and refuses when `canVoidSale` is false (loss or a line under cost), marks the sale `canceledAt` + `cancelReason: 'Erreur de saisie'` + `cancelKind: 'mistake'`, deactivates its active stock movements with `deactivatedBy: 'cancel'`, writes **no** cash movement, and queues the upserts in the outbox;
  3. toasts `Vente supprimée` (info, 6 s) with action `Annuler la suppression` → `restoreVoidedSale` → toast `Suppression annulée` (success), or `toast.error` if the sale can no longer be restored (e.g. refunded meanwhile);
  4. returns `true` on success, `false` on refusal/error (error also toasts `Action impossible. Réessayez.`); `busy` is always reset in `finally`.
- The hook **never closes a sheet**: the caller decides. This is what lets the Journal keep its ticket open and show `Supprimée` + `Rétablir la vente`, while Bilans closes its confirmation drawer.
- Undo is offered even after the sheet closes (toast action), so the correction is always reversible for a few seconds.

### `DeleteSaleSheet`

- Props: `{ open: boolean; view: SaleView | null; onClose: () => void }`. It is a controlled coss `Drawer` (max 94 svh, grip bar, close button, sticky footer).
- `lastView` state keeps the last non-null `view` so the sheet keeps its content during the closing animation even though the parent clears `deleteView` immediately; `shown = view ?? lastView`.
- `blocked = voidSaleBlock(shown)` (or `'canceled'` when there is nothing to show): `null` = deletable, `'canceled'` = already canceled, `'loss'` = sale margin < 0, `'line'` = a line sold under its cost. The blocker paragraph is crimson (`insights.deleteSheetBody`) when deletable, amber otherwise (`insights.deleteBlockedLine` for a line, `insights.deleteBlocked` for a loss).
- Content: header with day · time · client; `Articles` (emblem, name, full variant label on its own wrapping line — size only for pre-colour tickets, nothing for a free line, `qty × unit`, line net); summary card `Total`, `Payé`, `Reste`; the blocker/body paragraph.
- Footer: one destructive 56 px button `Supprimer la vente` (trash icon), disabled when `busy || blocked !== null`; `confirm` re-checks the block, awaits `voidSale`, and calls `onClose()` only on success. `useVoidSale` already puts the undo action in the toast.
- No role check inside: it is mounted by the owner-only Bilans screen. The vendeur's equivalent is the delete panel inside `SaleDetailSheet` (same hook, sheet stays open).

## Flow

### Owner, delete a mistaken sale from Bilans

1. **Bilans** tab → a sale row's delete action (`Supprimer la vente`, shown only for a deletable sale) → `setDeleteView(view)`.
2. `DeleteSaleSheet` opens on that snapshot: lines, variant labels, totals; body `Elle disparaîtra des bilans et de la caisse. Le Journal gardera une trace.` (or the amber blocker).
3. Tap `Supprimer la vente` (tap 2) → `voidMistakenSale` → outbox upserts → `refresh()`.
4. Toast `Vente supprimée` + `Annuler la suppression`; the sheet closes; the sale disappears from the totals and the drawer but stays in the Journal as `Supprimée`.
5. Optional undo: tap the toast action → `restoreVoidedSale` → `Suppression annulée`; the sale returns to totals, drawer and stock (except a movement released by a delivery).

### Owner/vendeur, delete from the Journal

1. Open a ticket → `Supprimer la vente` (only when `voidSaleBlock === null`).
2. Confirm. `voidSale` runs; on success the panel closes but the **sheet stays open** on the now-canceled ticket, showing `Supprimée pour erreur de saisie` and `Rétablir la vente`. The toast undo is also available.

### Refusals (visible, never silent)

- Already canceled, loss, or a line under cost → the DB write is refused (`Vente à perte : suppression impossible`) and the UI never shows an enabled button, so a loss cannot be quietly hidden; it keeps the Journal refund flow.
- A failed write → `Action impossible. Réessayez.`; the sheet stays open and usable.
- A restore after the sale was refunded → error toast, no fake restore.

## Integration

- `DeleteSaleSheet` is imported and mounted by `src/features/insights/InsightsScreen.tsx` (`<DeleteSaleSheet open={deleteView !== null} view={deleteView} onClose={…} />`), which is the owner-only Bilans tab.
- `useVoidSale` is imported by `DeleteSaleSheet` and by `src/features/journal/JournalSheets.tsx` (`SaleDetailSheet`); the sell sheet's post-sale undo calls the store action directly (`voidMistakenSale`) for a lightweight toast, with the same repo semantics.
- Store: `voidMistakenSale`, `restoreVoidedSale` (both `repo.*` + `refresh()`).
- Domain: `metrics.voidSaleBlock`, `metrics.lineNet`, `options.lineVariantLabel`, `dates.*`, `money.formatDa`; `SaleView` type.
- i18n keys: `insights.deleteSheetTitle/Body/Confirm/deleteBlocked/deleteBlockedLine/deleted/undoDelete/deletedUndone`, `journal.lines/reste/deleteConfirm`, `common.total/paid/cancel/close`, `toast.error`.
- Invariant: no hard delete anywhere. The row, its lines and its payments are kept; `cancelKind: 'mistake'` excludes the payments from `expectedDrawer` (`mistakeVoidedSaleIds`) and its stock movements are deactivated with `deactivatedBy: 'cancel'`.

## File inventory

| File                       | Exports                                                                            | Role                                                                                                                                                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DeleteSaleSheet.tsx`      | `DeleteSaleSheet({ open, view, onClose })`; internal `SummaryRow`                  | Confirmation drawer from Bilans: snapshot of the sale, block reason, destructive confirm, undo via toast.                                                                                                                                                        |
| `useVoidSale.ts`           | `useVoidSale(): { voidSale: (saleId: string) => Promise<boolean>; busy: boolean }` | Shared deletion hook: double-tap guard, `voidMistakenSale`, undo toast, busy flag; never closes a sheet.                                                                                                                                                         |
| `codemap.md`               | —                                                                                  | This map.                                                                                                                                                                                                                                                        |
| `DeleteSaleSheet.test.tsx` | —                                                                                  | Test: names the shade of the sale being deleted, falls back to the size alone for a pre-colour ticket, keeps the shade visible on a blocked loss sale. (`useVoidSale` has no direct test file; it is exercised through this sheet and the Journal/Bilans flows.) |
