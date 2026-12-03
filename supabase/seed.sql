-- Drahmi — starter catalogue for Literie & Lits.
-- Requires the single shop user to exist (Supabase Auth → Users → Add user).
-- Idempotent: re-running it never duplicates rows.

do $$
begin
  if not exists (select 1 from auth.users) then
    raise exception 'Create the shop user in Supabase Auth before running seed.sql';
  end if;
end;
$$;

insert into public.shop_settings (shop_id, shop_name, language, theme, currency, day_start_hour, float_da, onboarded)
select id, 'Literie & Lits', 'fr', 'system', 'da', 0, 0, false
from auth.users
order by created_at
limit 1
on conflict (shop_id) do nothing;

insert into public.products (id, shop_id, name_fr, name_ar, family, emblem, pinned, sort_order)
select
  seed.id,
  (select id from auth.users order by created_at limit 1),
  seed.name_fr,
  seed.name_ar,
  seed.family,
  seed.emblem,
  seed.pinned,
  seed.sort_order
from (
  values
    ('00000000-0000-4000-8000-000000000101'::uuid, 'Matelas Ortho Confort', 'مرتبة طبية مريحة', 'matelas', 'ortho', true, 0),
    ('00000000-0000-4000-8000-000000000102'::uuid, 'Matelas Ressorts Ferme', 'مرتبة سوستات صلبة', 'matelas', 'springs', false, 1),
    ('00000000-0000-4000-8000-000000000103'::uuid, 'Matelas Enfant Doux', 'مرتبة أطفال ناعمة', 'matelas', 'kids', false, 2),
    ('00000000-0000-4000-8000-000000000104'::uuid, 'Lit Capitonné', 'سرير كابيتوني', 'lits', 'capitonne', true, 3),
    ('00000000-0000-4000-8000-000000000105'::uuid, 'Lit Coffre', 'سرير بصندوق', 'lits', 'coffre', false, 4),
    ('00000000-0000-4000-8000-000000000106'::uuid, 'Sommier & Tête de lit', 'سوميي ورأس سرير', 'lits', 'sommier', false, 5),
    ('00000000-0000-4000-8000-000000000107'::uuid, 'Oreillers & Couettes', 'وسائد وأغطية', 'autre', 'pillow', false, 6)
) as seed (id, name_fr, name_ar, family, emblem, pinned, sort_order)
on conflict (id) do nothing;

insert into public.variants (
  id, shop_id, product_id, size_label, sell_price_da, cost_price_da, availability, is_default, sort_order
)
select
  seed.id,
  (select id from auth.users order by created_at limit 1),
  seed.product_id,
  seed.size_label,
  seed.sell_price_da,
  seed.cost_price_da,
  seed.availability,
  seed.is_default,
  seed.sort_order
from (
  values
    ('00000000-0000-4000-8000-000000000201'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '90×190', 28000::bigint, 20000::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000202'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '140×190', 34000, 25000, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000203'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '160×190', 38000, 28000, 'stock', true, 2),
    ('00000000-0000-4000-8000-000000000204'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '180×200', 46000, 34000, 'stock', false, 3),
    ('00000000-0000-4000-8000-000000000205'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '140×190', 30000, 22000, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000206'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '160×190', 36000, 27000, 'stock', true, 1),
    ('00000000-0000-4000-8000-000000000207'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '180×200', 45000, 34000, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000208'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '90×190', 19000, 14000, 'stock', true, 0),
    ('00000000-0000-4000-8000-000000000209'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '120×190', 24000, 18000, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000210'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '140×190', 55000, 41000, 'commande', false, 0),
    ('00000000-0000-4000-8000-000000000211'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '160×190', 65000, 48000, 'commande', true, 1),
    ('00000000-0000-4000-8000-000000000212'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '180×200', 78000, 58000, 'commande', false, 2),
    ('00000000-0000-4000-8000-000000000213'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '140×190', 62000, 47000, 'commande', false, 0),
    ('00000000-0000-4000-8000-000000000214'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '160×190', 72000, 55000, 'commande', true, 1),
    ('00000000-0000-4000-8000-000000000215'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '140×190', 15000, 11000, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000216'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '160×190', 18000, 13500, 'stock', true, 1),
    ('00000000-0000-4000-8000-000000000217'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, 'Oreiller', 3500, 2200, 'stock', true, 0),
    ('00000000-0000-4000-8000-000000000218'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, 'Couette', 7500, 4800, 'stock', false, 1)
) as seed (id, product_id, size_label, sell_price_da, cost_price_da, availability, is_default, sort_order)
on conflict (id) do nothing;
