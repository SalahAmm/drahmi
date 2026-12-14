# supabase/migrations/

## Responsibility

The complete, ordered DDL history of the Drahmi database: eight business/support schemas applied by a
human once in the Supabase SQL editor (or CLI), each strictly forward-only and safe to re-run.

There is **no migration runner and no ledger table** in this repository — applying a file is a manual
operation, and the files are ordered by filename. One exception to the naming sequence: there are **two
`002_*` files**, independent of each other and both required.

## Design

- **Additive by default.** Later migrations add columns/tables/policies/functions; they never rewrite
  rows. 001 is the only destructive-looking one (it creates the base schema) and even it is
  `if not exists` throughout.
- **Re-runnable.** `add column if not exists`, `drop constraint if exists` before `add constraint`,
  `create or replace function`, `drop policy if exists` before `create policy`, and a `pg_constraint`
  loop in 005 that finds the auto-named `family` CHECK instead of guessing it.
- **RLS in two layers.** Base own-row policies (`shop_id = auth.uid()`); then, where cross-shop reading
  is legitimate, an **additional permissive** policy (`*_select_linked`) that PostgreSQL ORs with the
  base one. Base policies are never edited, so a bug in a linked policy can only hide cross-shop rows,
  never break the owner's own shop.
- **Server-only tables** (`pin_attempts`, `shop_credentials`) use `enable row level security` with **no
  policy** and explicit `revoke all` from `public`/`anon`/`authenticated`, then grant to `service_role`.
  PostgREST can never reach them with a browser session.
- **Money is never exposed cross-shop.** The linked catalogue RPC does not select `cost_price_da`; the
  stock ledger has no monetary column at all.
- **PostgREST cache.** 004–008 end with `notify pgrst, 'reload schema'` so a manual SQL-editor run
  exposes new tables/functions immediately.
- **Deployment order matters.** 004, 005 and 008 must be applied **before** the app build that depends
  on them (otherwise PostgREST answers 400 and the outbox holds rows); 006 and 007 are optional (the app
  degrades to "no linked shop" / "no stock mirror").

## Flow

```
001 initial schema
 ├─ 002_sec  durable PIN rate limiter (pin_attempts + RPCs)
 ├─ 002_sale traceable mistake deletion (sales.cancel_kind)
 ├─ 003      unknown purchase cost (variants.cost_price_da nullable)
 ├─ 004      shop_credentials (PIN store)          ──> before deploying change-pin
 ├─ 005      categories + family free + line snapshot ─> before the categories build
 ├─ 006      shop_links + linked_catalogue()        ──> enables "Boutique 2"
 ├─ 007      stock_movements ledger                ──> enables Stock tab sync
 └─ 008      option_* colours on variants/lines    ──> before the V4 build
```

Apply order used in the runbook: 001 → 002_sec → 002_sale → 003 → 004 → 005 → 006 → 007 → 008, then
`seed.sql` (see `supabase/codemap.md`).

## Integration

- **Read/written by** `src/data/adapter.ts` (all business tables + `stock_movements`),
  `src/data/linked-shop.ts` (`shop_links`, linked sales/payments), `src/data/stock-link.ts`
  (`stock_movements` mirror), `src/data/vendeur-catalogue.ts` (`rpc/linked_catalogue`), and the Edge
  functions (`pin_attempts` RPCs, `shop_credentials`, `shop_links`).
