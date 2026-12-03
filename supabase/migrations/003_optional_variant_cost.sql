-- 003 — purchase cost can be unknown.
-- The price list from the supplier only contains selling prices; the owner
-- enters his own purchase costs later. NULL means "Coût à définir" and removes
-- the sale from Fayda/Ras El Mal until the cost is resolved.

alter table public.variants
  alter column cost_price_da drop not null;

alter table public.variants
  drop constraint if exists variants_cost_price_da_check;

alter table public.variants
  add constraint variants_cost_price_da_check
  check (cost_price_da is null or cost_price_da >= 0);
