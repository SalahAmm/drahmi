# Drahmi — Literie & Lits

PWA iPhone **local-first** et privée pour une boutique algérienne de matelas et de lits sur commande. Elle remplace le carnet, la calculatrice et les notes WhatsApp du patron : ventes en 3 taps, _Fayda_ nette, _Ras El Mal_, caisse du jour, avances et _reste_, bilans.

L'application est conçue pour un usage à une personne, sur son propre iPhone, installée depuis Safari sur l'écran d'accueil — avec le niveau de finition d'une application Shopify ou Revolut.

## Statut

**Phase 0 — amorçage.** Le dépôt, le toolchain et les conventions agents sont en place. Le build produit démarre **après** les 30 questions de cadrage (`/grill-with-docs`) et la confirmation du modèle métier.

- Questions de cadrage : `.scratch/0001-grill-questions/questions.md` (local, non versionné)
- Vocabulaire métier : [GLOSSARY.md](./GLOSSARY.md)
- Décisions d'architecture : [docs/adr/](./docs/adr/README.md)
- Consignes agents : [AGENTS.md](./AGENTS.md)

## Stack

| Couche                | Choix                                                                     |
| --------------------- | ------------------------------------------------------------------------- |
| App                   | Vite + React 19 + TypeScript strict (`noUncheckedIndexedAccess`)          |
| PWA                   | `vite-plugin-pwa` (manifeste, service worker, install iOS)                |
| Tests                 | Vitest + Testing Library (unitaires/composants), Playwright (QA visuelle) |
| Qualité               | Oxlint, Prettier                                                          |
| Données (phase build) | IndexedDB (`idb`), adaptateur local + outbox, Supabase en option          |
| UI (phase build)      | Tailwind v4, shadcn/ui sur Base UI, coss ui, Motion, Lucide               |

## Commandes

```bash
npm install        # installer les dépendances
npm run dev        # serveur de développement
npm run typecheck  # TypeScript strict, zéro erreur
npm run lint       # Oxlint
npm run test       # Vitest
npm run build      # build de production (typecheck + Vite + PWA)
npm run preview    # servir le build de production
npm run format     # Prettier
```

## Structure

```
.
├── AGENTS.md              # Consignes canoniques pour les agents
├── GLOSSARY.md            # Vocabulaire métier (Fayda, Ras El Mal, …)
├── docs/
│   ├── adr/               # Décisions d'architecture
│   └── agents/            # Conventions agents (domaine, issue tracker, triage)
├── public/                # Icônes PWA
├── src/                   # Application React
└── .agents/skills/        # Skills Matt Pocock installés dans le dépôt
```
