# DESIGN_SYSTEM.md — Drahmi

## 1. Project overview

| Champ                 | Valeur                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surface profile       | **Mobile / Native** + **App / Product UI** (PWA iPhone, usage au comptoir)                                                                                |
| Produit               | Caisse, ventes, avances, bilans, catalogue (tailles et nuances de couleur) et stock (pièces et commandes en attente) d'une boutique de literie algérienne |
| Audience              | Un seul opérateur, non technique, français de base, arabe courant                                                                                         |
| Stack                 | React 19 + Tailwind v4 + shadcn/Base UI + coss ui + Motion + Lucide + Hugeicons                                                                           |
| Viewport de référence | 390 × 844 (iPhone 15/16), testé aussi 375 × 812 et 430 × 932                                                                                              |
| Langues               | Français (défaut) et arabe RTL complet, bascule immédiate                                                                                                 |
| Mode                  | Light + Dark, thème « Système » par défaut                                                                                                                |

**Concept de design :** _un carnet de comptoir rendu tactile._ Papier chaud, chiffres à l'encre, un seul signal émeraude pour la _Fayda_, ambre pour le _Prix d'achat_, cramoisi réservé à l'argent perdu. La précision d'une caisse enregistreuse, la douceur d'un carnet de boutique.

**Design Read :** « une application de caisse mobile pour un commerçant algérien, minimaliste chaleureuse, typographie géométrique lisible, emeraude/ambre/cramoisi disciplinaires, motion douce et physique, construite pour iPhone hors-ligne. »

## 2. Brand direction

- **Personnalité :** chaleureux, précis, sobre, fier. Jamais « fintech violette », jamais « dashboard SaaS gris ».
- **Promesse :** zéro effort mental. Trois taps pour vendre. Aucun calcul du ×100.
- **Références traduites, jamais copiées :**
  - **Shopify Mobile** → hiérarchie d'un cockpit, une action primaire par écran, densité maîtrisée.
  - **Revolut** → compteurs animés, montants monumentaux, thème sombre obsidienne cohérent.
  - **Linear** → alignement au pixel, micro-typo, densité sans bruit.
  - **Apple Wallet / HIG** → feuilles qui glissent, zones sûres, cibles ≥ 44 pt, tab bar translucide.
  - **Stripe** → retenue de la couleur, un accent, zéro décoration gratuite.
- **Signature de marque :** emblèmes de produits issus de la bibliothèque **Hugeicons** (matelas, lit, lit superposé, oreillers, table de chevet, armoire, commode, sur mesure) + le logo « matelas » à barres émeraude/ambre.

## 3. Color system

**Stratégie : Restrained.** Neutres chauds + un accent émeraude ≤ 10 % de la surface. 60 % canvas chaud, 30 % cartes/surfaces, 10 % signaux.

### Tokens (light)

| Token                          | Valeur                | Usage                            |
| ------------------------------ | --------------------- | -------------------------------- |
| `--background`                 | `#f7f7f5`             | canvas papier chaud              |
| `--card`                       | `#ffffff`             | surfaces élevées                 |
| `--foreground`                 | `#101418`             | encre, chiffres                  |
| `--muted-foreground`           | `#59616d`             | texte secondaire                 |
| `--faint-foreground`           | `#6b7280`             | micro-labels                     |
| `--border` / `--hairline`      | `#e5e7eb`             | contrôles, séparateurs fins      |
| `--primary`                    | `#047857`             | CTA, VENDU, succès               |
| `--primary-bright`             | `#10b981`             | accents, jauges                  |
| `--fayda` / `--fayda-soft`     | `#047857` / `#e7f6ef` | profit                           |
| `--capital` / `--capital-soft` | `#b45309` / `#fdf1df` | Prix d'achat, avance en attente  |
| `--perte` / `--perte-soft`     | `#b91c1c` / `#fdeaea` | perte, sortie caisse             |
| `--ink-surface`                | `#101418`             | tuile « Vente libre », snackbars |
| `--ink-foreground`             | `#f7f7f5`             | texte sur encre                  |
| `--shimmer-highlight`          | `#ffffff / 72 %`      | balayage du `Skeleton` (clair)   |

