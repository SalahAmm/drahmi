# DESIGN_SYSTEM.md — Drahmi

## 1. Project overview

| Champ                 | Valeur                                                                     |
| --------------------- | -------------------------------------------------------------------------- |
| Surface profile       | **Mobile / Native** + **App / Product UI** (PWA iPhone, usage au comptoir) |
| Produit               | Caisse, ventes, avances et bilans d'une boutique de literie algérienne     |
| Audience              | Un seul opérateur, non technique, français de base, arabe courant          |
| Stack                 | React 19 + Tailwind v4 + shadcn/Base UI + coss ui + Motion + Lucide        |
| Viewport de référence | 390 × 844 (iPhone 15/16), testé aussi 375 × 812 et 430 × 932               |
| Langues               | Français (défaut) et arabe RTL complet, bascule immédiate                  |
| Mode                  | Light + Dark, thème « Système » par défaut                                 |

**Concept de design :** _un carnet de comptoir rendu tactile._ Papier chaud, chiffres à l'encre, un seul signal émeraude pour la _Fayda_, ambre pour le _Ras El Mal_, cramoisi réservé à l'argent perdu. La précision d'une caisse enregistreuse, la douceur d'un carnet de boutique.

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
- **Signature de marque :** emblèmes vectoriels de produits dessinés sur mesure (matelas orthopédique, ressorts, capitonné, lit coffre, sommier, oreillers, sur mesure) + le logo « matelas » à barres émeraude/ambre.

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
| `--capital` / `--capital-soft` | `#b45309` / `#fdf1df` | Ras El Mal, avance en attente    |
| `--perte` / `--perte-soft`     | `#b91c1c` / `#fdeaea` | perte, sortie caisse             |
| `--ink-surface`                | `#101418`             | tuile « Vente libre », snackbars |
| `--ink-foreground`             | `#f7f7f5`             | texte sur encre                  |

### Tokens (dark, dérivés non inversés)

| Token                | Valeur                      |
| -------------------- | --------------------------- |
| `--background`       | `#0b0c0e` (obsidienne)      |
| `--card`             | `#141619`                   |
| `--surface-raised`   | `#1a1d21`                   |
| `--foreground`       | `#f3f4f6`                   |
| `--muted-foreground` | `#a2a9b4`                   |
| `--border`           | `#23262b`                   |
| `--primary`          | `#10b981` (texte `#04120c`) |
| `--fayda`            | `#34d399`                   |
| `--capital`          | `#fbbf24`                   |
| `--perte`            | `#f87171`                   |

**Contrastes vérifiés par calcul (WCAG AA) :** encre/canvas 17,24:1 · muted/carte 6,26:1 · Fayda/carte 5,48:1 · Ras El Mal/carte 5,02:1 · Perte/carte 6,47:1 · blanc/primaire 5,48:1 en clair · encre sombre/primaire 7,55:1 en sombre · muted sombre/carte 7,66:1. Tous ≥ 4,5:1.

**Discipline :** le cramoisi n'existe que pour l'argent perdu ou sorti. L'ambre n'est jamais décoratif. L'émeraude n'est jamais une décoration de fond. Tout montant est isolé en LTR (`FSI…PDI`) pour rester lisible en arabe.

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
- **Dock** : 3 onglets (Vendre / Journal / Bilans), icône + libellé, indicateur animé `layoutId`, 48 px de haut minimum.
- **Feuilles** : coss Drawer, hauteur max 94 svh, barre de préhension, bouton fermer visible, footer sticky avec action primaire 64 px.
- **Radii** : 6/10/12/14/20/26/28 px. Cartes 16 px, feuilles 28 px, contrôles 12 px, pastilles 999.
- **Élévation** : `--shadow-card` (2 couches, teinte encre) ; `--shadow-float` pour dock et feuilles. Aucune carte dans une carte dans une carte.
- **RaILS horizontaux** : pas de scrollbar native, `rail-fade` (mask 16 px) sur les tailles, `no-scrollbar`.

## 6. Component system

Base unique : **shadcn/ui sur Base UI**, composants **coss ui** copiés dans le dépôt (`button`, `drawer`, `toast`, `scroll-area`, `spinner`). Pas de Radix, pas de second système.

