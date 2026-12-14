# Stock visible simple : un total par variante, les cartes de commandes font foi

Le registre signé de l'ADR 0011 est juste, mais sa surface rendait le stock
illisible pour l'opérateur : un mur de « Non compté » par cellule, un lit dont
le nombre se cachait tant qu'il n'était pas compté, des commandes vendues dans
l'autre réserve invisibles depuis l'onglet par défaut, et un total qui pouvait
contredire la liste des acheteurs (baseline négative écrêtée à zéro). L'opérateur
ne pouvait pas répondre à la question la plus simple : **à qui appartient ce lit ?**

La décision 0013 conserve le registre entier — mouvements signés, deux réserves
partagées, le vendeur choisit toujours, zéro montant, miroir `linkedStock` en
lecture seule, aucun changement de schéma (IndexedDB reste en v2, aucune migration
SQL) — et remplace la couche de lecture par **une seule projection**
(`src/domain/stock-view.ts`) : une ligne visible par variante (modèle × taille ×
nuance), **un seul total** pour les deux réserves sur l'écran d'accueil, les
réserves reléguées à deux lignes discrètes **dans la fiche**.

L'invariant produit est **INV-S1** : pour un lit,
`total affiché === Σ cartes de commandes actives + quantité anonyme`.
Total et liste partagent un seul prédicat (`isCardImpact` : `commande` actif et
positif), donc ils ne peuvent pas diverger — y compris après livraison,
annulation, suppression d'erreur, rétablissement et échange de taille, chacun
couvert par un test de séquence. Le nombre d'un lit est **toujours affiché**,
compté ou non ; une baseline négative héritée est lue hors total comme
« N commandes à vérifier » (`unexplainedQty`), jamais écrêtée en silence.

Trois commandes manquantes sont ajoutées sans aucun nouveau `kind` ni nouvelle
valeur `deactivated_by` (la contrainte SQL 007 les interdit, et un ancien build
doit relire la base sans perte) : **Retirer** (réception négative, étagère
comptée uniquement), **Annuler la dernière** (désactive la dernière action
manuelle de la variante, jamais un impact de vente), **Réparer** (backfill de
l'impact manquant d'une vente de lit, id déterministe `saleLineId`).
Deux corrections : une réception écrit toujours un delta `reception` (jamais une
baseline `inventaire` qui effaçait les mouvements antérieurs), et compter un lit
sous ses commandes nommées est refusé (`StockCountNeedsReconciliation`) — la
fiche réconcilie en marquant les livraisons, ou l'opérateur confirme que les
commandes sont encore là.

Le premier comptage devient un **parcours guidé** (`FirstCountSheet`) : une
cellule à la fois, « Passer » autorisé, un compteur qui ne fait que descendre.
Les lits n'y figurent jamais : leur quantité est le carnet de commandes, connu
sans comptage. L'accueil n'a plus d'onglets par réserve ; la fiche s'ouvre sur
la réserve du dernier choix de vente de l'appareil, chaque carte de commande
porte sa réserve et sa boutique, et un bandeau signale un miroir Boutique 2
jamais synchronisé au lieu d'afficher un vide silencieux.

## Options considérées

- **Compteur absolu par cellule** : rejeté (ADR 0011) — deux appareils hors ligne
  s'écraseraient en dernier-écrit-gagne.
- **Nouvelle table de commandes** : rejetée — la vente porte déjà acheteur, état
  et livraison ; la carte est une jointure pure sur l'impact `commande`.
- **Nouveau `kind` « sortie » / nouveau `deactivated_by` « undo »** : rejetés —
  migration SQL requise et outbox bloquée en 400 tant que la base n'est pas migrée ;
  le rollback doit rester un simple redéploiement.
- **Garder les onglets par réserve sur l'accueil** : rejeté — c'est la cause directe
  des commandes invisibles (onglet par défaut ≠ réserve de la vente).
- **Réécrire le registre** : rejeté — il est sain ; seul l'écran était muet.

## Conséquences

- `buildStockBoard` est la seule lecture des écrans Stock ; `pendingQtyOf` devient
  un lecteur historique (tests anciens, diagnostics) et n'est plus affiché.
- 0013 **remplace** dans 0011 : « En commande » sans chiffre avant comptage ;
  la baseline négative écrêtée avec avertissement ; l'écran principal par réserve ;
  l'obligation « à compter » par cellule sans parcours ; la réception-baseline.
  0013 **conserve** d'0011 : registre additif signé, deux réserves partagées,
  choix du vendeur, zéro montant, vendeur aveugle aux quantités, ids déterministes,
  miroir en lecture seule, aucune migration.
- Limites connues : le nom d'un acheteur Boutique 2 reste best-effort (snapshot de
  l'onglet Boutique 2 ; sinon la carte dit « Boutique 2 ») ; la réparation des ventes
  sans impact est limitée aux 90 derniers jours ; réconcilier un comptage de lit
  est une action manuelle explicite, jamais automatique.
