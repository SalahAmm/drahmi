# Décisions d'architecture (ADR)

Chaque décision structurante de Drahmi est enregistrée ici, une décision par fichier, numérotée `0001-<slug>.md`.

## Format

Une décision se raconte en une à trois phrases :

```md
# Titre court de la décision

Le contexte, ce qui a été décidé, et pourquoi.
```

Sections optionnelles uniquement quand elles apportent quelque chose : `## Considered Options`, `## Consequences`.

Une décision est enregistrée seulement si elle est **difficile à inverser**, **surprenante sans contexte** et **le résultat d'un vrai arbitrage**. Sinon, elle vit simplement dans le code.

## Journal

Aucune décision enregistrée pour l'instant. Les premières sont attendues après la phase de cadrage (`/grill-with-docs`) :

- stockage local-first et outbox ;
- argent en entiers de dinars et snapshot du coût ;
- authentification par code à 7 chiffres et mode cloud différé.
