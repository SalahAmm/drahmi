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

## Déblocage et Réglages local-first

Trois causes expliquaient l'attente à l'ouverture de l'application :

1. **Vérification réseau à chaque code.** L'écran de verrouillage appelait `/api/verify-pin` avant d'ouvrir : hors couverture, chaque déverrouillage attendait le délai réseau, alors que l'appareil savait déjà que le code était bon.
2. **Le portail Réglages rejouait le chemin d'acceptation complet.** Le second code (Réglages) refaisait session, import et synchronisation avant d'afficher l'écran, pour un simple contrôle d'accès local.
3. **Aucun marqueur d'import cloud.** Un appareil déjà provisionné relançait la comparaison et l'import complet du snapshot cloud à chaque déverrouillage : lecture disque, réécriture puis synchronisation.

Le correctif est local-first de bout en bout :

- Au dernier déverrouillage en ligne, l'appareil conserve un **vérificateur** dérivé du code. Les ouvertures suivantes vérifient le code **sur l'appareil**, immédiatement ; la session cloud est rafraîchie **en arrière-plan**. Un refus réseau n'empêche plus d'entrer, et la vérification serveur reste la seule autorité pour créer ou remplacer ce vérificateur : changer le code en ligne invalide l'ancien.
- **Réglages** vérifie le code **localement**, sans réseau, sans écriture de session, sans import ni re-dérivation PBKDF2 : l'écran s'affiche immédiatement, même en mode avion.
- `Settings.remoteImportedAt` est un marqueur **local, jamais poussé** : une fois le snapshot cloud importé, l'appareil ne le retire plus à chaque ouverture. Seul un appareil réellement neuf (aucune vente, aucune écriture en attente, réglages intacts) autorise encore un import automatique ; la restauration manuelle reste le chemin explicite.

## Politique de shimmer

Le chargement d'un écran ne montre plus de roue qui tourne. À la place, un **skeleton shimmer** (`Skeleton`, utilitaire `.shimmer`) :

- blocs neutres aux dimensions finales (fond `secondary`, rayons et hauteurs de la carte réelle) : zéro saut de mise en page à l'arrivée du contenu ;
- balayage horizontal en boucle de 1,6 s (`--animate-shimmer`, `ease-in-out`), porté par le `transform` d'un `::after` — jamais de blur ni de largeur animée, donc pas de repaint plein écran ;
- blocs `aria-hidden`, information portée par un libellé de chargement (`auth.checking`, en `sr-only`) ;
- `prefers-reduced-motion` fige le balayage (animation coupée, opacité 0,5) ;
- une action déjà lancée garde son spinner dans son bouton ; un contenu qui arrive utilise un skeleton. Jamais de roue plein écran.

Ces corrections retirent des allers-retours réseau du chemin critique : elles ne changent pas les frames, elles suppriment l'attente avant la première frame utile.

## Budgets cibles (téléphone réel)

- Démarrage à froid : < 2 s jusqu'à l'écran de code.
- Changement d'onglet : réponse < 100 ms, aucune frame > 100 ms.
- Fiche de vente : < 250 ms.
- 1 000 ventes : Journal toujours fluide.
- Aucun long task > 50 ms en usage courant (iPhone 17 Pro Max).

## Reste à valider

- Test sur l'iPhone 17 Pro Max réel : démarrage, 10 changements d'onglet, 5 ouvertures de fiche, 3-tap sale, arabe, hors-ligne.
- Mesurer sur l'iPhone réel le temps d'ouverture du code et des Réglages en mode avion (vérificateur local) et vérifier qu'aucune roue de chargement ne subsiste.
- Si le téléphone réel stutters encore, profiler Safari puis cibler : `layoutId` des filtres/dock, `backdrop-blur` permanent, purge des animations d'entrée. Ne pas dégrader le design avant d'avoir cette mesure.
- Profil « low-power » Android (désactiver blur/animations) non activé pour l'instant : l'iPhone est la cible, l'Android reste utilisable en best-effort.