### Tokens (dark, dérivés non inversés)

| Token                 | Valeur                      |
| --------------------- | --------------------------- |
| `--background`        | `#0b0c0e` (obsidienne)      |
| `--card`              | `#141619`                   |
| `--surface-raised`    | `#1a1d21`                   |
| `--foreground`        | `#f3f4f6`                   |
| `--muted-foreground`  | `#a2a9b4`                   |
| `--border`            | `#23262b`                   |
| `--primary`           | `#10b981` (texte `#04120c`) |
| `--fayda`             | `#34d399`                   |
| `--capital`           | `#fbbf24`                   |
| `--perte`             | `#f87171`                   |
| `--shimmer-highlight` | `#ffffff / 8 %`             |

**Contrastes vérifiés par calcul (WCAG AA) :** encre/canvas 17,24:1 · muted/carte 6,26:1 · Fayda/carte 5,48:1 · Prix d'achat/carte 5,02:1 · Perte/carte 6,47:1 · blanc/primaire 5,48:1 en clair · encre sombre/primaire 7,55:1 en sombre · muted sombre/carte 7,66:1. Tous ≥ 4,5:1.

**Alias interne :** les tokens `--capital`, `--capital-bright`, `--capital-soft` (et les classes `text-capital`, `bg-capital-soft`) gardent leur nom historique mais désignent désormais le **Prix d'achat** / **سعر الشراء**. Ne pas les renommer tant que les sauvegardes, le cloud et les tests s'y réfèrent : seul le libellé affiché change (voir ADR 0008).

**Discipline :** le cramoisi n'existe que pour l'argent perdu ou sorti. L'ambre n'est jamais décoratif. L'émeraude n'est jamais une décoration de fond. Tout montant est isolé en LTR (`FSI…PDI`) pour rester lisible en arabe.

**Les couleurs de nuance sont des données, pas des tokens (V4).** Une pastille de nuance porte un `#rrggbb` saisi par l'opérateur et validé à l'écriture — jamais une couleur CSS nommée, jamais une variable du thème ; une valeur invalide n'affiche aucune pastille (cercle pointillé neutre, slot réservé). La V4 n'ajoute **aucun token, aucun rayon et aucune police** : le nuancier, les lignes de couleur et le rail de tailles réutilisent `bg-card`, `bg-secondary`, `bg-foreground`/`text-background`, `shadow-card` et `border-hairline`, et le cramoisi reste interdit pour une quantité de stock.

## 4. Typography system

- **Personnalité :** humaine + précise (« warm human / ledger precision »).
- **Latin :** Plus Jakarta Sans Variable (géométrique chaleureuse, chiffres nets, gratuite et auto-hébergée).
- **Arabe :** Alexandria Variable (géométrique contemporaine, excellente en RTL, auto-hébergée). Fallback latin vers Plus Jakarta.
- **Chiffres :** `font-variant-numeric: tabular-nums` globalement ; aucun montant ne « danse » quand il change.
- **Échelle (tokens `--text-*`) :**

| Rôle    | Taille | Interligne | Poids                           |
| ------- | ------ | ---------- | ------------------------------- |
| display | 36 px  | 1,02       | 700                             |
| h1      | 28 px  | 1,1        | 700                             |
| h2      | 22 px  | 1,2        | 650                             |
| h3      | 18 px  | 1,3        | 650                             |
| body    | 16 px  | 1,5        | 400                             |
| body-lg | 17 px  | 1,45       | 400                             |
| sm      | 14 px  | 1,45       | 400                             |
| caption | 13 px  | 1,4        | 500                             |
| micro   | 11 px  | 1,3        | 600, tracking 0,08em, uppercase |

- Minimums : corps ≥ 16 px, jamais de texte tronqué sans alternative. Montants en un seul bloc insécable.
- Arabe : pas de letter-spacing (désactive la connexion), `letter-spacing: 0` sur `html[lang=ar]`.

## 5. Layout system

