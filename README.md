# Drahmi — Literie & Lits

**La caisse de poche d'une boutique algérienne de matelas et de lits sur commande.** Une PWA iPhone privée, en français et en arabe, pensée pour un seul utilisateur : trois taps pour une vente, zéro calcul mental, et une _Fayda_ toujours juste.

> Utilisée par le patron sur son propre iPhone, installée depuis Safari — l'expérience d'une application Shopify/Revolut, pas d'un prototype.

![Vendre](docs/screenshots/vendre-light.png)

<p align="center">
  <img src="docs/screenshots/vendre-dark.png" width="24%" alt="Mode sombre" />
  <img src="docs/screenshots/journal-light.png" width="24%" alt="Journal et caisse" />
  <img src="docs/screenshots/bilans-light.png" width="24%" alt="Bilans" />
  <img src="docs/screenshots/vendre-ar.png" width="24%" alt="Interface arabe RTL" />
</p>

## Ce que fait l'application

- **Vendre** — cockpit du jour (_Fayda nette_, _Caisse encaissée_, _Ras El Mal_), catalogue par familles, feuille de vente avec tailles en un tap, steppers de négociation, marge en direct, garde-fou _Perte_, paiement comptant ou _Avance / Sur Commande_, annulation immédiate.
- **Journal** — _Caisse Attendue_ du tiroir, _À encaisser_ (avances et restes), _Sorties Caisse_ en deux taps, clôture avec comptage et écart, détail de vente, coût à saisir, échange de taille, remboursement.
- **Bilans** — KPI de période, graphique _Caisse vs Fayda_ jour par jour, répartition capital/profit, meilleurs modèles et tailles, coûts en attente.
- **Réglages** — catalogue complet (familles, tailles, prix, _Ras El Mal_), langue 🇫🇷/🇸🇦, thème clair/sombre/système, devise principale DA/MLAYEN, fond de caisse, sauvegarde JSON, inspecteur de synchronisation.
- **Hors-ligne d'abord** — chaque écriture est persistée dans IndexedDB en quelques millisecondes puis poussée par une outbox idempotente. Le réseau n'est jamais dans le chemin d'une vente.
- **Bilingue** — interface française simple + arabe complet en RTL, avec les termes du comptoir algérien : _Fayda_, _Ras El Mal_, _El Baki_, _Avance_, _Sur Commande_, _Masrouf_, _Sortie Caisse_.

## Stack

| Couche            | Choix                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------- |
| Application       | React 19 + TypeScript strict (`noUncheckedIndexedAccess`), Vite 8                       |
| Design            | Tailwind CSS v4, shadcn/ui sur **Base UI**, composants **coss ui**, Motion, Lucide      |
| Typographie       | Plus Jakarta Sans (latin) + Alexandria (arabe), `tabular-nums` partout                  |
| Données locales   | IndexedDB via `idb`, repository + adaptateur local, outbox UUIDv4                       |
| Cloud (optionnel) | Supabase Postgres + Auth + RLS, API Vercel `/api/verify-pin` (PBKDF2)                   |
| Tests             | Vitest + Testing Library (23 tests), Playwright (QA visuelle iPhone clair/sombre/arabe) |

## Démarrage

```bash
npm install
npm run dev        # mode local, code 1234567
```

```bash
npm run typecheck
npm run lint
npm run test
npm run build
npm run qa         # build puis captures Playwright dans .qa-screenshots/
```

Aucune variable d'environnement n'est nécessaire : sans `VITE_SUPABASE_URL`, l'application démarre en mode local, avec le catalogue algérien de démarrage et le code `1234567`.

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
api/                # /api/verify-pin (Vercel Edge, PBKDF2 + session Supabase)
supabase/           # migrations + seed + RLS
scripts/            # icônes PWA, hash du code, QA Playwright
docs/adr/           # décisions d'architecture
GLOSSARY.md         # vocabulaire métier (source de vérité)
DESIGN_SYSTEM.md    # système de design (source de vérité)
DEPLOY_CHECKLIST.md # mise en ligne en 5 minutes
```

## Règles non négociables

Toutes les sommes sont des **entiers de dinars**. Le coût est **snapshoté** sur chaque ligne de vente : modifier le catalogue demain ne réécrit jamais la _Fayda_ d'hier. Les ventes et paiements sont immuables ; une correction produit un événement traçable. Le mode _Perte_ avertit et demande une confirmation longue + un motif, mais ne bloque jamais une vente.

## Documentation

- [AGENTS.md](./AGENTS.md) — consignes de travail pour les agents
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) — tokens, composants, motion, RTL, gates
- [GLOSSARY.md](./GLOSSARY.md) — vocabulaire métier
- [docs/adr/](./docs/adr/README.md) — décisions structurantes
- [DEPLOY_CHECKLIST.md](./DEPLOY_CHECKLIST.md) — Supabase + Vercel + iPhone

Dépôt privé, sans licence publique.
