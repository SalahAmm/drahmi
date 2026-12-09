-- Drahmi — 006 boutique liée : un propriétaire, un vendeur, deux tiroirs.
-- =============================================================================
-- Le propriétaire (compte A) peut LIRE les ventes d'une boutique liée (compte B)
-- et l'employé de B peut lire le catalogue de A — sans jamais recevoir un prix
-- d'achat. Rien n'est modifié : aucune table, aucune colonne et aucune policy
-- existante ne bouge. Tout est additif et rejouable.
--
-- Choix de conception (ADR 0010) :
--   * La boutique liée ne contient AUCUN coût : pas de lignes `variants`, et
--     `sale_lines.cost_da` reste nul. Un nombre qui n'existe pas ne peut pas
--     fuir, et l'employé ne peut pas le lire même avec la clé anon.
--   * `linked_catalogue()` ne nomme jamais `cost_price_da` : la colonne n'est
--     pas seulement filtrée côté client, elle n'est pas sélectionnée.
--   * Le propriétaire ne peut pas écrire dans la boutique liée : aucune policy
--     insert/update/delete n'est ajoutée, et aucun RPC d'écriture n'existe.
--     C'est l'employé qui encaisse et corrige, dans sa propre application.
--
-- Ordre de déploiement : cette migration peut être appliquée avant OU après le
-- déploiement de l'application. Sans elle, le client lit `shop_links` en erreur
-- et affiche simplement « aucune boutique liée » ; avec elle, l'application
-- actuelle (qui n'interroge pas ces objets) n'est pas affectée.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Le lien entre les deux boutiques.
--
-- Une ligne = « owner_id peut lire linked_id ». La contrainte d'égalité
-- interdit qu'une boutique se lie à elle-même, et les FK nettoient le lien si
-- un compte est supprimé. Aucun client ne peut écrire cette table : elle est
-- provisionnée avec la clé service role (scripts/provision-linked-shop.mjs).
-- ---------------------------------------------------------------------------
create table if not exists public.shop_links (
  owner_id uuid not null references auth.users (id) on delete cascade,
  linked_id uuid not null references auth.users (id) on delete cascade,
  label text not null default 'Boutique 2',
  created_at timestamptz not null default now(),
  primary key (owner_id, linked_id),
  constraint shop_links_not_self check (owner_id <> linked_id)
);

comment on table public.shop_links is
  'Lien propriétaire -> boutique liée (lecture seule). Écriture service role uniquement.';
comment on column public.shop_links.label is
  'Nom affiché dans l''onglet du propriétaire, ex. « Boutique 2 ».';

create index if not exists shop_links_linked_idx on public.shop_links (linked_id);

alter table public.shop_links enable row level security;
revoke all on public.shop_links from anon;
revoke all on public.shop_links from authenticated;
-- Le propriétaire lit son propre lien ; personne d'autre ne voit la table.
grant select on public.shop_links to authenticated;

drop policy if exists shop_links_select_owner on public.shop_links;
create policy shop_links_select_owner on public.shop_links
  for select using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. Helper : la boutique liée de l'appelant (propriétaire).
--
-- Utilisé par l'application pour cibler sa lecture, et par les policies
-- additives ci-dessous. `security definer` + `search_path` figé : la fonction
-- lit la table de liaison sans dépendre des droits du rôle appelant.
-- ---------------------------------------------------------------------------
create or replace function public.linked_shop_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select l.linked_id
  from public.shop_links l
  where l.owner_id = auth.uid()
  order by l.created_at
  limit 1
$$;

revoke all on function public.linked_shop_id() from public;
revoke all on function public.linked_shop_id() from anon;
grant execute on function public.linked_shop_id() to authenticated;

comment on function public.linked_shop_id() is
  'Boutique liée que le propriétaire appelant peut lire, ou NULL.';

-- ---------------------------------------------------------------------------
-- 3. Catalogue en lecture seule pour le vendeur.
--
-- L'appelant est la boutique LIÉE (le vendeur) : la fonction remonte la
-- boutique qui la détient et renvoie son catalogue. `cost_price_da` n'est
-- jamais nommée ici : le client ne peut pas la recevoir, même en inspectant
-- la réponse. Une boutique non liée reçoit une charge vide, jamais une erreur.
--
-- Le tri est stable (sort_order, created_at, id) : le miroir local du vendeur
-- est identique d'un rafraîchissement à l'autre.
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
        'updatedAt', v.updated_at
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

-- ---------------------------------------------------------------------------
-- 4. Lecture additive côté propriétaire.
--
-- Une policy PERMISSIVE supplémentaire : PostgreSQL combine les policies
-- permissives avec OR. Les policies `*_select_own` d'origine ne sont ni
-- supprimées ni réécrites, donc une erreur ici ne peut que priver l'onglet
-- « Boutique 2 » de données — jamais casser la lecture de la boutique propre.
--
-- Aucune policy insert/update/delete n'est ajoutée pour les boutiques liées :
-- le propriétaire reste en lecture seule sur ces tables.
-- ---------------------------------------------------------------------------
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'shop_settings', 'sales', 'sale_lines', 'sale_payments'
  ]
  loop
    execute format(
      'drop policy if exists "%1$s_select_linked" on public.%1$I',
      table_name
    );
    execute format(
      'create policy "%1$s_select_linked" on public.%1$I for select using (
         exists (
           select 1 from public.shop_links l
           where l.owner_id = auth.uid() and l.linked_id = shop_id
         )
       )',
      table_name
    );
  end loop;
end;
$$;

-- Ask PostgREST to expose the new table and functions immediately. Without it
-- a manual SQL-editor run can leave them unknown (404) for a few minutes.
notify pgrst, 'reload schema';
