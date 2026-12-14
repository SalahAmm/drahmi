# src/lib/

## Responsibility

Thin, framework-agnostic runtime helpers shared by the shell, screens and the store. Four
single-purpose modules: the Tailwind class merger (`utils.ts`), the build role (`role.ts`), the
iOS/PWA/device probes (`device.ts`), and the per-device remembered stock choice (`stock-source.ts`).

No business rule, no money, no persistence of shop data lives here. The folder exists so that
`src/app`, `src/components`, `src/features` and `src/state` do not each re-implement
`clsx + tailwind-merge`, `import.meta.env.VITE_ROLE`, `navigator` sniffing or a `localStorage` key.

## Design

**One concern per file, call-time evaluation.** `role.ts` reads `import.meta.env.VITE_ROLE` at
_call_ time and never caches it at module load, so tests can `vi.stubEnv` and the build can run
both apps from one repo; the fallback is always `owner` (a missing/mistyped variable can only
produce the full app, never a locked-down one). `device.ts` guards against absent `navigator` and
`window` (SSR, unit tests) and treats iPadOS as iOS via `MacIntel` + multi-touch.

**Best-effort storage, never a failed sale.** `stock-source.ts` wraps `localStorage` in
try/catch on read, write and clear. The remembered stock is device convenience only — never shop
data, never the outbox, never the cloud — and a storage failure must never block a sale. The value
is validated with the domain's `isStockId` on read, so a corrupted entry falls back to `stock1`
(the same default a fresh device uses).

**Class composition, not styling.** `cn` is the standard `twMerge(clsx(...))` pipeline; it resolves
conflicting Tailwind utilities. Styling decisions themselves belong to `DESIGN_SYSTEM.md`.

**Role strings are a closed union.** `AppRole = 'owner' | 'vendeur'`; the two predicates are
derived from `appRole()` so there is exactly one comparison against the environment variable.
`isOwner` is currently only exercised by tests — production code asks `isVendeur`
(`src/app/App.tsx`, `AppShell.tsx`, `src/features/sell/SellScreen.tsx`, `SaleSheet.tsx`,
`src/data/repo.ts`, `src/state/store.ts`).

**Device probes feed one gate.** `App.tsx` computes `needsInstall = isIosDevice() &&
!isStandalone() && !preview`, so the iOS install sheet is shown only on a real iOS browser, never
once installed, and never during `?preview=1`/`?demo=1` QA.

## Flow

### App boot

`src/app/App.tsx` → `isVendeur()` branches the boot (no linked-shop discovery, no demo seed, no
onboarding for the seller) → `readPreviewFlag()` seeds the preview state → `isIosDevice()` +
`isStandalone()` decide the install prompt. `AppShell.tsx` → `isVendeur()` picks the tab set
(owner: Vendre, Journal, Bilans, Stock, Boutique 2 when linked; seller: Vendre, Mes ventes).

### Sale

`SaleSheet.tsx` → `readStockSource()` seeds `stockSource` state whenever the sheet opens or the
product changes → the seller may change "Quel stock ?" on every sale → `chooseStockSource(next)`
updates state and calls `rememberStockSource(next)`. The chosen `StockId` travels in
`NewSaleLineInput.stockId`, the single signal that the repository must write a stock movement. The
seller app never pre-fills by role.

### Exchange / journal

`JournalSheets.tsx` → `readStockSource()` seeds the exchange stock picker →
`chooseExchangeStockSource(next)` updates state and `rememberStockSource(next)`.

### Global reset

`src/state/store.ts` `resetData()` → `clearStockSource()` after `repo.resetEverything`, alongside
`clearPinVerifier()`, so a destructive reset also forgets the remembered stock.

### Permission gates driven by role

`src/data/repo.ts` throws `"Le stock se gère depuis la boutique propriétaire."` on stock writes and
`"Le catalogue du vendeur est en lecture seule."` on catalogue writes when `isVendeur()`;
`src/state/store.ts` skips the cloud snapshot import and bundled-catalogue merge for the seller and
syncs the read-only catalogue mirror instead. The seller therefore never reaches a write path that
would need a cost price.

### State transitions of the remembered stock

