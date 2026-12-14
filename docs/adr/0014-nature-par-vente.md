# Nature par vente : le vendeur choisit « En stock » ou « Sur Commande » à chaque ligne

Jusqu'ici la nature d'un article (`availability`) était une propriété de la
variante : un lit se vendait toujours en commande, un matelas toujours en pièce.
Le métier réel est mixte : la boutique **achète aussi des lits finis** qui
attendent sur place comme des matelas, et un même modèle peut être vendu un jour
depuis le stock, le lendemain comme commande d'atelier — dans les deux boutiques.
Forcer la nature au catalogue obligeait à dupliquer les produits ou à mentir sur
les mouvements.

Décision : **la nature se choisit par ligne de vente, au comptoir**
(`sale_lines.sale_nature`, migration 009), dans les deux applications, en un tap
dans la feuille de vente. La nature de la variante ne subsiste que comme **défaut
présélectionné** et comme interprète des lignes historiques sans choix explicite.
Changer ce défaut dans Réglages ne réinterprète plus aucun mouvement passé : la
garde « mode verrouillé » de l'ADR 0011/0012 tombe, parce que chaque impact du
registre porte désormais son propre sens.

Le compteur d'une ligne mixte affiche donc **deux nombres** : pièces sur
l'étagère (`vente`/`reception`/transfert, baseline de comptage `shelf`) et
commandes en attente (impacts `commande` actifs + baseline `orders`). Pour que
les deux baselines coexistent sur une même cellule, chaque inventaire porte sa
portée (`stock_movements.count_scope`, migration 009) ; les lignes historiques
sans portée gardent l'interprétation de l'ancien modèle via la nature historique
de la variante (`countScopeOf`, `stock-view.ts`). L'invariant INV-S1 de l'ADR 0013
reste : le total des commandes égale toujours la somme de ses cartes.

Chaque ligne peut porter une **note libre** (`sale_lines.line_note`) — couleur
voulue, remarque — affichée sur la carte de commande du Stock et le ticket. La
note est par ligne, pas par vente : deux lits d'une même vente peuvent avoir
deux couleurs demandées.

## Options considérées

- **Deux produits pour un même lit** (un « en stock », un « sur commande ») :
  rejetée — doublons au catalogue, prix divergents, le client ne choisit pas un
  produit mais une disponibilité.
- **Nature par catégorie** : rejetée — une catégorie « Lits » contient des lits
  achetés finis et des lits d'atelier ; la catégorie range, elle ne décide pas.
- **Portée de comptage encodée dans `note`** : rejetée — un marqueur caché dans
  un champ libre se perd au premier nettoyage ; la colonne dédiée coûte une
  migration additive de plus et se lit dans les deux sens.
- **Note unique par vente** : rejetée — la couleur demandée est par lit.

## Conséquences

- `createSale` décide du sens de l'impact par `saleNature` de la ligne, repli
  sur la variante ; `updateLine` re-décide de même quand la nature change au
  Journal ; `backfillStockImpact` suit la ligne réparée.
- La projection (`stock-view.ts`) lit les deux compteurs pour **toute** variante ;
  `buildStockBoard` totalise les pièces comptées de toutes les variantes et les
  commandes de toutes les variantes. La file de premier comptage reste limitée
  aux variantes dont le défaut est `stock` (l'assortiment normal d'étagère).
- Le vendeur choisit la nature exactement comme le propriétaire ; ses impacts
  arrivent au miroir avec leur sens, et ses cartes de commandes existent chez le
  propriétaire avant même que le snapshot lié ait chargé leurs noms.
- Déploiement : appliquer la migration 009 **avant** le build. Le client n'envoie
  les trois colonnes que lorsqu'elles sont présentes ; une base en retard refuse
  uniquement les lignes qui les portent, rejouées ensuite par l'outbox.
- Le catalogue reste la source unique : un produit ou une catégorie créé dans
  Réglages se propage au vendeur par `linked_catalogue()` puis par l'outbox, et
  apparaît dans Vendre et Stock des deux boutiques sans autre changement.
