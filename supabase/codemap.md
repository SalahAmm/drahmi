# supabase/

## Responsibility

The Postgres/Supabase half of Drahmi: the schema every cloud write lands in, the RLS that scopes each
shop to `auth.uid()`, the server-only tables that back the PIN gate, the read-only bridges between the
owner shop and the linked shop, and the starter catalogue used to open the real boutique.

`supabase/seed.sql` is the **starter catalogue** (My Life Mattress: 12 matelas + 18 lits, 30 models,
114 sizes). The `migrations/` folder is documented file by file in
[`migrations/codemap.md`](./migrations/codemap.md); this atlas covers the database as a whole and the
seed.

## Design

**One shop = one Supabase auth user.** Every business row carries `shop_id uuid references
auth.users(id) on delete cascade`, and the base policies are `shop_id = auth.uid()` for
select/insert/update. There is no multi-tenant join table: the "tenant" is the auth user.

**Twelve tables, four families:**

| Family       | Tables                                                                                                            | Notes                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Commerce     | `shop_settings`, `products`, `variants`, `sales`, `sale_lines`, `sale_payments`, `cash_movements`, `day_closings` | Money is `bigint` dinars only (`*_da`), never numeric/float.           |
| Stock ledger | `stock_movements`                                                                                                 | Signed deltas, **no monetary column**; two reserves `stock1`/`stock2`. |
| Linked shop  | `shop_links`                                                                                                      | Owner → linked account, read-only for the owner, service-role writes.  |
| Server-only  | `pin_attempts`, `shop_credentials`                                                                                | RLS on with **no policy**, no grants to `anon`/`authenticated`.        |

**Conventions that hold across the schema**

- `money = integer dinars` in `bigint`; `cost_price_da` is the only nullable cost (003) because the
  supplier's price list has selling prices only.
- `updated_at` is maintained by `public.touch_updated_at()` + `before update` triggers on every
  business table (001; 007 adds its own trigger).
- **No hard delete for sales**: 001 revokes `delete` and drops the delete policy on `shop_settings`,
  `sales`, `sale_lines`, `sale_payments`, `cash_movements`, `day_closings`; 007 revokes `delete` on
  `stock_movements`. A mistake is `sales.cancel_kind = 'mistake'` (002), never a `DELETE`.
- Migrations are **forward-only and re-runnable**: `if not exists`, constraint drop-then-add, loops over
  `pg_constraint`, and `notify pgrst, 'reload schema'` at the end of each functional migration.
- **Invariant of the linked shop**: no purchase cost may exist there — no `variants` rows,
  `sale_lines.cost_da` null, and `linked_catalogue()` never names `cost_price_da`. The stock ledger
  contains no money for the same reason: it is exposed cross-shop.
- JSON payloads are `jsonb` and shape-checked (`shop_settings.categories` must be an array).
- Realtime is not used; the client syncs through PostgREST + an outbox and reads mirrors.

**RLS at a glance**

| Table                                                   | Own rows                         | Linked shop read                      | Extra                                    |
| ------------------------------------------------------- | -------------------------------- | ------------------------------------- | ---------------------------------------- |
| `shop_settings`, `sales`, `sale_lines`, `sale_payments` | CRUD (delete revoked)            | `*_select_linked` (006)               | owner reads linked rows, never writes    |
| `products`, `variants`                                  | CRUD                             | —                                     | employee gets the catalogue via RPC only |
| `cash_movements`, `day_closings`                        | CRUD (delete revoked)            | —                                     | owner-only money surfaces                |
| `stock_movements`                                       | select/insert/update (no delete) | `stock_movements_select_linked` (007) | no reverse policy                        |
| `shop_links`                                            | owner select only                | —                                     | service-role provisioning                |
| `pin_attempts`, `shop_credentials`                      | —                                | —                                     | service role only, RLS with no policy    |

**Seed shape.** Three idempotent inserts, deterministic UUIDs, no auth user creation:

1. guard: `raise exception` when `auth.users` is empty (the shop user must be created in Supabase Auth
   first);
2. `shop_settings` for the **first** auth user (`order by created_at limit 1`), `on conflict do nothing`
   — name `Literie & Lits`, `fr`, `system`, `da`, `day_start_hour 0`, `float_da 0`, `onboarded false`;
3. 30 `products` (ids `…0101`–`…0130`), 12 `matelas` then 18 `lits`, bilingual `name_fr`/`name_ar`,
   French/Arabic emblems, `pinned false`, `sort_order` = index;
4. 114 `variants` (ids `…0201`+), priced per size, `cost_price_da` **always NULL** ("Coût à définir"),
   `availability` = 60 `stock` / 54 `commande`, `is_default` on the model's default size.

`seed.sql` is generated, never hand-edited: `scripts/generate-seed-sql.mjs` reads
`src/data/catalogue.json` and rewrites the file (same UUID scheme, same NULL costs, skips sizes the model
does not offer). An existing production catalogue is completed on device by `mergeCatalogue()` and
pushed through the outbox, not by SQL.

## Flow

**Bring-up order (a human runs these once in the Supabase SQL editor or CLI):**

