# Icônes produits : Hugeicons

Les emblèmes de produits ne sont plus dessinés à la main dans le dépôt : ils viennent de la bibliothèque **Hugeicons** (`@hugeicons/react` + `@hugeicons/core-free-icons`, licence MIT), en style stroke-rounded sur une grille 24 px. Le sélecteur ne propose que huit marques nommées — matelas, lit, lit superposé, table de chevet, armoire, commode, oreillers, sur mesure — parce qu'un opérateur non technique doit reconnaître l'icône sans légende technique.

## Pourquoi

- Les SVG bespoke étaient jolis sur le papier mais ambigus à l'usage : l'opérateur ne reconnaissait ni le sommier, ni le capitonné, ni la commode. Une bibliothèque éprouvée donne des silhouettes immédiatement lisibles.
- Hugeicons fournit les meubles qui manquaient (lit simple/double/superposé, armoire, table de chevet, commode, oreiller) dans une seule famille de trait, cohérente avec Lucide pour le chrome.
- Le paquet est tree-shakeable : seules les huit icônes utilisées entrent dans le bundle.

## Conséquences

- `src/components/brand.tsx` ne dessine plus que le logo et le wordmark ; `ProductEmblem` rend l'icône Hugeicons correspondante.
- Les anciennes valeurs (`ortho`, `springs`, `kids`, `capitonne`, `coffre`, `sommier`, `pillow`, `custom`, `teteDeLit`) restent valides dans IndexedDB, les sauvegardes, le cloud et les lignes de vente. `resolveEmblem()` les rend avec la marque courante la plus proche ; elles ne sont jamais proposées dans le sélecteur.
- Le catalogue embarqué passe en version 5 : les matelas utilisent `matelas`, les lits `lit`. `mergeCatalogue()` effectue la bascule une seule fois pour les produits du catalogue qui portent encore une ancienne marque ; une icône choisie par l'opérateur n'est pas touchée.
- Une marque inconnue retombe sur `surMesure` : jamais de SVG vide.
- Le design system documente les deux familles (Lucide pour le chrome, Hugeicons pour les produits) et la règle de libellé accessible.
