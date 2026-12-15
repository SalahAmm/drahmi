# Décisions d'architecture (ADR)

Chaque décision structurante de Drahmi est enregistrée ici, une décision par fichier, numérotée `0001-<slug>.md`.

## Format

Une décision se raconte en une à trois phrases : le contexte, le choix, le pourquoi. Sections optionnelles (`## Options considérées`, `## Conséquences`) seulement quand elles ajoutent quelque chose.

Une décision est enregistrée seulement si elle est **difficile à inverser**, **surprenante sans contexte** et **le résultat d'un vrai arbitrage**.

## Journal

- [0001 — Local-first : IndexedDB + outbox](./0001-local-first-indexeddb-outbox.md)
- [0002 — Argent en entiers de dinars, coût snapshoté](./0002-integer-dinars-and-cost-snapshots.md)
- [0003 — Code à 6 chiffres → session Supabase mono-boutique](./0003-pin-to-supabase-session.md)
- [0004 — Bilingue FR/AR complet, français simple](./0004-bilingual-fr-ar-simple-french.md)
- [0005 — Graphiques SVG sur mesure](./0005-bespoke-svg-charts.md)
- [0006 — Suppression traçable d'une vente saisie par erreur](./0006-vente-supprimee-erreur-saisie.md)
- [0007 — Catégories personnalisées, catégorie snapshotée](./0007-categories-personnalisees.md)
- [0008 — « Ras El Mal » renommé « Prix d'achat », alias internes](./0008-prix-achat.md)
- [0009 — Icônes produits : Hugeicons](./0009-icones-hugeicons.md)
- [0010 — Deuxième boutique : vendeur en lecture seule](./0010-boutique-liee-vendeur.md)
- [0011 — Stock partagé : registre, deux réserves, source choisie](./0011-stock-deux-reserves.md)
- [0012 — Couleurs et nuances : une nuance est une variante](./0012-couleurs-et-nuances.md)
- [0013 — Stock visible simple : un total par variante, les cartes de commandes font foi](./0013-stock-visible-simple.md)
- [0014 — Nature par vente : le vendeur choisit « En stock » ou « Sur Commande » à chaque ligne](./0014-nature-par-vente.md)
- [0015 — Stock facile : une réserve à la fois, deux boîtes visibles](./0015-stock-par-reserve-et-sections.md)
- [0016 — Navigation produit d'abord : un produit, un endroit, barre collante](./0016-stock-navigation-produit-dabord.md)
- [0017 — Reçu après comptage : l'arrivée prime sur l'horloge de l'autre téléphone](./0017-stock-recu-apres-comptage.md)
- [0018 — Stock : tous les produits du catalogue visibles sans recherche](./0018-stock-tous-les-produits-visibles.md)

L'ADR 0004 reste un document historique : ses exemples de vocabulaire comptoir (`رأس المال`) ont été renommés depuis (voir 0008).