```
001_initial_schema.sql
002_security_hardening.sql      (server-only PIN limiter)
002_sale_cancel_kind.sql        (traceable mistake deletion)
003_optional_variant_cost.sql   (cost may be unknown)
004_shop_credentials.sql        (changeable PIN, BEFORE deploying /api/change-pin)
005_categories_and_family.sql   (BEFORE the build that syncs categories)
006_linked_shop.sql             (additive; app unaffected without it)
007_stock.sql                   (additive; outbox replays if absent)
008_variant_options.sql         (BEFORE the V4 build that writes colours)
seed.sql                        (after the auth user exists)
```

Both `002_*` files share the prefix but touch nothing in common: one adds `sales.cancel_kind`, the
other adds the rate-limit ledger and RPCs. Run both.

**Runtime write path.** The browser writes IndexedDB first, then the outbox pushes to PostgREST with the
user's session (`apikey` = anon, `authorization` = access token). Parents precede children
(`shop_settings`/`products` before `variants`, `sales` before `sale_lines`/`sale_payments`,
`stock_movements` independent). RLS rejects any row whose `shop_id` is not `auth.uid()`.

**Runtime read paths.** Own shop: plain PostgREST selects. Linked shop (owner): additive
`*_select_linked` policies on settings/sales/lines/payments/stock plus `shop_links`. Employee
catalogue: `rpc/linked_catalogue` only — it returns camelCase JSON and no cost. Employee unlock:
`/api/verify-pin` reads `shop_credentials` with the service role, never with the browser session.

**Backups.** `scripts/backup-cloud.mjs` (nightly CI) exports `shop_settings`, `products`, `variants`,
`stock_movements`, `sales`, `sale_lines`, `sale_payments`, `cash_movements`, `day_closings` in that
parent-first order with the service role. Note it does not export `shop_links` / `shop_credentials` /
`pin_attempts` in the current script, although the runbook describes the nightly export as including
`shop_links`.

## Integration

- **Client mapping.** `src/data/adapter.ts` maps each entity to its table (`stock_movement →
stock_movements`, settings → `shop_settings`, etc.), lists the synced tables for pull, and performs the
  outbox upserts. `src/data/linked-shop.ts` reads `shop_links` + linked sales; `src/data/stock-link.ts`
  reads linked `stock_movements` into the dedicated `linkedStock` mirror; `src/data/vendeur-catalogue.ts`
  calls `rpc/linked_catalogue`.
- **Edge functions.** `api/_lib/pin.ts` depends on `pin_attempts` RPCs and `shop_credentials`;
  `api/change-linked-pin.ts` reads `shop_links`; `api/verify-pin.ts` signs in the one auth user.
- **Deployment.** Migrations are applied manually, **before** the matching build (runbook §Déploiement).
  The Vercel project holds `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY`; the browser
  bundle only receives `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`.
- **Verification.** `scripts/verify-catalogue.mjs` checks the seeded catalogue against
  `src/data/catalogue.json`; `scripts/verify-linked-shop.mjs` proves the RLS invariants (no cost, no
  cross writes); `scripts/backfill-pin-credential.mjs` writes the first `shop_credentials` row.

## File inventory

| File                                                | Exports/creates                                                                          | Role                                                                                              |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `supabase/seed.sql`                                 | 1 guard block, `shop_settings` (1 row), `products` (30), `variants` (114)                | Starter catalogue for the real shop; idempotent by UUID, all purchase costs NULL. Generated file. |
| `supabase/codemap.md`                               | —                                                                                        | This file.                                                                                        |
| `supabase/migrations/001_initial_schema.sql`        | 8 tables, 8 indexes, `touch_updated_at()`, 8 triggers, RLS policies, delete revocation   | Base schema and own-row RLS.                                                                      |
| `supabase/migrations/002_security_hardening.sql`    | `pin_attempts` + index, `pin_rate_check/failure/success/cleanup`, grants                 | Durable PIN rate limiting (service role only).                                                    |
| `supabase/migrations/002_sale_cancel_kind.sql`      | `sales.cancel_kind` + check + comment                                                    | Distinguishes `refund` (cash movement) from `mistake` (traceable, no cash movement).              |
| `supabase/migrations/003_optional_variant_cost.sql` | `variants.cost_price_da` nullable, new check                                             | "Coût à définir" — unknown purchase cost.                                                         |
| `supabase/migrations/004_shop_credentials.sql`      | `shop_credentials` table, comments, RLS no-policy grants                                 | Changeable server-side PIN hash store.                                                            |
| `supabase/migrations/005_categories_and_family.sql` | drops `products.family` CHECK, adds `shop_settings.categories`, `sale_lines.category_id` | Custom categories (≤32) and the category snapshot on a sale line.                                 |
| `supabase/migrations/006_linked_shop.sql`           | `shop_links`, `linked_shop_id()`, `linked_catalogue()`, 4 additive select policies       | Owner reads the linked shop; employee reads the catalogue without any cost.                       |
| `supabase/migrations/007_stock.sql`                 | `stock_movements` + 3 indexes + trigger, own RLS, `stock_movements_select_linked`        | Shared stock as a signed-delta ledger, no money, no delete.                                       |
| `supabase/migrations/008_variant_options.sql`       | 5 `variants` columns, 5 `sale_lines` columns, `linked_catalogue()` recreated             | Couleurs/Nuances (`option_*`), tri-state, still no cost in the employee payload.                  |
| `supabase/migrations/codemap.md`                    | —                                                                                        | File-by-file atlas of every migration (tables, columns, RPCs, policies).                          |