| Event                                         | Effect                                              |
| --------------------------------------------- | --------------------------------------------------- |
| fresh device / unreadable storage             | `readStockSource()` → `stock1`                      |
| seller picks a stock on a sale or an exchange | key `drahmi.stock.source.v1` = `stock1` or `stock2` |
| `resetData()`                                 | key removed; next read returns `stock1`             |

## Integration

**Consumers inside `src/` (production files):**

- `utils.ts` (`cn`): `app/AppShell.tsx`; `components/brand.tsx`, `controls.tsx`, `ui/button.tsx`,
  `ui/drawer.tsx`, `ui/scroll-area.tsx`, `ui/skeleton.tsx`, `ui/spinner.tsx`, `ui/toast.tsx`;
  `features/insights/{InsightsScreen,RevenueReport}.tsx`; `features/journal/{JournalScreen,
JournalSheets,VendeurSalesScreen}.tsx`; `features/linked/LinkedShopScreen.tsx`;
  `features/onboarding/Onboarding.tsx`; `features/sales/DeleteSaleSheet.tsx`;
  `features/sell/{OptionPicker,SaleSheet,SellScreen}.tsx`;
  `features/settings/{EmblemPicker,PinGate,ProductEditor,SettingsScreen,settings-ui}.tsx`;
  `features/stock/{StockScreen,StockSheets}.tsx`.
- `role.ts` (`isVendeur`, `appRole`, `isOwner`, `AppRole`): `app/App.tsx`, `app/AppShell.tsx`,
  `state/store.ts`, `data/repo.ts`, `features/sell/SellScreen.tsx`,
  `features/sell/SaleSheet.tsx`.
- `device.ts` (`isIosDevice`, `isStandalone`, `readPreviewFlag`): `app/App.tsx` only.
- `stock-source.ts` (`readStockSource`, `rememberStockSource`, `clearStockSource`,
  `STOCK_SOURCE_KEY`): `features/sell/SaleSheet.tsx`,
  `features/journal/JournalSheets.tsx`, `state/store.ts`; the key name is also asserted by
  `SaleSheet.test.tsx`, `SaleSheet.vendeur.test.tsx`, `JournalSheets.test.tsx`.

**Dependencies out:**

- `utils.ts`: `clsx`, `tailwind-merge` (runtime npm).
- `role.ts`: `import.meta.env.VITE_ROLE` (Vite build env).
- `device.ts`: browser globals `navigator`, `window`, `URLSearchParams`, `matchMedia`.
- `stock-source.ts`: `localStorage`, `@/domain/stock` (`isStockId`), `@/domain/types`
  (`StockId`).

**Test coverage (filenames only):** `role.test.ts`, `stock-source.test.ts`. `utils.ts` and
`device.ts` have no test file.

## File inventory

| File              | Exports                                                                                                                    | Role                                                                                                                                                                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `utils.ts`        | `cn(...inputs: ClassValue[])`                                                                                              | `twMerge(clsx(inputs))`. Merges conditional class lists and resolves conflicting Tailwind utilities; used by every primitive and screen that composes classes.                                                                                                                                                           |
| `role.ts`         | `AppRole` (`'owner' \| 'vendeur'`), `appRole()`, `isVendeur()`, `isOwner()`                                                | Which application this build is. Reads `import.meta.env.VITE_ROLE` at call time; anything other than `'vendeur'` yields `'owner'`. Predicates are derived from `appRole()`; the seller app hides totals, Fayda, cost, Journal, Bilans, Réglages and blocks stock/catalogue writes in the repository.                     |
| `device.ts`       | `isIosDevice()`, `isStandalone()`, `readPreviewFlag()`                                                                     | Runtime probes. iOS includes iPadOS (`platform === 'MacIntel'` with `maxTouchPoints > 1`); standalone accepts `display-mode: standalone` or the legacy `navigator.standalone`; preview flag is `?preview=1` **or** `?demo=1`. All return `false` when `window`/`navigator` is absent, so unit tests and SSR never throw. |
| `stock-source.ts` | `STOCK_SOURCE_KEY` (`'drahmi.stock.source.v1'`), `readStockSource()`, `rememberStockSource(stockId)`, `clearStockSource()` | Remembers, per device, which of the two shared reserves the seller picked last (`stock1` default). Validated by `isStockId` on read; every `localStorage` call is try/catch'd so private mode or a locked store can never fail a sale. `clearStockSource` runs on the full data reset.                                   |
