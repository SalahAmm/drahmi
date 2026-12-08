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

- **Vendre** — cockpit du jour (_Fayda nette_, _Caisse encaissée_, _Ras El Mal_), catalogue **My Life Mattress** (12 matelas × 5 tailles + 18 lits × 4 tailles), feuille de vente avec tailles en un tap, steppers de négociation, marge en direct, garde-fou _Perte_, paiement comptant ou _Avance / Sur Commande_, annulation immédiate.
- **Journal** — _Caisse Attendue_ du tiroir, _À encaisser_ (avances et restes), _Sorties Caisse_ en deux taps, clôture avec comptage et écart, détail de vente, coût à saisir, échange de taille, remboursement, livraison.
- **Bilans** — phrase claire « Aujourd'hui, vous avez gagné … », pont Ventes/Encaissé/Ras El Mal/Sorties, graphique lisible Caisse vs Fayda _avec le montant qui s'affiche quand on touche une barre_, archive **Chaque article vendu** (toutes les lignes, même hors catalogue ou produit supprimé) avec **suppression d'une vente saisie par erreur** (trace gardée au Journal, rétablissement possible), classements, et **Bilan des ventes** mois par mois / année par année avec **export PDF hors ligne** (FR et AR).
- **Réglages** — catalogue complet (familles, tailles, prix, _Ras El Mal_), **changement du code d’accès**, langue 🇫🇷/🇸🇦, thème clair/sombre/système, devise principale DA/MLAYEN, fond de caisse, sauvegarde JSON, inspecteur de synchronisation.
- **Hors-ligne d'abord** — chaque écriture est persistée dans IndexedDB en quelques millisecondes puis poussée par une outbox idempotente. Le réseau n'est jamais dans le chemin d'une vente.
- **Bilingue** — interface française simple + arabe complet en RTL, avec les termes du comptoir algérien : _Fayda_, _Ras El Mal_, _El Baki_, _Avance_, _Sur Commande_, _Masrouf_, _Sortie Caisse_.

## Stack

| Couche          | Choix                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------- |
| Application     | React 19 + TypeScript strict (`noUncheckedIndexedAccess`), Vite 8                              |
| Design          | Tailwind CSS v4, shadcn/ui sur **Base UI**, composants **coss ui**, Motion, Lucide             |
| Typographie     | Plus Jakarta Sans (latin) + Alexandria (arabe), `tabular-nums` partout                         |
| Données locales | IndexedDB via `idb`, repository + adaptateur local, outbox UUIDv4                              |
| Cloud (actif)   | Supabase Postgres + Auth + RLS (intégration Vercel), API `/api/verify-pin` + `/api/change-pin` |
| Tests           | Vitest + Testing Library (109 tests), Playwright (QA visuelle iPhone clair/sombre/arabe)       |

## En ligne

- **Application :** https://drahmi-kappa.vercel.app
- **iPhone :** ouvrir le lien dans Safari → Partager → « Sur l'écran d'accueil » ; le lien reste privé.
- **Compte boutique :** `boutique@drahmi.dz` (serveur uniquement, aucun mot de passe dans le client).
- **Hébergement :** projet Vercel `drahmi`, connecté au dépôt GitHub privé `SalahAmm/drahmi` ; base Supabase provisionnée par l'intégration Marketplace.
- **Production :** CI GitHub Actions (typecheck, lint, 79 tests, build, QA iPhone), sauvegarde cloud nocturne, en-têtes CSP/noindex, limitation du code PIN durable côté base, verrouillage hors-ligne vérifié.

## Démarrage

```bash
npm install
npm run dev        # mode local, code 123456
```

```bash
npm run typecheck
npm run lint
npm run test
npm run build
npm run qa         # build puis captures Playwright dans .qa-screenshots/
```

En local, sans variables `VITE_SUPABASE_*`, l'application démarre en mode local avec le catalogue de démarrage et le code `123456`. La production est déjà branchée sur Supabase via l'intégration Vercel : le code d'accès et le compte boutique sont gérés côté serveur.

## Structure

```
src/
├── app/            # coquille, onglets, effets de thème et de langue
├── components/     # primitives (coss) + marque + contrôles (montant, numpad, filtres)
├── data/           # IndexedDB, seed, repository, outbox, adaptateurs local/Supabase
├── domain/         # types, argent entier, dates métier, métriques (fonctions pures)
├── features/       # auth, install, onboarding, sell, journal, insights, settings
├── i18n/           # dictionnaire FR/AR typé
└── state/          # store zustand + hooks de sélection
api/                # /api/verify-pin, /api/change-pin (PBKDF2 + rate limit) et /api/health
supabase/           # migrations + seed + RLS
scripts/            # icônes PWA, hash du code, QA Playwright
docs/adr/           # décisions d'architecture
GLOSSARY.md         # vocabulaire métier (source de vérité)
DESIGN_SYSTEM.md    # système de design (source de vérité)
DEPLOY_CHECKLIST.md # mise en ligne en 5 minutes
```

## Règles non négociables

Toutes les sommes sont des **entiers de dinars**. Le coût est **snapshoté** sur chaque ligne de vente : modifier le catalogue demain ne réécrit jamais la _Fayda_ d'hier. Les ventes et paiements sont immuables ; une annulation crée un mouvement de remboursement et retire la vente des totaux, sans jamais rejouer la marge. Une vente saisie par erreur se retire par une **correction traçable** : elle sort des bilans et de la caisse sans mouvement, reste au Journal et peut être rétablie.

## Documentation

- [AGENTS.md](./AGENTS.md) — consignes de travail pour les agents
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) — tokens, composants, motion, RTL, gates
- [GLOSSARY.md](./GLOSSARY.md) — vocabulaire métier
- [docs/adr/](./docs/adr/README.md) — décisions structurantes
- [DEPLOY_CHECKLIST.md](./DEPLOY_CHECKLIST.md) — Supabase + Vercel + iPhone
- [docs/runbook.md](./docs/runbook.md) — exploitation, sauvegardes, rollback, incidents
- [docs/PERFORMANCE.md](./docs/PERFORMANCE.md) — mesures de fluidité iPhone/Android et budgets
- [docs/GUIDE-FRERE.md](./docs/GUIDE-FRERE.md) — guide simple du frère (vente, coûts, synchronisation)

Dépôt privé, sans licence publique.
