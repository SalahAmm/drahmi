# Graphiques SVG sur mesure, pas de bibliothèque de charts

Bilans utilise des barres SVG dessinées dans le dépôt (Caisse vs Fayda par jour, composition capital/profit, jauges de part). Chaque barre est un `<g role="button">` focusable au clavier, avec une valeur textuelle et un panneau de détail au tap ; les animations passent par Motion et respectent `prefers-reduced-motion`.

**Conséquences :** contrôle total du rendu (aucun thème de chart importé), bundle plus léger, RTL possible, données accessibles sans couleur seule. En contrepartie, pas de zoom/brush avancé : suffisant pour 7–31 points.

## Options considérées

- Recharts : rejeté, look par défaut difficile à élever au niveau flagship et poids supplémentaire pour trois graphiques.
- Canvas : rejeté, moins accessible et inutile à cette échelle de données.
