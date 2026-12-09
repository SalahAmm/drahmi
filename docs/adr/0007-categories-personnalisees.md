# Catégories personnalisées dans les Réglages, catégorie snapshotée sur la ligne de vente

Les catégories de produit sont un réglage de la boutique, pas une table métier : elles vivent dans `Settings.categories`, sérialisées en `shop_settings.categories` (`jsonb`) côté Supabase. `Product.family` reste l'identifiant de catégorie (champ historique conservé pour IndexedDB, les sauvegardes et la colonne `products.family`) ; une famille **est** une catégorie. Trois identifiants stables (`matelas`, `lits`, `autre`) ne sont jamais supprimables et restent renommables ; une catégorie personnalisée (`crypto.randomUUID()`, 32 au maximum) ne se supprime que si aucun produit ne l'utilise. Chaque ligne de vente conserve `SaleLine.categoryId`, l'identifiant de sa catégorie **au moment de la vente** : les filtres de Vendre et de Bilans restent justes après un changement de catégorie ou la suppression d'un produit. Les lignes antérieures n'ont pas d'instantané : elles retombent, dans cet ordre, sur la catégorie actuelle du produit puis sur l'emblème (`categoryOfEmblem`), sans jamais réécrire l'historique.

## Options considérées

- **Table `categories` dédiée** : rejetée. Elle ajouterait une entité, des policies RLS, un ordre de synchronisation parent/enfant et une migration de données pour un réglage que la boutique entière partage déjà via `shop_settings`.
- **Stocker le nom de la catégorie dans la ligne de vente** : rejeté. Un renommage laisserait deux libellés contradictoires dans les bilans ; l'identifiant snapshoté suffit, le libellé est résolu à l'affichage.
- **Rétro-remplir les catégories des anciennes lignes** : rejeté. La catégorie d'une vente passée n'est pas connue avec certitude ; la deviner depuis le produit actuel réécrirait l'histoire. Le repli produit puis emblème est explicite et stable.
- **Supprimer une catégorie utilisée** : rejeté. Les produits deviendraient orphelins ; l'interface bloque et annonce le nombre de modèles concernés.

## Conséquences

- Migration `supabase/migrations/005_categories_and_family.sql` : suppression du `check` sur `products.family` (par balayage de `pg_constraint`, sans deviner son nom), ajout de `shop_settings.categories` (`jsonb not null default '[]'`) et de `sale_lines.category_id` (`text`, nullable).
- `[]` signifie « catégories par défaut » : les trois catégories de base sont toujours fournies par le domaine, jamais recopiées en base. Le client envoie la colonne dès que sa liste locale existe (toujours après l'initialisation) : supprimer la dernière catégorie personnalisée atteint donc le cloud sous forme de liste par défaut, au lieu de laisser l'ancienne liste ressusciter à la restauration. Un appareil ancien qui ne connaît pas la colonne l'omet et ne l'écrase jamais.
- Tant que la migration n'est pas exécutée, l'application locale fonctionne, mais PostgREST refuse une catégorie personnalisée dans `products` ou `shop_settings` **et chaque nouvelle ligne de vente** (colonne `category_id` inconnue) : l'outbox garde ces lignes en attente et les rejoue plus tard, rien n'est perdu.
- Les filtres de Vendre et de Bilans, le sélecteur de catégorie de la fiche produit et les compteurs de modèles lisent `resolveCategories()` ; aucune liste de catégories n'est écrite en dur dans les écrans.
- Les anciennes lignes de vente n'ont pas d'instantané : leur classement peut suivre le produit s'il existe encore. Aucun backfill n'est prévu.
