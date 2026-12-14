# Drahmi — consignes agents

Drahmi est une **PWA iPhone privée, local-first**, pour la boutique algérienne de matelas et de lits sur commande **Literie & Lits**. Un seul opérateur : le frère du commanditaire, non technique, sur son propre iPhone. Français impeccable, vocabulaire marchand algérien, zéro friction : trois taps pour une vente, zéro clavier iOS pour saisir un montant.

Le niveau de finition attendu est celui d'une application commerciale phare (Shopify, Revolut, Linear) — jamais un prototype, jamais une grille grise, jamais un dégradé générique.

## État du projet

**v1 durcie et vérifiée (suite complète, CI, sauvegardes).** L'application locale-first est complète : 4 onglets (Vendre, Journal, Bilans, Stock ; + « Boutique 2 » si liée), feuille de vente, journal, bilans, catégories personnalisables, prix d'achat, stock partagé (pièces et commandes en attente), déverrouillage local-first, réglages admin, bilingue FR/AR, PWA installable, tests et QA visuelle. Le cloud est **déployé et branché** : [drahmi-kappa.vercel.app](https://drahmi-kappa.vercel.app), Supabase provisionné via l'intégration Vercel, dépôt GitHub privé `SalahAmm/drahmi` connecté. Le mode local (`123456`) reste disponible sans variables `VITE_SUPABASE_*` (et pour la QA visuelle, qui force ce mode).

Avant toute modification : lire `README.md`, `DESIGN_SYSTEM.md`, `GLOSSARY.md` et les ADR concernés. Ne pas réécrire l'application depuis zéro ; étendre les primitives et les modules existants.

**V4 — couleurs et nuances.** Un modèle se décline désormais en **Couleurs** (« Beige », « Bleu ») et **Nuances** nommées (« Sable », « Lin »), saisies FR/AR. **Une nuance est une variante** : même `variantId`, même prix, même coût, même nature et même ligne de stock. Le **Mode de vente** (`En stock` / `Sur Commande`) se règle au niveau du modèle puis se surcharge par variante. Migration 008 strictement additive ; le catalogue livré (`catalogue.json`, `seed.sql`) reste sans couleur et l'interface d'un modèle sans couleur est inchangée.

### Ce qui est déjà livré

- `src/domain/` : argent entier, dates métier, métriques pures, catégories et emblèmes, options (libellé/ordre/regroupement des couleurs et nuances), stock (registre pur).
- `src/data/` : IndexedDB, seed algérien, repository, outbox, adaptateurs local et Supabase, miroirs en lecture seule (`linked-shop`, `vendeur-catalogue`, `stock-link`).
- `src/features/` : installation iOS, verrouillage 6 chiffres, onboarding bilingue, Vendre, Journal, Bilans, Stock, Réglages/catalogue.
- `src/components/ui/` : primitives coss (button, drawer, toast, scroll-area, spinner, skeleton shimmer) sur Base UI.
- `supabase/migrations/001_initial_schema.sql` → `008_variant_options.sql`, `supabase/seed.sql`, `api/verify-pin.ts`, `scripts/qa-screenshots.mjs`.

## Commandes

| Commande               | Rôle                                        |
| ---------------------- | ------------------------------------------- |
| `npm run dev`          | Serveur de développement                    |
| `npm run typecheck`    | `tsc -b --force`, zéro erreur               |
| `npm run lint`         | Oxlint                                      |
| `npm run test`         | Vitest                                      |
| `npm run build`        | Typecheck + build Vite + service worker PWA |
| `npm run preview`      | Sert le build de production                 |
| `npm run qa`           | QA visuelle Playwright → `.qa-screenshots/` |
| `npm run format`       | Prettier (écrit)                            |
| `npm run format:check` | Prettier (vérifie)                          |

## Règles non négociables

1. **Argent = entiers en dinars.** Aucun flottant, aucune division monétaire en virgule flottante. Tout montant en base et dans le code est un `number` entier de DA (ou un type dédié), jamais un float.
2. **Snapshot du coût.** Chaque vente conserve `cost_price_da` au moment de la création. Une modification future du catalogue ne doit jamais réécrire la _Fayda_ historique.
3. **Local-first d'abord.** Toute écriture (produit, vente, paiement, sortie caisse) est persistée dans IndexedDB en moins de 16 ms, puis poussée par une outbox idempotente. L'application ne attend jamais le réseau.
4. **Aucun mode furtif.** Pas de flou, pas de masquage des montants : _Fayda_, _Prix d'achat_ et _Caisse_ sont visibles et assumés. L'application est privée parce qu'elle est sur son iPhone, pas parce qu'elle cache.
5. **Une vente ne se bloque jamais.** Coût inconnu, article hors catalogue, avance partielle : il existe toujours un chemin en un tap pour terminer la vente.
6. **Français simple + arabe complet.** L'interface est en français simple (phrases courtes, zéro jargon) et intégralement traduite en arabe RTL, avec les termes du comptoir algérien (`VENDU`, `Fayda`, `Prix d'achat` / `سعر الشراء`, `Avance`, `Reste / El Baki`, `Sur Commande`, `Couleur`, `Nuance`, `Mode de vente`, `Sortie Caisse`, `DA`, `Mlayen`). Aucun texte anglais visible, aucune clé de traduction manquante.
7. **Prix doubles.** Toute somme affichée montre les DA en premier (ou Mlayen selon le réglage) et la conversion en Mlayen en dessous, avec `tabular-nums` sur tous les chiffres.
8. **Couleurs sémantiques.** Émeraude = _Fayda_ / succès ; ambre = _Prix d'achat_ / avance en attente ; cramoisi réservé aux ventes sous le coût (`Perte !`) et aux sorties de caisse.
9. **Mobile iPhone uniquement d'abord.** 390 × 844 est le viewport de référence. Pas de débordement horizontal, boutons principaux ≥ 48 px (`VENDU` ≥ 56 px), zones de sécurité iOS respectées, pas d'occlusion par la barre d'onglets.
10. **Aucune suppression dure.** Ventes et paiements sont immuables ; annulation, retour ou échange produisent des événements traçables. Une vente saisie par erreur est marquée supprimée (`cancel_kind = 'mistake'`) : elle sort des bilans et de la caisse sans mouvement de caisse, reste visible dans le Journal comme trace et peut être rétablie. Une vente à perte ne se supprime pas.
11. **Le stock n'est pas de l'argent.** Un mouvement de stock ne contient ni prix ni coût ; il ne touche ni la Caisse, ni la Fayda, ni les Bilans. Le stock est un registre de quantités entières : il ne se supprime pas (une erreur se corrige par un inventaire), et une quantité à zéro ne bloque jamais une vente. Le vendeur de la boutique liée n'affiche aucune quantité.

## Architecture cible (décidée dans le brief)

- **4 onglets** : `Vendre` (cockpit + catalogue + feuille de vente), `Journal` (caisse, avances, sorties, corrections, livraison), `Bilans` (KPI, graphiques, classements), `Stock` (pièces et commandes en attente, inventaire, réceptions, transferts) — et un cinquième onglet `Boutique 2` seulement si la boutique est liée.
- **Stock partagé** : un seul stock dans l'application propriétaire, deux stocks `stock1` / `stock2` utilisés par les deux boutiques. La quantité est la **somme d'un registre de mouvements signés** (jamais un compteur absolu : deux appareils hors ligne doivent additionner leurs ventes). Il porte deux natures : une taille **En stock** est une **pièce physique** (vente négative), une taille **Sur Commande** est une **commande déjà vendue, pas encore livrée** (vente positive `commande`, sortie à la livraison `delivered`). **Au moment de la vente, le vendeur choisit toujours le stock** (« Quel stock ? ») ; l'application ne pré-remplit que le dernier choix de l'appareil. La fiche d'un lit liste ses commandes en attente avec l'acheteur, jamais un montant. Le stock ne contient **aucun montant** et ne se consulte pas côté vendeur. Voir ADR 0011.
- **Couleurs et nuances** : un modèle peut proposer des **Couleurs** (groupes : Beige, Bleu) contenant des **Nuances** nommées (Sable, Lin), saisies FR/AR. Une nuance **est** une variante (modèle × taille × nuance) : elle porte son prix, son coût, sa nature, sa ligne de stock, ses commandes en attente et sa liste d'acheteurs. Le **Mode de vente** (`En stock` / `Sur Commande`) se règle au niveau du modèle et se surcharge par variante ; deux nuances d'une même taille peuvent différer, une même `(taille, couleur, nuance)` reste une ligne et une seule nature. La première couleur **adopte** les variantes existantes (identifiants et stock conservés) et une variante qui a un historique ne se supprime jamais. Les cinq champs de couleur sont **tri-état** (clé absente = jamais coloré, `null` = retiré) et synchronisés vers le vendeur par `linked_catalogue()`, toujours sans prix d'achat. Voir ADR 0012.
- **Réglages / Catalogue caché** derrière l'icône d'engrenage protégée par code.
- **Stockage** : IndexedDB via `idb` + `Repository` + `BackendAdapter`.
  - `LocalDevAdapter` actif automatiquement sans `VITE_SUPABASE_URL` (PIN de test `123456`, données de démarrage réalistes).
  - `SupabaseAdapter` branché en production : Postgres + RLS, outbox, API `/api/verify-pin`, synchronisation automatique.
- **Auth** : écran de verrouillage 6 chiffres, session persistante (une seule authentification), vérifiée **sur l'appareil** après le premier déverrouillage en ligne ; la session cloud se rafraîchit en arrière-plan.
- **Deux applications, un dépôt** : `VITE_ROLE=owner` (défaut) et `VITE_ROLE=vendeur` (boutique liée, second magasin tenu par un employé). Le vendeur a **deux onglets** : le catalogue + la feuille de vente, et « Mes ventes » (ses tickets, avec encaissement du reste, échange de taille, commande livrée, suppression traçable d'une erreur) — **jamais un total, la Fayda, le Prix d'achat, la Caisse, le Journal du propriétaire, les Bilans ni les Réglages**. Le propriétaire lit ses tickets dans un onglet « Boutique 2 », en lecture seule et **sans jamais écrire** dans cette boutique. **Invariant : la boutique liée ne stocke aucun prix d'achat** (pas de lignes `variants`, `sale_lines.cost_da` nul, `linked_catalogue()` ne sélectionne pas la colonne). Voir ADR 0010 et `docs/runbook.md`.
- **Production** : migrations Supabase, seed, API PIN, `vercel.json` — déployés sur Vercel, dépôt GitHub privé connecté, Supabase actif.

## Documentation de domaine

- Lire `GLOSSARY.md` avant de nommer un concept métier ; utiliser son vocabulaire exact (pas de synonymes non listés). Pour les couleurs : **Couleur** est le groupe (« Beige »), **Nuance** le nom exact (« Sable ») — jamais « famille », « gamme », « teinte », « coloris », « shade » ni « variante » à l'écran.
- Les décisions d'architecture sont dans `docs/adr/` ; toute contradiction avec un ADR doit être signalée, pas contournée silencieusement.
- Le design system de référence est `DESIGN_SYSTEM.md` (créé pendant la phase build). Ne pas inventer de tokens ou de composants hors de ce fichier.

## Vérification avant de livrer

- `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build` : zéro erreur, zéro avertissement.
- QA visuelle Playwright sur 390 × 844, 375 × 812 et 430 × 932, en clair et en sombre.
- `/code-review` exécuté et résultats traités.

## Agent skills

### Issue tracker

Les issues et specs vivent en markdown local sous `.scratch/` (jamais versionnées). Voir `docs/agents/issue-tracker.md`.

### Triage labels

Vocabulaire de triage par défaut (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). Voir `docs/agents/triage-labels.md`.

### Domain docs

Monocontexte : `GLOSSARY.md` à la racine et ADR dans `docs/adr/`. Voir `docs/agents/domain.md`.

## Repository Map

A full codemap is available at `codemap.md` in the project root.

Before working on any task, read `codemap.md` to understand:

- Project architecture and entry points
- Directory responsibilities and design patterns
- Data flow and integration points between modules

For deep work on a specific folder, also read that folder's `codemap.md`.