- **Verified by** `scripts/verify-linked-shop.mjs` (RLS invariants, no cost leak, stock ledger has no
  `_da` column), `scripts/verify-catalogue.mjs` (seed), `scripts/backfill-pin-credential.mjs`
  (004 rows), `scripts/backup-cloud.mjs` (exports 007's ledger too).
- **ADRs**: 0006 (mistake deletion → 002_sale), 0007 (categories → 005), 0008 (purchase price → 003),
  0010 (linked shop → 006, 007, 008), 0011 (stock → 007), 0012 (colours → 008).

---

## `001_initial_schema.sql` — base schema, own-row RLS

Creates `extension pgcrypto` and eight tables.

| Table            | Columns (types / checks)                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shop_settings`  | `shop_id uuid PK → auth.users on delete cascade`, `shop_name text default 'Literie & Lits'`, `language fr\|ar`, `theme light\|dark\|system`, `currency da\|m`, `day_start_hour 0..23`, `float_da bigint >= 0`, `onboarded bool false`, `created_at`, `updated_at`                               |
| `products`       | `id uuid PK`, `shop_id uuid → auth.users cascade`, `name_fr`, `name_ar`, `family CHECK (matelas\|lits\|autre)` _(dropped by 005)_, `emblem text`, `pinned bool false`, `sort_order int 0`, `created_at`, `updated_at`; index `(shop_id, sort_order)`                                            |
| `variants`       | `id uuid PK`, `shop_id`, `product_id → products cascade`, `size_label`, `sell_price_da bigint >= 0`, `cost_price_da bigint >= 0` _(becomes nullable in 003)_, `availability stock\|commande`, `is_default bool`, `sort_order`, `updated_at`; index `(shop_id, product_id)`                      |
| `sales`          | `id uuid PK`, `shop_id`, `created_at`, `business_date date`, `client_name`, `client_phone`, `note`, `order_state ordered\|workshop\|ready\|delivered`, `delivery_date`, `canceled_at`, `cancel_reason`, `updated_at`; index `(shop_id, business_date)`                                          |
| `sale_lines`     | `id uuid PK`, `shop_id`, `sale_id → sales cascade`, `product_id uuid`, `variant_id uuid`, `name_fr`, `name_ar`, `emblem`, `size_label`, `unit_price_da bigint >= 0`, `discount_da bigint 0`, `cost_da bigint NULL >= 0` (snapshot), `qty int > 0`, `updated_at`; index `(shop_id, sale_id)`     |
| `sale_payments`  | `id uuid PK`, `shop_id`, `sale_id → sales cascade`, `amount_da bigint > 0`, `paid_at timestamptz`, `business_date`, `kind total\|avance\|reste`, `note`, `updated_at`; indexes `(shop_id, business_date)`, `(shop_id, sale_id)`                                                                 |
| `cash_movements` | `id uuid PK`, `shop_id`, `category masrouf\|livraison\|fournisseur\|retrait\|atelier\|autre\|remboursement`, `amount_da bigint > 0`, `note`, `sale_id → sales on delete set null`, `margin_delta_da bigint NULL`, `created_at`, `business_date`, `updated_at`; index `(shop_id, business_date)` |
| `day_closings`   | `id uuid PK`, `shop_id`, `business_date`, `counted_da bigint >= 0`, `expected_da bigint`, `ecart_da bigint`, `note`, `created_at`, `updated_at`; index `(shop_id, business_date)`                                                                                                               |

Functions/triggers: `public.touch_updated_at()` (plpgsql, sets `new.updated_at = now()`), applied as
`before update` trigger on all eight tables via a `do $$ … foreach` loop (drops then recreates
`touch_<table>`).

RLS: same loop enables RLS on the eight tables, `revoke all … from anon`, `grant select, insert,
update, delete … to authenticated`, then creates four policies per table — `<table>_select_own`,
`_insert_own` (`with check (shop_id = auth.uid())`), `_update_own` (using + with check), `_delete_own`
(using). A second loop then **drops `_delete_own` and revokes `delete`** on `shop_settings`, `sales`,
`sale_lines`, `sale_payments`, `cash_movements`, `day_closings` (products/variants keep delete).

---

## `002_security_hardening.sql` — durable PIN rate limiting

Table `public.pin_attempts`:

- `ip_hash text PK` with `check char_length between 16 and 128`,
- `window_start timestamptz default now()`, `attempts integer >= 0 default 0`,
- `blocked_until timestamptz NULL`.
- Index `pin_attempts_window_start_idx` on `window_start`.

Access: RLS enabled with no policy; `revoke all` from `public`, `anon`, `authenticated`; grants
select/insert/update/delete to `service_role` only.

Functions (all `plpgsql`, `security definer`, `set search_path = public, pg_temp`, service role only):

| Function                    | Returns  | Behaviour                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pin_rate_check(p_ip_hash)` | `jsonb`  | Read-only. Malformed hash → `{allowed:false,retry_after:0}`. Active `blocked_until` → `allowed:false` + remaining seconds; else `allowed:true`.                                                                                                                                                                                                                                  |
| `pin_rate_failure(...)`     | `jsonb`  | `insert … on conflict do nothing`, then `select … for update` (race-free across Edge instances). If blocked → returns remaining block without counting. Otherwise: no row / window ≥15 min old → restart (attempts 1); attempts < 6 and window ≥60 s old → restart; else increment. Then `attempts >= 10` → +5 min block, `>= 6` → +60 s block. Returns `{allowed,retry_after}`. |
| `pin_rate_success(...)`     | `jsonb`  | Deletes the row for a valid-length hash; returns `{allowed:true,retry_after:0}`.                                                                                                                                                                                                                                                                                                 |
| `pin_rate_cleanup()`        | `bigint` | Deletes rows with `window_start <= now() - 24 h` and no active block; returns deleted count.                                                                                                                                                                                                                                                                                     |

Privileges: `revoke all` on the four functions from `public` and from `anon, authenticated`, then
`grant execute … to service_role`. Comments on the table and each function; ends with
`notify pgrst, 'reload schema'`.

Rule in one line: 6 failures / 60 s → 60 s block; the 10th failure in a 15-min streak → 5 min; a success
clears the row. `api/_lib/pin.ts` calls `pin_rate_failure` as its counter and `pin_rate_success` to
clear (`pin_rate_check` exists for the documented pre-check but is not used by the current client).

---

## `002_sale_cancel_kind.sql` — traceable correction of a mistaken sale

Adds `sales.cancel_kind text` with `check (cancel_kind in ('refund','mistake'))` (nullable) and a column
comment.

Semantics: `NULL` = historical cancellation (return/refund, cash movement written, payment stays in the
cash drawer); `'refund'` = the same, explicitly typed; `'mistake'` = sale entered by error — excluded
from Bilans and Caisse, no cash movement, kept in the Journal as a trace and restorable. No policy or
privilege change.

---

## `003_optional_variant_cost.sql` — purchase cost may be unknown

`alter table public.variants alter column cost_price_da drop not null`; drops the auto-named
`variants_cost_price_da_check` and re-adds it as `check (cost_price_da is null or cost_price_da >= 0)`.

`NULL` means "Coût à définir": the sale leaves Fayda / Ras El Mal until the owner fills the cost in
Réglages. `sale_lines.cost_da` was already nullable in 001 (the snapshot).

---

## `004_shop_credentials.sql` — changeable server-side PIN

Table `public.shop_credentials`:

- `shop_email text primary key` (the Supabase auth email, matches `SHOP_EMAIL` in Vercel),
- `pin_hash text not null` (`pbkdf2$sha256$<iterations>$<saltHex>$<hashHex>`),
- `updated_at timestamptz not null default now()`.

Comments on table and columns; RLS enabled with **no policy**; `revoke all` from `public`/`anon`/
`authenticated`; `grant select, insert, update, delete … to service_role`; `notify pgrst, 'reload
schema'`.

Precedence documented in the file and implemented in `api/_lib/pin.ts`: a row always wins;
`ACCESS_CODE_HASH` bootstraps only while the table is empty; a database error fails closed (503), never
falls back to the env hash. Rollout order: apply before deploying the API that reads it.

---

## `005_categories_and_family.sql` — custom categories + line snapshot

1. **`products.family` is no longer a fixed list.** A `do $$` loop over `pg_constraint` drops every
   CHECK on `public.products` whose definition mentions `family` (never guesses the auto-generated
   name). The column remains the category identifier (kept for IndexedDB, backups, PostgREST).
2. **`shop_settings.categories jsonb not null default '[]'`** + constraint
   `shop_settings_categories_array check (jsonb_typeof(categories) = 'array')` (drop-if-exists first).
   `[]` means "default categories", supplied by the domain, never copied into SQL. The client sends the
   column as soon as it has a local list, including the default list, so a deletion reaches the cloud.
3. **`sale_lines.category_id text`** (nullable, no CHECK, no FK): snapshot of the category at sale time.
   Old lines stay NULL; the domain falls back to the product's category, then the emblem.

No policy, privilege, index or trigger change. Strictly additive and re-runnable. Deploy order: before
the build that syncs categories, otherwise PostgREST 400s settings writes, custom-category products and
every sale line (unknown `category_id`); the outbox replays them, nothing is lost.

---

## `006_linked_shop.sql` — owner ↔ linked shop (read-only bridge)

1. **`public.shop_links`**: `owner_id uuid → auth.users cascade`, `linked_id uuid → auth.users cascade`,
   `label text not null default 'Boutique 2'`, `created_at`, `primary key (owner_id, linked_id)`,
   `check (owner_id <> linked_id)`. Index `shop_links_linked_idx (linked_id)`. Comments on table and
   `label`.
   Access: RLS on; `revoke all` from `anon` and `authenticated`; `grant select … to authenticated`;
   policy `shop_links_select_owner for select using (owner_id = auth.uid())`. No insert/update/delete
   policy — provisioning is service-role only (`scripts/provision-linked-shop.mjs`).
2. **`public.linked_shop_id() returns uuid`** — `sql`, `stable`, `security definer`,
   `search_path = public, pg_temp`: `select linked_id from shop_links where owner_id = auth.uid() order
by created_at limit 1`. `revoke all` from public/anon; `grant execute` to authenticated.
3. **`public.linked_catalogue() returns jsonb`** — `plpgsql`, `stable`, `security definer`. Resolves the
   caller as the **linked** shop (`where linked_id = auth.uid()`); if none, returns
   `{shopName:null, dayStartHour:0, categories:[], products:[], variants:[]}` instead of an error. Else
   returns:
   - `shopName`, `dayStartHour`, `categories` from the owner's `shop_settings`;
   - `products[]`: `id, nameFr, nameAr, family, emblem, pinned, sortOrder, createdAt, updatedAt`, ordered
     by `(sort_order, created_at, id)`;
   - `variants[]`: `id, productId, sizeLabel, sellPriceDa, availability, isDefault, sortOrder, updatedAt`,
     ordered by `(sort_order, id)`.
     `cost_price_da` is **never named** in the function body. `revoke all` from public/anon; `grant
execute` to authenticated.
4. **Additive owner reads** — a `do $$` loop creates `<table>_select_linked for select using (exists
(select 1 from shop_links l where l.owner_id = auth.uid() and l.linked_id = shop_id))` on
   `shop_settings`, `sales`, `sale_lines`, `sale_payments`. No insert/update/delete policy for linked
   rows. Ends with `notify pgrst, 'reload schema'`.

---

## `007_stock.sql` — shared stock as a signed-delta ledger

Table `public.stock_movements`:

| Column                     | Type / constraint                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------- |
| `id`                       | `uuid primary key`                                                                                       |
| `shop_id`                  | `uuid not null → auth.users cascade`                                                                     |
| `stock_id`                 | `text not null check in ('stock1','stock2')`                                                             |
| `variant_id`               | `uuid not null`, **no FK** (the linked shop has no `variants`; a ledger must survive catalogue deletion) |
| `delta_qty`                | `integer not null`                                                                                       |
| `kind`                     | `text check in ('vente','commande','reception','inventaire','transfert')`                                |
| `active`                   | `boolean not null default true`                                                                          |
| `deactivated_by`           | `text NULL check in ('cancel','exchange','delivered')`                                                   |
| `sale_id`, `sale_line_id`  | `uuid NULL`, **no FK** (trace, not dependency)                                                           |
| `to_stock_id`              | `text NULL check in ('stock1','stock2')`                                                                 |
| `note`                     | `text`                                                                                                   |
| `business_date`            | `date not null`                                                                                          |
| `created_at`, `updated_at` | `timestamptz default now()`                                                                              |

Constraints: `stock_movements_transfer` (a `transfert` must carry a different non-null `to_stock_id`
and a negative `delta_qty`; every other kind must have `to_stock_id IS NULL`), `stock_movements_delta`
(`kind = 'inventaire' or delta_qty <> 0` — an inventory count may be 0, meaning "this cell is counted"),
`stock_movements_deactivated_by`, `stock_movements_kind_check`. The last two are dropped/re-added
idempotently, and `deactivated_by` is also re-added with `add column if not exists` so the file replays
on a database created from the first version. Comments on the table and on `variant_id`, `active`,
`deactivated_by`.

Indexes: `(shop_id, business_date)`, `(shop_id, variant_id)`, `(shop_id, sale_line_id)`. Trigger
`touch_stock_movements before update` → `public.touch_updated_at()`.

Access: RLS on; `revoke all from anon`; `grant select, insert, update … to authenticated`;
`revoke delete`. Policies: `stock_movements_select_own` / `_insert_own` / `_update_own`
(`shop_id = auth.uid()`, insert with check, update using + with check) and the additive
`stock_movements_select_linked` (owner reads the linked shop's ledger). **No reverse policy and no RPC**:
the employee never reads the owner's quantities. No monetary column exists, by design. Ends with
`notify pgrst, 'reload schema'`.

---

## `008_variant_options.sql` — Couleurs / Nuances

Adds ten nullable columns, no rewrite, no constraint, no index, no policy, no trigger:

- `public.variants`: `option_family`, `option_family_ar`, `option_label`, `option_label_ar`,
  `option_hex`;
- `public.sale_lines`: the same five (snapshot at sale time).

Comments on `variants.option_family` ("Famille de couleur (« Beige »). NULL = article sans couleur"),
`variants.option_label` (the shade exactly as typed) and `sale_lines.option_label` (the ticket keeps its
shade).

Recreates `public.linked_catalogue()` with the **same body as 006** plus the five option fields per
variant — `optionFamily`, `optionFamilyAr`, `optionLabel`, `optionLabelAr`, `optionHex` (camelCase) —
and still no `cost_price_da`. Grants: `revoke all` from public/anon, `grant execute` to authenticated.
Comment on the function; `notify pgrst, 'reload schema'`.

A nuance **is** a variant: same `variant_id`, price, cost, nature and stock line. The five fields are
tri-state (`absent` = never coloured, `null` = removed); the file itself adds no CHECK, the client guard
(SPEC §6.3) distinguishes "no shade" from "column missing". Deploy before the V4 build.

---

## File inventory

| File                            | Exports/creates                                                                                                                                                                                           | Role                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `001_initial_schema.sql`        | 8 tables (`shop_settings`, `products`, `variants`, `sales`, `sale_lines`, `sale_payments`, `cash_movements`, `day_closings`), 8 indexes, `touch_updated_at()`, 8 triggers, 4 policies/table minus deletes | Base schema, `updated_at` maintenance, own-row RLS, no hard delete on money/stock-bearing rows. |
| `002_security_hardening.sql`    | `pin_attempts`, 1 index, `pin_rate_check`, `pin_rate_failure`, `pin_rate_success`, `pin_rate_cleanup`, grants                                                                                             | Durable PIN rate limiting shared by all Edge instances.                                         |
| `002_sale_cancel_kind.sql`      | `sales.cancel_kind` + CHECK + comment                                                                                                                                                                     | `refund` vs `mistake` cancellation semantics.                                                   |
| `003_optional_variant_cost.sql` | nullable `variants.cost_price_da`, replaced CHECK                                                                                                                                                         | Purchase cost may be unknown ("Coût à définir").                                                |
| `004_shop_credentials.sql`      | `shop_credentials` table + comments + service-role grants                                                                                                                                                 | PBKDF2 PIN hash store, DB over env precedence.                                                  |
| `005_categories_and_family.sql` | `family` CHECK dropped, `shop_settings.categories` + array CHECK, `sale_lines.category_id`                                                                                                                | Custom categories and the sale-line category snapshot.                                          |
| `006_linked_shop.sql`           | `shop_links`, `linked_shop_id()`, `linked_catalogue()`, 4 `*_select_linked` policies                                                                                                                      | Read-only owner→linked bridge, catalogue without cost.                                          |
| `007_stock.sql`                 | `stock_movements`, 3 indexes, 1 trigger, 3 own policies, `stock_movements_select_linked`                                                                                                                  | Shared stock ledger (quantities only).                                                          |
| `008_variant_options.sql`       | 5 `variants` + 5 `sale_lines` columns, recreated `linked_catalogue()`                                                                                                                                     | Couleurs/Nuances, tri-state, employee payload extended without cost.                            |
| `codemap.md`                    | —                                                                                                                                                                                                         | This file.                                                                                      |
