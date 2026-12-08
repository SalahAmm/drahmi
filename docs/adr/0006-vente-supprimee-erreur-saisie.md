# Suppression traçable d'une vente saisie par erreur

Une vente enregistrée par erreur (mauvaise touche, doublon) doit disparaître des **Bilans** et de la **Caisse** sans jamais être effacée : la ligne reste en base, marquée `cancel_kind = 'mistake'`, et les formules d'argent la traitent comme annulée. Aucun mouvement de caisse n'est créé, car l'argent de cette vente n'a jamais existé ; ses paiements sont donc exclus de la **Caisse Attendue**, contrairement à un retour qui garde son paiement et son remboursement, lesquels s'annulent. La suppression est réversible (toast puis Journal), refusée pour une vente à perte, et laisse une trace lisible dans le **Journal**.

## Options considérées

- **Suppression dure** (effacer vente, lignes et paiements) : rejetée, elle viole la règle « aucune suppression dure » et casserait la synchronisation incrémentale.
- **Remboursement** (mouvement de caisse négatif) : rejeté, il ferait apparaître une sortie de caisse pour de l'argent qui n'a jamais été encaissé, et ferait passer une erreur de saisie pour un retour client.
- **Suppression par ligne** : rejetée, une vente n'a qu'un paiement ; retirer une ligne rendrait le **Reste** et la caisse ambigus.

## Conséquences

- Nouvelle colonne `sales.cancel_kind` (`supabase/migrations/002_sale_cancel_kind.sql`) ; `null` = annulation classique, y compris toutes les lignes existantes.
- Seule une suppression envoie `cancel_kind` au cloud : une vente normale et un remboursement gardent le payload historique, donc une migration non encore appliquée ne bloque jamais les ventes ni les retours du quotidien.
- Toute annulation porte un type explicite en local (`refund` ou `mistake`) : un retour enregistré après une suppression rétablie réécrit `refund`, il ne peut donc jamais être relu comme une erreur.
- À l'import cloud, le type est normalisé : un type sur une vente non annulée est ignoré, et un mouvement de remboursement prouve un retour même si la colonne est restée sur `mistake` (téléphone resté sur une ancienne version en cache).
- `cancelKind` est optionnel dans les sauvegardes : une ancienne copie reste lue comme un retour, sans migration de données.
- Une vente dont le coût d'achat est encore inconnu reste supprimable : elle n'est pas encore une **Perte** connue. Seule une marge négative (ou une ligne sous son coût) bloque la suppression.
- Les clôtures déjà enregistrées ne sont jamais recalculées : seule la caisse du jour courant ignore le paiement supprimé.
