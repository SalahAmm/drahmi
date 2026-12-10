-- Drahmi — 007 stock : registre de mouvements, deux réserves, aucune colonne monétaire.
-- =============================================================================
-- Le stock vit uniquement dans la boutique propriétaire. Il couvre deux réserves
-- physiques fixes (« stock1 », « stock2 ») que les deux boutiques partagent :
-- le vendeur de la boutique liée enregistre ses ventes sous SA boutique, et le
-- propriétaire lit ces lignes par une policy additive — exactement comme pour
-- les ventes de la migration 006.
--
-- Pourquoi un registre de deltas et non un compteur absolu :
--   deux appareils peuvent vendre le même article hors ligne. Un compteur
--   absolu synchronisé par upsert serait écrasé en dernier-écrit-gagne et une
--   vente serait perdue. Des mouvements signés à identifiants déterministes
--   s'additionnent. La quantité affichée est toujours la somme des mouvements.
--
-- Pourquoi AUCUNE colonne d'argent :
--   la policy de lecture croisée expose des lignes entières ; un montant s'y
--   trouverait lisible par la boutique liée, ce que l'ADR 0010 interdit.
--   Ce registre ne contient que des quantités, un type et des identifiants.
--
-- Migration strictement additive et rejouable : aucune table, colonne, policy
-- ou fonction de 001–006 n'est modifiée. Sans elle, l'outbox garde les lignes
-- en attente et les rejoue (rien n'est perdu) ; avec elle, l'application
-- actuelle (qui n'interroge pas ces objets) n'est pas affectée.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Le registre.
--
-- `variant_id` n'a VOLONTAIREMENT aucune clé étrangère :
--   * la boutique liée n'a aucune ligne `variants` (ADR 0010) et doit pourtant
--     écrire ses propres mouvements ;
--   * un registre doit survivre à la suppression d'un modèle du catalogue.
-- `sale_id` / `sale_line_id` ne sont pas des FK pour la même raison logique :
-- le registre est une trace, pas une dépendance du catalogue.
-- ---------------------------------------------------------------------------
create table if not exists public.stock_movements (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  stock_id text not null check (stock_id in ('stock1', 'stock2')),
  variant_id uuid not null,
  delta_qty integer not null,
  kind text not null check (kind in ('vente', 'commande', 'reception', 'inventaire', 'transfert')),
  active boolean not null default true,
  -- Raison d'une désactivation : une vente annulée/erreur doit être réactivée
  -- par un rétablissement ; un échange vers une taille fabriquée à la commande
  -- ne doit jamais l'être (l'article est déjà retourné à l'étagère).
  deactivated_by text,
  sale_id uuid,
  sale_line_id uuid,
  to_stock_id text check (to_stock_id in ('stock1', 'stock2')),
  note text,
  business_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stock_movements_transfer check (
    (kind = 'transfert' and to_stock_id is not null and to_stock_id <> stock_id and delta_qty < 0)
    or (kind <> 'transfert' and to_stock_id is null)
  ),
  -- Un inventaire peut valoir 0 : c'est le marqueur « cette cellule est comptée ».
  constraint stock_movements_delta check (kind = 'inventaire' or delta_qty <> 0),
  constraint stock_movements_deactivated_by
    check (deactivated_by is null or deactivated_by in ('cancel', 'exchange', 'delivered'))
);

-- La colonne `deactivated_by` a été ajoutée après la première application de
-- cette migration en production : ce bloc la rend rejouable sur une base
-- existante. Le `drop constraint`/`add constraint` est idempotent.
alter table public.stock_movements add column if not exists deactivated_by text;
alter table public.stock_movements drop constraint if exists stock_movements_deactivated_by;
alter table public.stock_movements add constraint stock_movements_deactivated_by
  check (deactivated_by is null or deactivated_by in ('cancel', 'exchange', 'delivered'));

-- Le type `commande` (lit vendu, commande en attente, positive) est arrivé avec
-- la version « lits en commande ». Même schéma idempotent pour la contrainte de
-- type : une base déjà migrée reçoit la valeur sans être recréée.
alter table public.stock_movements drop constraint if exists stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('vente', 'commande', 'reception', 'inventaire', 'transfert'));

comment on table public.stock_movements is
  'Registre du stock : mouvements signés par réserve et par variante. Aucune colonne monétaire.';
comment on column public.stock_movements.variant_id is
  'Variante du catalogue propriétaire. Sans FK : la boutique liée n''a pas de lignes variants.';
comment on column public.stock_movements.active is
  'Impact de vente actif. Passe à faux quand la vente est annulée ou supprimée par erreur.';
comment on column public.stock_movements.deactivated_by is
  'Raison de la désactivation : cancel (rétablissable) ou exchange (jamais réactivé par un rétablissement).';

create index if not exists stock_movements_shop_date_idx
  on public.stock_movements (shop_id, business_date);
create index if not exists stock_movements_shop_variant_idx
  on public.stock_movements (shop_id, variant_id);
create index if not exists stock_movements_shop_line_idx
  on public.stock_movements (shop_id, sale_line_id);

-- ---------------------------------------------------------------------------
-- 2. updated_at (motif de 001, local à la nouvelle table).
-- ---------------------------------------------------------------------------
drop trigger if exists touch_stock_movements on public.stock_movements;
create trigger touch_stock_movements before update on public.stock_movements
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 3. RLS : chaque boutique ne voit et n'écrit que ses propres lignes.
--    Le journal est immuable côté client : aucune suppression.
-- ---------------------------------------------------------------------------
alter table public.stock_movements enable row level security;
revoke all on public.stock_movements from anon;
grant select, insert, update on public.stock_movements to authenticated;
revoke delete on public.stock_movements from authenticated;

drop policy if exists stock_movements_select_own on public.stock_movements;
create policy stock_movements_select_own on public.stock_movements
  for select using (shop_id = auth.uid());

drop policy if exists stock_movements_insert_own on public.stock_movements;
create policy stock_movements_insert_own on public.stock_movements
  for insert with check (shop_id = auth.uid());

drop policy if exists stock_movements_update_own on public.stock_movements;
create policy stock_movements_update_own on public.stock_movements
  for update using (shop_id = auth.uid()) with check (shop_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Lecture additive côté propriétaire (motif exact de 006:184-207).
--
-- Policy permissive supplémentaire : PostgreSQL combine les permissives avec
-- OR. La policy `*_select_own` n'est ni supprimée ni réécrite, donc une erreur
-- ici ne peut que priver l'onglet Stock des mouvements de la boutique liée —
-- jamais casser la lecture de la boutique propre.
--
-- Aucune policy insert/update/delete n'est ajoutée pour la boutique liée : le
-- propriétaire reste en lecture seule chez elle.
-- ---------------------------------------------------------------------------
drop policy if exists stock_movements_select_linked on public.stock_movements;
create policy stock_movements_select_linked on public.stock_movements
  for select using (
    exists (
      select 1 from public.shop_links l
      where l.owner_id = auth.uid() and l.linked_id = shop_id
    )
  );

-- Aucune policy inverse : le vendeur ne consulte pas le stock du propriétaire.
-- Un RPC de lecture n'existe pas non plus (le vendeur n'affiche aucune quantité).

-- Expose immédiatement la table à PostgREST (motif de 006:209-211).
notify pgrst, 'reload schema';
