-- Drahmi — starter catalogue: My Life Mattress (12 models × 5 sizes).
-- Requires the single shop user to exist (Supabase Auth → Users → Add user).
-- Idempotent for a fresh database. Production existing catalogues are replaced
-- by scripts/apply-catalogue.mjs, not by this file.
--
-- All purchase costs are intentionally NULL ("Coût à définir"): only the shop
-- owner knows them. Fayda stays pending until he enters his costs in Réglages.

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
    ('00000000-0000-4000-8000-000000000101'::uuid, 'Vitality', 'فيتاليتي', 'matelas', 'springs', false, 0),
    ('00000000-0000-4000-8000-000000000102'::uuid, 'Lombostat', 'لومبوستات', 'matelas', 'ortho', false, 1),
    ('00000000-0000-4000-8000-000000000103'::uuid, 'Dynamic', 'ديناميك', 'matelas', 'springs', false, 2),
    ('00000000-0000-4000-8000-000000000104'::uuid, 'Ortho Best', 'أورثو بست', 'matelas', 'ortho', false, 3),
    ('00000000-0000-4000-8000-000000000105'::uuid, 'Magister', 'ماجيستر', 'matelas', 'springs', false, 4),
    ('00000000-0000-4000-8000-000000000106'::uuid, 'Lombago Stop', 'لومباغو ستوب', 'matelas', 'ortho', false, 5),
    ('00000000-0000-4000-8000-000000000107'::uuid, 'Soft Wave', 'سوفت ويف', 'matelas', 'springs', false, 6),
    ('00000000-0000-4000-8000-000000000108'::uuid, 'Visco Life', 'فيسكو لايف', 'matelas', 'custom', false, 7),
    ('00000000-0000-4000-8000-000000000109'::uuid, 'Magic Life', 'ماجيك لايف', 'matelas', 'custom', false, 8),
    ('00000000-0000-4000-8000-000000000110'::uuid, 'Otho Spine', 'أوثو سباين', 'matelas', 'ortho', false, 9),
    ('00000000-0000-4000-8000-000000000111'::uuid, 'El Fakhama', 'الفخامة', 'matelas', 'custom', false, 10),
    ('00000000-0000-4000-8000-000000000112'::uuid, 'El Assala', 'الأصالة', 'matelas', 'custom', false, 11)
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
    ('00000000-0000-4000-8000-000000000201'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '90×190', 14800::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000202'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '120×190', 25500::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000203'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '140×190', 32000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000204'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '160×190', 42000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000205'::uuid, '00000000-0000-4000-8000-000000000101'::uuid, '180×200', 48000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000206'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '90×190', 39000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000207'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '120×190', 48000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000208'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '140×190', 59000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000209'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '160×190', 66000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000210'::uuid, '00000000-0000-4000-8000-000000000102'::uuid, '180×200', 72000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000211'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '90×190', 44000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000212'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '120×190', 58000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000213'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '140×190', 64000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000214'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '160×190', 72000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000215'::uuid, '00000000-0000-4000-8000-000000000103'::uuid, '180×200', 79000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000216'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '90×190', 48000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000217'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '120×190', 68000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000218'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '140×190', 73000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000219'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '160×190', 82000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000220'::uuid, '00000000-0000-4000-8000-000000000104'::uuid, '180×200', 88000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000221'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '90×190', 47000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000222'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '120×190', 65000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000223'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '140×190', 72000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000224'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '160×190', 76000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000225'::uuid, '00000000-0000-4000-8000-000000000105'::uuid, '180×200', 86000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000226'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '90×190', 46000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000227'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '120×190', 65000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000228'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '140×190', 69000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000229'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '160×190', 73000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000230'::uuid, '00000000-0000-4000-8000-000000000106'::uuid, '180×200', 79000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000231'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, '90×190', 29000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000232'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, '120×190', 35000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000233'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, '140×190', 45000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000234'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, '160×190', 49000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000235'::uuid, '00000000-0000-4000-8000-000000000107'::uuid, '180×200', 58000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000236'::uuid, '00000000-0000-4000-8000-000000000108'::uuid, '90×190', 42000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000237'::uuid, '00000000-0000-4000-8000-000000000108'::uuid, '120×190', 62000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000238'::uuid, '00000000-0000-4000-8000-000000000108'::uuid, '140×190', 66000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000239'::uuid, '00000000-0000-4000-8000-000000000108'::uuid, '160×190', 72000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000240'::uuid, '00000000-0000-4000-8000-000000000108'::uuid, '180×200', 79000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000241'::uuid, '00000000-0000-4000-8000-000000000109'::uuid, '90×190', 47000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000242'::uuid, '00000000-0000-4000-8000-000000000109'::uuid, '120×190', 68000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000243'::uuid, '00000000-0000-4000-8000-000000000109'::uuid, '140×190', 72000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000244'::uuid, '00000000-0000-4000-8000-000000000109'::uuid, '160×190', 78000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000245'::uuid, '00000000-0000-4000-8000-000000000109'::uuid, '180×200', 88000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000246'::uuid, '00000000-0000-4000-8000-000000000110'::uuid, '90×190', 52000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000247'::uuid, '00000000-0000-4000-8000-000000000110'::uuid, '120×190', 76000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000248'::uuid, '00000000-0000-4000-8000-000000000110'::uuid, '140×190', 79000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000249'::uuid, '00000000-0000-4000-8000-000000000110'::uuid, '160×190', 88000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000250'::uuid, '00000000-0000-4000-8000-000000000110'::uuid, '180×200', 98000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000251'::uuid, '00000000-0000-4000-8000-000000000111'::uuid, '90×190', 68000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000252'::uuid, '00000000-0000-4000-8000-000000000111'::uuid, '120×190', 108000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000253'::uuid, '00000000-0000-4000-8000-000000000111'::uuid, '140×190', 115000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000254'::uuid, '00000000-0000-4000-8000-000000000111'::uuid, '160×190', 118000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000255'::uuid, '00000000-0000-4000-8000-000000000111'::uuid, '180×200', 128000::bigint, null::bigint, 'stock', false, 4),
    ('00000000-0000-4000-8000-000000000256'::uuid, '00000000-0000-4000-8000-000000000112'::uuid, '90×190', 88000::bigint, null::bigint, 'stock', false, 0),
    ('00000000-0000-4000-8000-000000000257'::uuid, '00000000-0000-4000-8000-000000000112'::uuid, '120×190', 118000::bigint, null::bigint, 'stock', false, 1),
    ('00000000-0000-4000-8000-000000000258'::uuid, '00000000-0000-4000-8000-000000000112'::uuid, '140×190', 142000::bigint, null::bigint, 'stock', false, 2),
    ('00000000-0000-4000-8000-000000000259'::uuid, '00000000-0000-4000-8000-000000000112'::uuid, '160×190', 148000::bigint, null::bigint, 'stock', true, 3),
    ('00000000-0000-4000-8000-000000000260'::uuid, '00000000-0000-4000-8000-000000000112'::uuid, '180×200', 158000::bigint, null::bigint, 'stock', false, 4)
) as seed (id, product_id, size_label, sell_price_da, cost_price_da, availability, is_default, sort_order)
on conflict (id) do nothing;