- **Mobile d'abord**, une seule colonne, grille 4/8 px. Padding horizontal 16 px.
- **Zones sûres iOS** : `safe-top`, `pb-dock` (6,25 rem), dock translucide en bas, feuilles avec `env(safe-area-inset-bottom)`.
- **Dock** : 4 onglets (Vendre / Journal / Bilans / Stock) et un 5e « Boutique 2 » seulement si elle est liée ; icône + libellé, indicateur animé `layoutId`, 48 px de haut minimum. Le Stock n'utilise **aucun cramoisi** : une quantité n'est pas de l'argent perdu ; « Rupture » et « Non compté » sont neutres, l'attention (ambre) est réservée à un déficit constaté.
- **Feuilles** : coss Drawer, hauteur max 94 svh, barre de préhension, bouton fermer visible, footer sticky avec action primaire 64 px.
- **Radii** : 6/10/12/14/20/26/28 px. Cartes 16 px, feuilles 28 px, contrôles 12 px, pastilles 999.
- **Élévation** : `--shadow-card` (2 couches, teinte encre) ; `--shadow-float` pour dock et feuilles. Aucune carte dans une carte dans une carte.
- **RaILS horizontaux** : pas de scrollbar native, `rail-fade` (mask 16 px) sur les tailles, `no-scrollbar`.
- **Nuancier et étagère (V4)** : la feuille de vente affiche une **grille de nuances sur 2 colonnes** (jamais 3) sous des lignes de couleur repliables. Cibles ≥ 44 px partout, libellé complet en `aria-label`, aucun débordement à 375, aucun cramoisi.
- **Stock facile (ADR 0015/0016)** : l'onglet Stock montre **une réserve à la fois** (choix mémorisé sur l'appareil). Une **barre collante** sous l'en-tête garde toujours visibles le sélecteur Stock 1 / Stock 2, la recherche (bouton ×) et les modes « Tout / type / Sur commande » en pastilles ≥ 48 px. La liste est **produit d'abord** : chaque produit une seule fois, groupé par catégorie (titres-repères), un modèle coloré liste ses nuances directement sous chaque taille — ni rail, ni carte pliée, ni sections séparées. Chaque ligne taille/nuance finit par des **pastilles libellées tapables** pour la réserve choisie (« En stock : 3 », « Sur commande : 1 », « À compter »), l'autre réserve en micro-ligne quand elle a une valeur ; un produit sans compteur actif est masqué mais la recherche le retrouve. La fiche article garde son sélecteur de réserve dans l'en-tête fixe, deux cartes-compteurs et un CTA explicite par portée (« Compter les pièces — Stock 1 ») ; historique et réparations vivent dans « Détails », replié par défaut. Aucun token nouveau, aucun cramoisi.

## 6. Component system

Base unique : **shadcn/ui sur Base UI**, composants **coss ui** copiés dans le dépôt (`button`, `drawer`, `toast`, `scroll-area`, `spinner`), plus la primitive maison **`skeleton`** (shimmer) dans `src/components/ui/`. Pas de Radix, pas de second système.

