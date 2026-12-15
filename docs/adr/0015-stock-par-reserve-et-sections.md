# Stock facile : une réserve à la fois, deux boîtes visibles

L'accueil combiné de l'ADR 0013 (un seul total par variante, réserves reléguées
dans la fiche) et le compteur principal qui basculait selon le **Mode de vente**
par défaut rendaient la question la plus simple impossible : « combien de lits
finis ai-je dans le Stock 1, et lesquels sont en commande dans le Stock 2 ? »
Un lit acheté fini — défaut `Sur Commande`, jamais vendu en pièce — n'avait ni
compteur étagère à l'accueil ni action de comptage dans sa fiche : ses pastilles
de réserve affichaient des commandes, pas des pièces.

Décision (2026-12-14, option recommandée validée) : l'accueil Stock montre
**une réserve à la fois** (sélecteur Stock 1 / Stock 2 mémorisé sur l'appareil,
Stock 1 au premier lancement), puis **deux sections toujours visibles** —
« En stock » (pièces comptées de cette réserve, rupture comprise) et
« Sur Commande » (commandes en attente de cette réserve) — plus une troisième
section **repliée** « Pas encore compté ». Une même variante peut figurer dans
les deux sections : chaque ligne porte un seul nombre, celui de la réserve
choisie, et l'autre réserve est nommée en micro-ligne quand elle a une valeur
— jamais cachée en silence. La fiche affiche les **deux compteurs de la réserve
active** en cartes tapables ; la carte tapée (ou la section d'origine) décide
des actions proposées. L'étagère est actionnable pour toute variante, y compris
un lit au défaut `Sur Commande` sans aucun mouvement de pièce antérieur ; les
cartes d'acheteurs suivent la réserve active. Historique, annulation de la
dernière action et réparation vivent dans un « Détails » replié. Le premier
comptage guidé est borné à la réserve affichée et couvre toute cellule
étagère jamais comptée de cette réserve. Les onglets de catégories disparaissent
de cet écran (la recherche et l'ordre catalogue suffisent) ; ailleurs, les
catégories sont inchangées.

Rien du registre ne change : mouvements signés et scopés (ADR 0014), INV-S1
(`orderTotal === Σ cartes + anonyme`, par réserve comme au total), nature par
ligne de vente, choix du stock par le vendeur, zéro montant, miroir
`linkedStock` en lecture seule, vendeur aveugle aux quantités, aucune migration.
La projection ajoutée (`sectionsOfReserve`, `src/domain/stock-view.ts`) est pure.

## Options considérées

- **Onglets « En stock » / « Sur Commande »** : rejeté — un état caché se
  confond avec un état vide ; l'opérateur doit voir les deux boîtes sans chercher.
- **Une ligne, deux compteurs côte à côte** : rejeté — deux nombres sur une
  ligne reposent la question « lequel je compte ? » que la fiche doit trancher.
- **Garder l'accueil combiné de 0013** : rejeté — c'est la confusion rapportée :
  un total sans réserve ne répond ni « où ? » ni « à vendre ou en commande ? ».

## Conséquences

- 0015 **remplace** dans 0013 : l'accueil à total combiné sans onglets par
  réserve ; le nombre de commandes toujours affiché à l'accueil (désormais :
  section Sur Commande seulement si > 0, sinon la variante attend dans
  « Pas encore compté ») ; le premier comptage limité aux défauts `stock` ;
  le hero combiné et sa progression. 0015 **conserve** d'0013/0014 : registre,
  cartes de commandes, réconciliation à la baisse, commandes Retirer / Annuler
  la dernière / Réparer, parcours guidé, scopes de comptage, INV-S1.
- Les hooks QA changent : `data-stock-tab` vaut la réserve affichée
  (et non plus `total`), chaque carte porte `data-stock-section`, la section
  « Pas encore compté » est repliée par défaut (son CTA premier comptage
  n'existe qu'une fois ouverte). `data-stock-quantity` garde son sens par
  section : pièces comptées, commandes en attente, ou `uncounted`.
- Critère d'acceptation : en ≤ 2 taps et sans explication — « combien de
  Niva 180 dans le Stock 1 ? », « qui a commandé le Niva 180 du Stock 2 ? »,
  « 2 matelas sont arrivés : ajoute-les au Stock 1 ».
