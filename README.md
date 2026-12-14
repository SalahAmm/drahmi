# Drahmi — Literie & Lits

**La caisse de poche d'une boutique algérienne de matelas et de lits sur commande.** Une PWA iPhone privée, en français et en arabe, pensée pour un seul utilisateur : trois taps pour une vente, zéro calcul mental, et une _Fayda_ toujours juste.

> Utilisée par le patron sur son propre iPhone, installée depuis Safari — l'expérience d'une application Shopify/Revolut, pas d'un prototype.

> **En ligne :** [drahmi-kappa.vercel.app](https://drahmi-kappa.vercel.app) — Supabase + Vercel actifs, catalogue et ventes synchronisés, PWA installable.

![Vendre](docs/screenshots/vendre-light.png)

<p align="center">
  <img src="docs/screenshots/vendre-dark.png" width="24%" alt="Mode sombre" />
  <img src="docs/screenshots/journal-light.png" width="24%" alt="Journal et caisse" />
  <img src="docs/screenshots/bilans-light.png" width="24%" alt="Bilans" />
  <img src="docs/screenshots/vendre-ar.png" width="24%" alt="Interface arabe RTL" />
</p>

## Ce que fait l'application

- **Vendre** — cockpit du jour (_Fayda nette_, _Caisse encaissée_, _Prix d'achat_), catalogue **My Life Mattress** (12 matelas × 5 tailles + 18 lits × 4 tailles) filtrable par **catégorie** (les trois catégories de base et celles créées en Réglages), feuille de vente avec tailles en un tap, steppers de négociation, marge en direct, garde-fou _Perte_, paiement comptant ou _Avance / Sur Commande_, annulation immédiate. Les modèles portent une **icône nommée Hugeicons** (matelas, lit, lit superposé, table de chevet, armoire, commode, oreillers, sur mesure) ; au premier lancement de cette version, le catalogue reçoit ces icônes une seule fois, sans toucher à une icône choisie à la main. En **Vente libre**, le prix d'achat se saisit à la vente (montants proposés, **Autre montant** au pavé numérique) ou se définit plus tard.
- **Journal** — _Caisse Attendue_ du tiroir, _À encaisser_ (avances et restes), _Sorties Caisse_ en deux taps, clôture avec comptage et écart, détail de vente avec **Supprimer la vente** (erreur de saisie, rétablissement possible), coût à saisir, échange de taille, remboursement, livraison.
- **Bilans** — phrase claire « Aujourd'hui, vous avez gagné … », pont Ventes / Encaissé / Prix d'achat / Sorties, graphique lisible Caisse vs Fayda _avec le montant qui s'affiche quand on touche une barre_, archive **Chaque article vendu** (toutes les lignes, même hors catalogue ou produit supprimé, chacune dans sa catégorie du moment), filtres par catégorie, classements, et **Bilan des ventes** mois par mois / année par année avec **export PDF hors ligne** (FR et AR).
- **Stock** — un seul stock partagé par les deux boutiques, tenu dans **deux stocks** (« Stock 1 » et « Stock 2 ») et affiché dans deux onglets. Il suit **deux natures d'articles** : les **matelas** (`En stock`) sont des **pièces physiques** ; les **lits** (`Sur Commande`) sont des **commandes déjà vendues, pas encore livrées**. Chaque article est suivi par **modèle et taille**, en quantités entières. Au moment de la vente, **le vendeur choisit toujours le stock** (« Quel stock ? ») ; l'application ne fait que pré-remplir le dernier choix de l'appareil. Une vente de matelas **retire** la quantité du stock choisi ; une vente de lit y **ajoute** une commande en attente, et **« Marquer livrée »** (Journal) la **retire**. La fiche d'un lit affiche ses **commandes en attente avec l'acheteur** (nom, téléphone, date, état, livraison, note — jamais de montant) ; les commandes antérieures à l'application sont un comptage initial « sans nom ». Le propriétaire **compte** (inventaire), **ajoute** une réception et **déplace** des pièces entre les deux stocks ; une cellule non comptée affiche « Non compté » (matelas) ou « En commande » (lit) — jamais un zéro trompeur — et une vente ne se bloque jamais, même à zéro. Les ventes de la Boutique 2 remontent automatiquement au stock du propriétaire ; le vendeur, lui, ne voit **aucune quantité**. Le stock ne contient **aucun montant** : ce n'est pas de la caisse.
- **Couleurs et nuances** — un modèle peut se décliner en **couleurs** (« Beige », « Bleu ») et en **nuances** nommées (« Sable », « Lin »), saisies en français et en arabe. Une nuance **est** une variante (produit × taille × nuance) : elle porte son prix, son prix d'achat, sa nature `En stock` / `Sur Commande`, sa ligne de stock et ses commandes en attente. Le **Mode de vente** du modèle (`En stock` / `Sur Commande`) s'applique à toutes ses nuances en un tap, avec surcharge possible. La première couleur **attache** les tailles déjà comptées sans perdre leur stock, une nuance qui a un historique ne se supprime pas, et un modèle sans couleur garde exactement l'interface d'avant.
- **Réglages** — catalogue complet (catégories renommables et extensibles, tailles, prix, _Prix d'achat_), **changement du code d'accès**, langue 🇫🇷/🇸🇦, thème clair/sombre/système, devise principale DA/MLAYEN, fond de caisse, sauvegarde JSON, inspecteur de synchronisation. Le code est vérifié sur le téléphone : Réglages s'ouvre tout de suite ; à l'ouverture de l'application, la session cloud se rafraîchit en arrière-plan.
- **Hors-ligne d'abord** — chaque écriture est persistée dans IndexedDB en quelques millisecondes puis poussée par une outbox idempotente. Le réseau n'est jamais dans le chemin d'une vente ; après la première ouverture, il ne l'est plus dans celui du déverrouillage : un vérificateur local répond immédiatement, et un marqueur d'import évite de retélécharger tout le cloud à chaque ouverture.
- **Bilingue** — interface française simple + arabe complet en RTL, avec les termes du comptoir algérien : _Fayda_, _Prix d'achat_ / _سعر الشراء_, _El Baki_, _Avance_, _Sur Commande_, _Masrouf_, _Sortie Caisse_.

## Stack

| Couche          | Choix                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| Application     | React 19 + TypeScript strict (`noUncheckedIndexedAccess`), Vite 8                                                  |
| Design          | Tailwind CSS v4, shadcn/ui sur **Base UI**, composants **coss ui**, Motion, Lucide (chrome) + Hugeicons (produits) |
| Typographie     | Plus Jakarta Sans (latin) + Alexandria (arabe), `tabular-nums` partout                                             |
| Données locales | IndexedDB via `idb`, repository + adaptateur local, outbox UUIDv4                                                  |
| Cloud (actif)   | Supabase Postgres + Auth + RLS (intégration Vercel), API `/api/verify-pin` + `/api/change-pin`                     |
| Tests           | Vitest + Testing Library (suite complète), Playwright (QA visuelle iPhone clair/sombre/arabe)                      |

## En ligne

- **Application :** https://drahmi-kappa.vercel.app
- **iPhone :** ouvrir le lien dans Safari → Partager → « Sur l'écran d'accueil » ; le lien reste privé.
- **Compte boutique :** `boutique@drahmi.dz` (serveur uniquement, aucun mot de passe dans le client).
- **Hébergement :** projet Vercel `drahmi`, connecté au dépôt GitHub privé `SalahAmm/drahmi` ; base Supabase provisionnée par l'intégration Marketplace.
- **Production :** CI GitHub Actions (typecheck, lint, suite complète, build, QA iPhone), sauvegarde cloud nocturne, en-têtes CSP/noindex, limitation du code PIN durable côté base, déverrouillage local-first vérifié.
- **Base :** exécuter `supabase/migrations/005_categories_and_family.sql` puis `006_linked_shop.sql` puis `007_stock.sql` puis `008_variant_options.sql` **avant** de déployer cette version (voir [DEPLOY_CHECKLIST.md](./DEPLOY_CHECKLIST.md)). Sans elles, les écritures concernées restent en file d'attente ; l'outbox les rejoue et rien n'est perdu, mais l'erreur est visible dans Réglages → Synchronisation.
- **Boutique liée (vendeur) :** une deuxième application, même base et même dépôt, pour l'employé du second magasin. Il vend, voit ses propres tickets dans « Mes ventes » et corrige ses erreurs — mais **jamais un total, la Fayda, le Prix d'achat, la Caisse ni les Bilans**. Le propriétaire lit ses tickets dans un onglet « Boutique 2 » (fiche, bilans, produits vendus, **export PDF**), en lecture seule, et peut **changer le code d'accès de l'employé depuis Réglages**. Migration `006_linked_shop.sql`, procédure dans [docs/runbook.md](./docs/runbook.md). Un déploiement sans cette migration reste sûr : l'application lit l'absence de lien comme « aucune boutique liée ».

## Démarrage

```bash
npm install
npm run dev        # mode local, code 123456
```

```bash
npm run typecheck
npm run lint
npm run test
npm run build           # application du propriétaire
npm run build:vendeur   # application de la boutique liée (VITE_ROLE=vendeur)
npm run qa              # build puis captures Playwright dans .qa-screenshots/
npm run qa:vendeur      # QA du vendeur : un seul onglet, aucun terme monétaire
```

Provisionnement de la boutique liée (service role, jamais de secret affiché) :
`npm run provision:linked` puis `npm run verify:linked` — voir [docs/runbook.md](./docs/runbook.md).

En local, sans variables `VITE_SUPABASE_*`, l'application démarre en mode local avec le catalogue de démarrage et le code `123456`. La production est déjà branchée sur Supabase via l'intégration Vercel : le code d'accès et le compte boutique sont gérés côté serveur.

## Structure

```
src/
├── app/            # coquille, onglets, effets de thème et de langue
├── components/     # primitives (coss) + marque + contrôles (montant, numpad, filtres)
├── data/           # IndexedDB, seed, repository, outbox, adaptateurs local/Supabase
│                   # + linked-shop (lecture propriétaire) et vendeur-catalogue (miroir)
├── domain/         # types, argent entier, dates métier, options (couleurs/nuances), métriques, stock (fonctions pures)
├── features/       # auth, install, onboarding, sell, journal, insights, stock, settings, linked
├── i18n/           # dictionnaire FR/AR typé
└── state/          # store zustand + hooks de sélection (+ store linked-shop séparé)
api/                # /api/verify-pin, /api/change-pin (PBKDF2 + rate limit) et /api/health
supabase/           # migrations + seed + RLS
scripts/            # icônes PWA, hash du code, QA Playwright
docs/adr/           # décisions d'architecture
GLOSSARY.md         # vocabulaire métier (source de vérité)
DESIGN_SYSTEM.md    # système de design (source de vérité)
DEPLOY_CHECKLIST.md # mise en ligne en 5 minutes
```

## Règles non négociables

Toutes les sommes sont des **entiers de dinars**. Le coût est **snapshoté** sur chaque ligne de vente : modifier le catalogue demain ne réécrit jamais la _Fayda_ d'hier. Les ventes et paiements sont immuables ; une annulation crée un mouvement de remboursement et retire la vente des totaux, sans jamais rejouer la marge. Une vente saisie par erreur se retire par une **correction traçable** : elle sort des bilans et de la caisse sans mouvement, reste au Journal et peut être rétablie. Une **couleur** n'est pas une note : une **nuance** est une variante, avec sa propre ligne de stock, et une nuance qui a bougé ne se supprime jamais — l'éditeur l'explique et le dépôt refuse.

## Documentation

- [AGENTS.md](./AGENTS.md) — consignes de travail pour les agents
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) — tokens, composants, motion, RTL, gates
- [GLOSSARY.md](./GLOSSARY.md) — vocabulaire métier
- [docs/adr/](./docs/adr/README.md) — décisions structurantes, dont 0007 (catégories personnalisées), 0008 (_Prix d'achat_), 0011 (stock partagé) et 0012 (couleurs et nuances)
- [DEPLOY_CHECKLIST.md](./DEPLOY_CHECKLIST.md) — Supabase + Vercel + iPhone
- [docs/runbook.md](./docs/runbook.md) — exploitation, sauvegardes, rollback, incidents
- [docs/PERFORMANCE.md](./docs/PERFORMANCE.md) — mesures de fluidité iPhone/Android et budgets
- [docs/GUIDE-FRERE.md](./docs/GUIDE-FRERE.md) — guide simple du frère (vente, coûts, synchronisation)

Dépôt privé, sans licence publique.
