# Performance — measured on Drahmi

Objectif : une navigation fluide sur l'iPhone 17 Pro Max du frère, avec un repli propre sur un vieux Android. Aucune modification serveur/base.

## Méthode

- Build de production local (`VITE_ALLOW_LOCAL=1` pour le mode démo), URL `/?preview=1&demo=1`.
- Chromium avec UA Android 10, viewport 360×800, CPU throttling 1× / 6× / 10× (approximation d'un vieux téléphone, pas une mesure réelle du GPU).
- WebKit avec viewport iPhone 440×956 (`isMobile`, DPR 3) pour le chemin Safari.
- Mesures : FCP, temps jusqu'à l'accueil, frames rAF, long tasks, ouverture de la feuille de vente.

## Résultat avant / après (optimisations rendu + formatage)

| Mesure                                            |    Avant |        Après |
| ------------------------------------------------- | -------: | -----------: |
| Chromium 6× — frame moyenne (changement d'onglet) | 125,5 ms |  **20,5 ms** |
| Chromium 6× — frame p95                           |   250 ms |    **50 ms** |
| Chromium 6× — ouverture fiche de vente            | 1 071 ms |   **707 ms** |
| Chromium 6× — FCP                                 | 1 708 ms | **1 348 ms** |
| Chromium 6× — pire long task au démarrage         |   887 ms |   **386 ms** |
| WebKit iPhone — frame moyenne                     |  48,3 ms |  **30,3 ms** |
| WebKit iPhone — frame p95                         |   128 ms |    **99 ms** |
| WebKit iPhone — fiche de vente                    |   186 ms |   **164 ms** |
| WebKit iPhone — nœuds DOM                         |      574 |      **420** |

Le Chromium non bridé reste à 60 fps (16,7 ms/frame). WebKit headless n'est pas un iPhone 17 Pro Max ; la validation finale se fait sur le téléphone réel.

## Changements

- Les onglets Journal/Bilans sont chargés et montés **à la première visite**, puis mémorisés : changer d'onglet ne re-rend plus les trois écrans.
- Réglages est chargé à la demande ; les autres onglets sont préchargés après l'accueil.
- `ProductCard` est mémorisé ; l'ouverture de la fiche de vente ne re-rend plus toute la grille.
- Les formateurs `Intl.NumberFormat` sont créés une fois (plus de `new Intl...` par montant).
- Après un envoi cloud, seul l'état de la file est relu, plus tout le snapshot IndexedDB.

## Budgets cibles (téléphone réel)

- Démarrage à froid : < 2 s jusqu'à l'écran de code.
- Changement d'onglet : réponse < 100 ms, aucune frame > 100 ms.
- Fiche de vente : < 250 ms.
- 1 000 ventes : Journal toujours fluide.
- Aucun long task > 50 ms en usage courant (iPhone 17 Pro Max).

## Reste à valider

- Test sur l'iPhone 17 Pro Max réel : démarrage, 10 changements d'onglet, 5 ouvertures de fiche, 3-tap sale, arabe, hors-ligne.
- Si le téléphone réel stutters encore, profiler Safari puis cibler : `layoutId` des filtres/dock, `backdrop-blur` permanent, purge des animations d'entrée. Ne pas dégrader le design avant d'avoir cette mesure.
- Profil « low-power » Android (désactiver blur/animations) non activé pour l'instant : l'iPhone est la cible, l'Android reste utilisable en best-effort.
