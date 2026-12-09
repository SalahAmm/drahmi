-- Drahmi — 005 catégories personnalisées + prix d'achat.
-- =============================================================================
-- Les catégories ne sont plus une liste fixe : l'opérateur peut les renommer
-- et en créer (au plus 32). `products.family` reste l'identifiant de catégorie
-- (colonne historique conservée pour IndexedDB, les sauvegardes et PostgREST),
-- mais il n'est plus contraint aux trois valeurs d'origine.
--
-- Aucune donnée n'est supprimée : la migration est strictement additive et
-- peut être rejouée sans erreur.
--
-- Ordre de déploiement : appliquer cette migration AVANT de déployer la version
-- qui synchronise les catégories. Sans elle, PostgREST refuse (400) CHAQUE
-- écriture de réglages (le client envoie la liste des catégories dès qu'il en a
-- une), une catégorie personnalisée dans `products`, ainsi que CHAQUE ligne de
-- vente (colonne `category_id` inconnue) ; l'outbox garde ces lignes en attente
-- et les renvoie plus tard, rien n'est perdu.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Catalogue : `family` devient un identifiant libre.
--
-- La contrainte CHECK d'origine a été créée en ligne dans 001 et PostgreSQL lui
-- a donné un nom automatique (`products_family_check`). On ne devine pas ce
-- nom : on parcourt pg_constraint et on supprime toute contrainte CHECK dont la
-- définition mentionne `family`. Après la première exécution la boucle ne
-- trouve plus rien, donc relancer la migration ne casse rien.
-- ---------------------------------------------------------------------------
do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select conname
    from pg_constraint
    where conrelid = 'public.products'::regclass
      and contype = 'c'
      and position('family' in lower(pg_get_constraintdef(oid))) > 0
  loop
    execute format('alter table public.products drop constraint %I', constraint_name);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Réglages : la liste des catégories possédée par la boutique.
--
-- `[]` signifie « catégories par défaut » (les trois catégories de base sont
-- alors fournies par le domaine, jamais recopiées ici). Le client envoie la
-- colonne dès que sa liste locale existe, y compris la liste par défaut : c'est
-- ce qui permet à la suppression d'une catégorie personnalisée d'atteindre le
-- cloud. Un ancien client qui ne connaît pas la colonne l'omet.
--
-- Le JSON doit toujours être un tableau : une valeur scalaire ou un objet
-- rendrait `resolveCategories()` inutilisable et casserait l'écran Réglages.
-- ---------------------------------------------------------------------------
alter table public.shop_settings
  add column if not exists categories jsonb not null default '[]'::jsonb;

alter table public.shop_settings
  drop constraint if exists shop_settings_categories_array;

alter table public.shop_settings
  add constraint shop_settings_categories_array
  check (jsonb_typeof(categories) = 'array');

-- ---------------------------------------------------------------------------
-- 3. Lignes de vente : instantané de la catégorie au moment de la vente.
--
-- Nullable et sans contrainte CHECK : les catégories sont dynamiques (elles
-- peuvent être supprimées plus tard) et les lignes des anciennes ventes n'ont
-- pas cette valeur. Le domaine retombe alors sur la catégorie du produit, puis
-- sur l'emblème. Aucune ligne existante n'est réécrite.
-- ---------------------------------------------------------------------------
alter table public.sale_lines
  add column if not exists category_id text;