| Composant       | Spécification                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button` (coss) | hauteurs 36/40/44 ; primaire émeraude, ghost, destructive ; focus-visible ring 2 px                                                                                                               |
| CTA VENDU       | 64 px, 2 lignes (eyebrow + montant), émeraude ; mode perte : cramoisi + maintien 700 ms                                                                                                           |
| `FilterTabs`    | segmented animé, boutons 40 px, indicateur spring, compteur optionnel ; options de catégories fournies par `resolveCategories()`                                                                  |
| `OptionPicker`  | rails de tailles + lignes de couleur repliables + grille de nuances 2 colonnes ; partagé par la feuille de vente et l'échange ; ne reçoit aucune donnée de stock, libellé complet en `aria-label` |
| `Numpad`        | touches 52 px, `000` + `⌫`, press spring 0,94, jamais de clavier iOS                                                                                                                              |
| `PinPad`        | 7 points, touches rondes 72 px, secousse 450 ms, verrouillage après 5 essais                                                                                                                      |
| Montants        | `MoneyDual` (primaire + secondaire), `font-variant-numeric`, isolation bidi                                                                                                                       |
| Feuilles        | `Drawer` coss, header/panel/footer, fermeture visible + swipe                                                                                                                                     |
| Snackbar        | encre, texte blanc, action émeraude, au-dessus du dock, 5 s                                                                                                                                       |
| `Skeleton`      | blocs `bg-secondary` aux dimensions finales + balayage `.shimmer` (1,6 s, `transform` seul), `aria-hidden`, zéro CLS                                                                              |
| États           | vide dessiné (emblème + phrase d'action), skeleton shimmer (jamais de roue pour un contenu qui arrive), erreur avec reprise                                                                       |
| Formulaires     | label au-dessus, erreur sous le champ, `inputMode` correct, focus ring                                                                                                                            |

## 7. Card & section style

- Cartes blanches levées sur canvas chaud ; la hiérarchie se fait par **profondeur et espace**, pas par bordures.
- Cheveux de 1 px réservés aux contrôles, séparateurs de tableaux et focus.
- Une action primaire par écran. Les héros de compteurs sont les seuls grands chiffres.
- Densité : 16–20 px entre sections, 8–12 px dans une carte.
- Tuile « Vente libre » : surface encre pleine largeur, emblème + texte + bouton rond. Elle doit être vue avant les cartes produits.

## 8. Icon system

- **Chrome UI : Lucide** (une seule famille), stroke 1,8–2,2, tailles 16/18/20/24.
- **Produits : Hugeicons** (`@hugeicons/react` + `@hugeicons/core-free-icons`, licence MIT), style stroke-rounded sur une grille 24 px, trait 1,8, couleur émeraude (ou `muted-foreground` pour un état atténué), 48 px de viewBox. Les icônes sont rendues par `ProductEmblem` ; jamais d'emoji structurel.
- **Jeu courant (8)** : `matelas`, `lit`, `litSuperpose`, `chevet`, `armoire`, `commode`, `oreiller`, `surMesure`.
- **Marques nommées** : chaque marque a un libellé i18n `emblem.*` (FR + AR), donc une icône n'est jamais muette dans le sélecteur.
- **Anciennes marques** (`ortho`, `springs`, `kids`, `capitonne`, `coffre`, `sommier`, `pillow`, `custom`, `teteDeLit`) : conservées dans les données, jamais proposées dans le sélecteur ; `resolveEmblem()` les rend avec la marque courante la plus proche. Une **marque inconnue** (ancienne ligne cloud, valeur future) retombe sur `surMesure` : jamais de SVG vide ni d'icône cassée.
- Icônes porteuses d'action toujours avec libellé accessible.
- **14 marques disponibles**, dans l'ordre du sélecteur : `ortho`, `springs`, `kids`, `matelas` · `capitonne`, `coffre`, `sommier`, `lit`, `teteDeLit` · `pillow`, `chevet`, `armoire`, `commode` · `custom` (générique).
- **Marques nommées** : chaque marque a un libellé i18n `emblem.*` (FR + AR), donc une icône n'est jamais muette dans le sélecteur. Les huit marques courantes arrivent avec leur libellé complet.
- Une **marque inconnue** (ancienne ligne cloud, valeur future) retombe sur `surMesure` : jamais de SVG vide ni d'icône cassée.
- Icônes porteuses d'action toujours avec libellé accessible.

## 9. Image & asset rules

- Aucune photo : la marchandise est représentée par les emblèmes **Hugeicons**, cohérents et légers (offline-first).
- Icônes PWA générées par `scripts/generate-icons.py` : 192, 512, maskable 512, apple-touch 180, favicon SVG.
- `width`/`height` fixes partout pour éviter le CLS.

## 10. Animation & interaction system

- **Durées :** 140 ms (micro), 220 ms (standard), 340 ms (entrée de feuille) ; easing `cubic-bezier(.22,1,.36,1)`, sorties plus rapides.
- **Motion principale :** ressort pour les sélections (`layoutId`), translation des feuilles, compteurs de légende, jauges de marge, toast.
- **Skeleton shimmer :** balayage horizontal de 1,6 s en boucle (utilitaire `.shimmer`, `--animate-shimmer`, `ease-in-out`), en `transform` uniquement, sur des blocs neutres aux dimensions finales. Il remplace la roue de chargement pour un contenu qui arrive ; une action déjà lancée garde son spinner dans le bouton, jamais une roue plein écran.
- **Feedback immédiat :** `active:scale-[0.99]`, touches du pavé numérique `whileTap` 0,94.
- **Réduction du mouvement :** respectée (`motion-reduce`, Playwright QA en `reduce`) ; le shimmer se fige (aucune animation, opacité 0,5) ; aucune information portée par le mouvement seul.
- **Performance :** les transitions d'interface n'animent que `transform`/`opacity` ; le seul balayage autorisé est le shimmer de `Skeleton` (`transform` sur `::after`, 1,6 s) ; pas de blur animé ; `prefers-reduced-motion` testé.

## 11. Accessibility rules

- Contrastes AA vérifiés (tableau §3), y compris en mode sombre.
- Cibles tactiles ≥ 44 pt ; CTA primaire ≥ 48–64 px.
- `:focus-visible` uniquement, jamais `outline:none` ; focus piégé dans les feuilles et restauré à la fermeture.
- Aria-labels sur les boutons icône, `aria-pressed` sur les filtres, `aria-current="page"` sur le dock.
- Aucune information par la couleur seule : les montants sont toujours écrits, les statuts ont un libellé.
- Blocs de chargement `aria-hidden` : l'information est portée par un libellé (`auth.checking`, en `sr-only`), jamais par le balayage seul.
- RTL complet : direction logique (`ms-`, `me-`, `start-`, `end-`), montants isolés LTR, tailles `160×190` isolées LTR.
- Textes en arabe réel, pas de translittération à l'écran.

## 12. Anti-AI-slop rules & adversarial review

**Verdict de l'audit adverse :**

- _Concept test_ : sans le logo, l'écran reste identifiable — barres encre/émeraude, montants monumentaux, emblèmes de literie ; il ne pourrait pas être un dashboard fintech générique. **Passe.**
- _Reflex test_ : pas de violet, pas de dégradé, pas de glass décoratif, pas d'emoji, pas d'icônes mélangées. Émeraude/ambre/cramoisi sont imposés par le métier, pas par la catégorie. **Passe.**
- _Reference test_ : cockpit Shopify (hiérarchie), Revolut (compteurs), Linear (alignement), HIG (feuilles/zones sûres) — chaque écran a une signature, pas un template. **Passe.**
- _Faiblesse réelle corrigée_ : en arabe, les montants s'affichaient `DA 38 000` et les tailles `190×160`. Corrigé par isolation bidi des montants et des dimensions, vérifié par capture. **Passe après correction.**
- _Gate countable_ : aucun dégradé de texte, aucun glass décoratif, **deux familles disciplinées** (Lucide pour le chrome, Hugeicons pour les produits), un seul style de CTA primaire, labels d'eyebrow réels, pas de marquee, pas de fausses stats, pas de section en zigzag.

## 13. Future page instructions

Tout nouvel écran réutilise les tokens ci-dessus, les primitives `src/components/ui/*`, les contrôles `src/components/controls.tsx` et les emblèmes `ProductEmblem`. Aucune nouvelle couleur, aucun nouveau rayon, aucune nouvelle police. Tout chargement de contenu réutilise la primitive `Skeleton` (shimmer) et non une roue plein écran. Toute nouvelle donnée doit passer par le repository et l'outbox, jamais écrire directement dans IndexedDB. Toute copie française doit rester courte et simple (français de base) et être traduite en arabe dans le dictionnaire typé. Les **couleurs et nuances** sont des données : un libellé de variante passe par `lineVariantLabel` / `shadeLabel` et un sélecteur par `OptionPicker`, jamais par une recomposition locale ni une clé de traduction par couleur.

## 14. Update policy

Ce fichier est la source de vérité visuelle. Toute modification de token, de composant ou de motion se répercute ici **dans la même modification**, sinon la modification est incomplète. Les captures de référence sont dans `.qa-screenshots/` (générées par `npm run qa`).
