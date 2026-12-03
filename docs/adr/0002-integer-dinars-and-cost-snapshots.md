# Argent en entiers de dinars, coût snapshoté

Toutes les sommes sont des entiers de DA (`bigint` côté Postgres, `number` entier côté TypeScript). Chaque ligne de vente conserve `cost_price_da` au moment de la création, ainsi que les libellés et la taille. Modifier le catalogue ne réécrit donc jamais la _Fayda_ passée.

**Conséquences :** aucun calcul flottant sur l'argent ; les ventes d'articles supprimés restent lisibles ; un coût inconnu (`null`) marque la vente « Coût à définir » et l'exclut de la _Fayda_ jusqu'à saisie. Une vente annulée est exclue de la _Fayda_ et son remboursement ne rejoue pas la marge : le mouvement `remboursement` ne porte que la sortie de caisse, jamais un `marginDelta` (sinon la perte serait comptée deux fois).

## Options considérées

- Coût lu depuis le catalogue à l'affichage : rejeté, une hausse de prix fournisseur falsifierait l'historique.
- Flottants avec arrondi d'affichage : rejeté, risque de dérive et de litige sur 1 DA.