| Composant       | Spécification                                                                           |
| --------------- | --------------------------------------------------------------------------------------- |
| `Button` (coss) | hauteurs 36/40/44 ; primaire émeraude, ghost, destructive ; focus-visible ring 2 px     |
| CTA VENDU       | 64 px, 2 lignes (eyebrow + montant), émeraude ; mode perte : cramoisi + maintien 700 ms |
| `FilterTabs`    | segmented animé, boutons 40 px, indicateur spring, compteur optionnel                   |
| `Numpad`        | touches 52 px, `000` + `⌫`, press spring 0,94, jamais de clavier iOS                    |
| `PinPad`        | 7 points, touches rondes 72 px, secousse 450 ms, verrouillage après 5 essais            |
| Montants        | `MoneyDual` (primaire + secondaire), `font-variant-numeric`, isolation bidi             |
| Feuilles        | `Drawer` coss, header/panel/footer, fermeture visible + swipe                           |
| Snackbar        | encre, texte blanc, action émeraude, au-dessus du dock, 5 s                             |
| États           | vide dessiné (emblème + phrase d'action), skeleton, erreur avec reprise                 |
| Formulaires     | label au-dessus, erreur sous le champ, `inputMode` correct, focus ring                  |

## 7. Card & section style

- Cartes blanches levées sur canvas chaud ; la hiérarchie se fait par **profondeur et espace**, pas par bordures.
- Cheveux de 1 px réservés aux contrôles, séparateurs de tableaux et focus.
- Une action primaire par écran. Les héros de compteurs sont les seuls grands chiffres.
- Densité : 16–20 px entre sections, 8–12 px dans une carte.
- Tuile « Vente libre » : surface encre pleine largeur, emblème + texte + bouton rond. Elle doit être vue avant les cartes produits.

## 8. Icon system

- **Chrome UI : Lucide** (une seule famille), stroke 1,8–2,2, tailles 16/18/20/24.
- **Produits : SVG bespoke** dessinés dans le dépôt (`ProductEmblem`), 2 tons émeraude/ambre, 48 px de viewBox, jamais d'emoji structurel.
- Icônes porteuses d'action toujours avec libellé accessible.

## 9. Image & asset rules

- Aucune photo : la marchandise est représentée par les emblèmes vectoriels, cohérents et légers (offline-first).
- Icônes PWA générées par `scripts/generate-icons.py` : 192, 512, maskable 512, apple-touch 180, favicon SVG.
- `width`/`height` fixes partout pour éviter le CLS.

## 10. Animation & interaction system

- **Durées :** 140 ms (micro), 220 ms (standard), 340 ms (entrée de feuille) ; easing `cubic-bezier(.22,1,.36,1)`, sorties plus rapides.
- **Motion principale :** ressort pour les sélections (`layoutId`), translation des feuilles, compteurs de légende, jauges de marge, toast.
- **Feedback immédiat :** `active:scale-[0.99]`, touches du pavé numérique `whileTap` 0,94.
- **Réduction du mouvement :** respectée (`motion-reduce`, Playwright QA en `reduce`) ; aucune information portée par le mouvement seul.
- **Performance :** uniquement `transform`/`opacity` ; pas de blur animé ; `prefers-reduced-motion` testé.

## 11. Accessibility rules

- Contrastes AA vérifiés (tableau §3), y compris en mode sombre.
- Cibles tactiles ≥ 44 pt ; CTA primaire ≥ 48–64 px.
- `:focus-visible` uniquement, jamais `outline:none` ; focus piégé dans les feuilles et restauré à la fermeture.
- Aria-labels sur les boutons icône, `aria-pressed` sur les filtres, `aria-current="page"` sur le dock.
- Aucune information par la couleur seule : les montants sont toujours écrits, les statuts ont un libellé.
- RTL complet : direction logique (`ms-`, `me-`, `start-`, `end-`), montants isolés LTR, tailles `160×190` isolées LTR.
- Textes en arabe réel, pas de translittération à l'écran.

## 12. Anti-AI-slop rules & adversarial review

**Verdict de l'audit adverse :**

- _Concept test_ : sans le logo, l'écran reste identifiable — barres encre/émeraude, montants monumentaux, emblèmes de literie ; il ne pourrait pas être un dashboard fintech générique. **Passe.**
- _Reflex test_ : pas de violet, pas de dégradé, pas de glass décoratif, pas d'emoji, pas d'icônes mélangées. Émeraude/ambre/cramoisi sont imposés par le métier, pas par la catégorie. **Passe.**
- _Reference test_ : cockpit Shopify (hiérarchie), Revolut (compteurs), Linear (alignement), HIG (feuilles/zones sûres) — chaque écran a une signature, pas un template. **Passe.**
- _Faiblesse réelle corrigée_ : en arabe, les montants s'affichaient `DA 38 000` et les tailles `190×160`. Corrigé par isolation bidi des montants et des dimensions, vérifié par capture. **Passe après correction.**
- _Gate countable_ : aucun dégradé de texte, aucun glass décoratif, une seule famille d'icônes, un seul style de CTA primaire, labels d'eyebrow réels, pas de marquee, pas de fausses stats, pas de section en zigzag.

## 13. Future page instructions

Tout nouvel écran réutilise les tokens ci-dessus, les primitives `src/components/ui/*`, les contrôles `src/components/controls.tsx` et les emblèmes `ProductEmblem`. Aucune nouvelle couleur, aucun nouveau rayon, aucune nouvelle police. Toute nouvelle donnée doit passer par le repository et l'outbox, jamais écrire directement dans IndexedDB. Toute copie française doit rester courte et simple (français de base) et être traduite en arabe dans le dictionnaire typé.

## 14. Update policy

Ce fichier est la source de vérité visuelle. Toute modification de token, de composant ou de motion se répercute ici **dans la même modification**, sinon la modification est incomplète. Les captures de référence sont dans `.qa-screenshots/` (générées par `npm run qa`).
