-- Drahmi — 009 nature par vente, note de ligne, portée de comptage.
-- =============================================================================
-- ADR 0014 : la nature (En stock / Sur Commande) se choisit PAR LIGNE DE VENTE,
-- pas seulement par variante. Un même lit peut être vendu depuis une pièce en
-- stock ou comme commande d'atelier, dans les deux boutiques.
--
--   * `sale_lines.sale_nature` : 'stock' | 'commande' | null (historique).
--     Aucune contrainte check : une valeur inconnue est ignorée par le client,
--     qui retombe sur la nature de la variante (robustesse ascendante).
--   * `sale_lines.line_note` : note libre du comptoir (couleur voulue…).
--   * `stock_movements.count_scope` : 'shelf' | 'orders' | null — ce qu'un
--     inventaire a compté, pour que les deux baselines coexistent sur une
--     même cellule mixte.
--
-- Migration strictement additive et rejouable : trois colonnes nullables,
-- aucune réécriture, aucune contrainte, aucun index, aucune policy.
-- `notify pgrst` expose immédiatement les colonnes à PostgREST.
--
-- Ordre de déploiement : appliquer AVANT de déployer l'application. Le client
-- n'envoie ces colonnes que lorsqu'elles sont présentes (payload tri-état
-- comme 008) : une base en retard refuse uniquement les lignes qui les
-- portent, l'outbox les rejoue après migration.
-- =============================================================================

alter table public.sale_lines
  add column if not exists sale_nature text;
alter table public.sale_lines
  add column if not exists line_note text;

alter table public.stock_movements
  add column if not exists count_scope text;

notify pgrst, 'reload schema';
