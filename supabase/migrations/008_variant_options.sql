-- Drahmi — 008 couleurs : familles et nuances nommées.
-- =============================================================================
-- Une famille de couleur (« Beige ») contient des nuances nommées (« Beige
-- sable »). Une nuance EST une variante : même table, même `variant_id`, donc
-- même ligne de stock, même prix, même coût, même nature.
--
-- Migration strictement additive et rejouable :
--   * dix colonnes nullables, aucune réécriture de ligne, aucune contrainte,
--     aucun index, aucune policy, aucune table touchée, aucun trigger ;
--   * `linked_catalogue()` est recréée pour exposer les cinq champs au vendeur
--     et ne sélectionne TOUJOURS PAS `cost_price_da` (ADR 0010) ;
--   * `notify pgrst` expose immédiatement colonnes et fonction à PostgREST.
--
-- Ordre de déploiement : appliquer AVANT de déployer l'application. Une
-- application V4 sur une base 007 reçoit un 400 sur chaque écriture portant une
-- nuance ; l'outbox garde les lignes et les rejoue, mais une lecture cloud ne
-- peut pas distinguer « pas de nuance » de « colonne absente » : voir la garde
-- client du SPEC §6.3, qui reste obligatoire même avec le bon ordre.
--
-- Fichier nommé `008_variant_options.sql` par le plan V4 (le SPEC le désigne
-- aussi sous `008_color_options.sql` : c'est le même contenu, un seul fichier
-- doit exister dans supabase/migrations/).
-- =============================================================================

alter table public.variants
  add column if not exists option_family text;
alter table public.variants
  add column if not exists option_family_ar text;
alter table public.variants
  add column if not exists option_label text;
alter table public.variants
  add column if not exists option_label_ar text;
alter table public.variants
  add column if not exists option_hex text;

alter table public.sale_lines
  add column if not exists option_family text;
alter table public.sale_lines
  add column if not exists option_family_ar text;
alter table public.sale_lines
  add column if not exists option_label text;
alter table public.sale_lines
  add column if not exists option_label_ar text;
alter table public.sale_lines
  add column if not exists option_hex text;

comment on column public.variants.option_family is
  'Famille de couleur (« Beige »). NULL = article sans couleur.';
comment on column public.variants.option_label is
  'Nuance nommée (« Beige sable »), exactement telle que saisie.';
comment on column public.sale_lines.option_label is
  'Instantané de la nuance au moment de la vente : le ticket garde sa couleur.';

-- ---------------------------------------------------------------------------
-- Catalogue en lecture seule pour le vendeur : MÊME corps que 006:97-164,
-- plus les cinq champs de couleur. Les clés JSON sont en camelCase : le
-- client les lit ainsi (vendeur-catalogue.ts, parseCataloguePayload).
-- `cost_price_da` n'est jamais nommée : la colonne n'est pas filtrée côté
-- client, elle n'est pas sélectionnée (ADR 0010).
-- ---------------------------------------------------------------------------
create or replace function public.linked_catalogue()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_settings public.shop_settings;
begin
  select l.owner_id
    into v_owner
  from public.shop_links l
  where l.linked_id = auth.uid()
  order by l.created_at
  limit 1;

  if v_owner is null then
    return jsonb_build_object(
      'shopName', null,
      'dayStartHour', 0,
      'categories', '[]'::jsonb,
      'products', '[]'::jsonb,
      'variants', '[]'::jsonb
    );
  end if;

  select * into v_settings
  from public.shop_settings s
  where s.shop_id = v_owner;

  return jsonb_build_object(
    'shopName', v_settings.shop_name,
    'dayStartHour', coalesce(v_settings.day_start_hour, 0),
    'categories', coalesce(v_settings.categories, '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'nameFr', p.name_fr,
        'nameAr', p.name_ar,
        'family', p.family,
        'emblem', p.emblem,
        'pinned', p.pinned,
        'sortOrder', p.sort_order,
        'createdAt', p.created_at,
        'updatedAt', p.updated_at
      ) order by p.sort_order, p.created_at, p.id)
      from public.products p
      where p.shop_id = v_owner
    ), '[]'::jsonb),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id,
        'productId', v.product_id,
        'sizeLabel', v.size_label,
        'sellPriceDa', v.sell_price_da,
        'availability', v.availability,
        'isDefault', v.is_default,
        'sortOrder', v.sort_order,
        'updatedAt', v.updated_at,
        'optionFamily', v.option_family,
        'optionFamilyAr', v.option_family_ar,
        'optionLabel', v.option_label,
        'optionLabelAr', v.option_label_ar,
        'optionHex', v.option_hex
      ) order by v.sort_order, v.id)
      from public.variants v
      where v.shop_id = v_owner
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.linked_catalogue() from public;
revoke all on function public.linked_catalogue() from anon;
grant execute on function public.linked_catalogue() to authenticated;

comment on function public.linked_catalogue() is
  'Catalogue de la boutique propriétaire, sans aucun prix d''achat. Lecture seule.';

notify pgrst, 'reload schema';
