# Décisions d'architecture (ADR)

Chaque décision structurante de Drahmi est enregistrée ici, une décision par fichier, numérotée `0001-<slug>.md`.

## Format

Une décision se raconte en une à trois phrases : le contexte, le choix, le pourquoi. Sections optionnelles (`## Options considérées`, `## Conséquences`) seulement quand elles ajoutent quelque chose.

Une décision est enregistrée seulement si elle est **difficile à inverser**, **surprenante sans contexte** et **le résultat d'un vrai arbitrage**.

## Journal

- [0001 — Local-first : IndexedDB + outbox](./0001-local-first-indexeddb-outbox.md)
- [0002 — Argent en entiers de dinars, coût snapshoté](./0002-integer-dinars-and-cost-snapshots.md)
- [0003 — Code à 7 chiffres → session Supabase mono-boutique](./0003-pin-to-supabase-session.md)
- [0004 — Bilingue FR/AR complet, français simple](./0004-bilingual-fr-ar-simple-french.md)
- [0005 — Graphiques SVG sur mesure](./0005-bespoke-svg-charts.md)
- [0006 — Suppression traçable d'une vente saisie par erreur](./0006-vente-supprimee-erreur-saisie.md)
