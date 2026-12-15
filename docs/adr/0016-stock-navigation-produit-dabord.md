# Stock facile, navigation produit d'abord : un produit, un endroit

Retour terrain sur l'écran ADR 0015 : les deux sections visibles faisaient une
page immense — les commandes en attente étaient enterrées sous toutes les
pièces en stock, le même produit apparaissait deux fois loin l'une de l'autre,
le sélecteur de réserve et la recherche disparaissaient au scroll (on ne savait
plus dans quel stock on comptait), et retrouver un produit par type ou par nom
exigeait de défiler ou de taper son nom au clavier iOS.

Décision (2026-12-14) : **un produit = un endroit**. L'accueil montre une
réserve à la fois, puis **une seule liste** groupée par type (catégories du
catalogue, titres de groupe comme repères), chaque produit une seule fois.
Chaque ligne taille/nuance porte des **pastilles libellées** pour la réserve
choisie — « En stock : 3 » / « Sur commande : 1 » / « À compter » — tapables
séparément : la pastille tapée ouvre la fiche sur la portée correspondante.
Un produit sans aucun compteur actif dans la réserve est masqué de la liste
principale mais reste trouvable par la recherche.

Trois contrôles restent **collants** (sticky) pendant le scroll, sous
l'en-tête de l'application : le sélecteur Stock 1 / Stock 2, la recherche
(avec bouton × d'effacement), et un sélecteur de mode en pastilles —
« Tout », chaque **type** (Matelas, Lits & commandes, catégories
personnalisées), et « Sur commande » (badge du total des commandes de la
réserve). Les commandes sont donc à **un tap** depuis n'importe où.
La recherche matche, au niveau de la ligne : nom du produit FR/AR
(normalisé), taille, famille/nuance FR/AR, et nom de l'acheteur (commandes
de la réserve affichée, des deux boutiques) ; elle prime sur le mode tant
qu'elle est active. Dans la fiche, le sélecteur de réserve passe dans
l'en-tête fixe du drawer et le sous-titre dit la réserve et la portée en
mots simples (« Stock 1 · En stock »).

Rien du registre ne change : mouvements signés et scopés, INV-S1, nature
par vente, choix du stock par le vendeur, zéro montant, vendeur aveugle,
aucune migration. `sectionsOfReserve` reste la projection (totaux par
réserve, file de premier comptage) ; seule sa présentation change.

## Options considérées

- **Sections + barre de saut collante** (garder En stock / Sur Commande en
  deux blocs, ajouter des ancres) : rejeté — le même produit reste éclaté en
  deux endroits distants, et le scroll reste la navigation principale.
- **Tout/catégories en onglets séparés au-dessus d'un hero** : rejeté pour la
  même raison qu'en 0015 (un état caché se confond avec un état vide) — le
  mode « Sur commande » est un filtre de la même liste, pas un second écran.
- **Index alphabétique latéral** : rejeté — catalogue bilingue FR/AR, ~30
  produits : les groupes par type + la recherche suffisent.

## Conséquences

- 0016 **remplace** dans 0015 : les deux sections visibles En stock /
  Sur Commande et la section repliée « Pas encore compté » (devenue pastille
  « À compter » par ligne, dans la carte du produit) ; le bouton de premier
  comptage permanent devient la pastille par ligne + le bouton de la barre
  collante. 0016 **conserve** d'0015/0013/0014 : une réserve à la fois et
  jamais cachée (micro-ligne de l'autre réserve), cartes-compteurs de la
  fiche, « Détails » replié, premier comptage par réserve.
- Les hooks QA changent : `data-stock-section` disparaît ;
  `data-stock-row` est unique par produit, `data-stock-variant-row` porte la
  ligne, `data-stock-pill="shelf|orders"` les pastilles tapables
  (`data-stock-quantity` sur la pastille étagère, `data-stock-order-quantity`
  sur la pastille commandes), `data-stock-sticky-bar` la barre collante,
  `data-stock-mode` les pastilles de mode. Le script QA capture l'écran
  scrollé (barre collante visible) et le mode commandes.
- Critère d'acceptation : sans taper — tap « Lits & commandes », trouver
  le modèle dans une liste courte ; tap « Sur commande », tap la pastille
  du modèle, voir l'acheteur ; tap « Matelas », compter une arrivée en deux taps.
