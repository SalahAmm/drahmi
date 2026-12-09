# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root — the single source of truth for shop vocabulary (_Fayda_, _Prix d'achat_, _Catégorie_, _Avance_, _Reste_, _Sur Commande_…).
- **`docs/adr/`** — read ADRs that touch the area you are about to work in.

If any of these files do not exist, **proceed silently**. Don't flag their absence and don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

This is a single-context repo:

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-local-first-indexeddb-outbox.md
│   └── 0002-integer-dinars-and-cost-snapshots.md
└── src/
```

ADRs are short. One paragraph is enough. See `docs/adr/README.md` for the format and the current list.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name, a UI string), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need is not in the glossary yet, that is a signal: either you are inventing language the project does not use (reconsider) or there is a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (local-first outbox), but worth reopening because…_
