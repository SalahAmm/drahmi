# Local-first : IndexedDB + outbox idempotente

La vente doit réussir même dans une boutique sans réseau. Toutes les écritures (produit, vente, paiement, sortie de caisse, clôture) sont d'abord persistées dans IndexedDB, puis poussées par une outbox (`UUIDv4`, `updated_at`, retries) vers le cloud quand il est configuré. Aucun écran d'écriture n'attend le réseau.

**Conséquences :** le mode local est le mode par défaut, Supabase est une sauvegarde/synchronisation optionnelle ; la file est inspectable dans Réglages ; les insertions sont idempotentes par UUID. La synchronisation pousse les parents avant les enfants (contraintes de clé étrangère), enregistre `attempts`/`lastError`, se relance au prochain passage ou à l'événement `online`, et n'abandonne jamais un élément en silence.

## Options considérées

- API directe à chaque action : rejetée, une vente bloquée par le réseau renvoie le patron au carnet.
- Cache lecture + écriture directe : rejetée, ne protège pas la vente au moment où elle compte.
