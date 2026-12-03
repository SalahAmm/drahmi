# Drahmi — consignes agents

Drahmi est une **PWA iPhone privée, local-first**, pour la boutique algérienne de matelas et de lits sur commande **Literie & Lits**. Un seul opérateur : le frère du commanditaire, non technique, sur son propre iPhone. Français impeccable, vocabulaire marchand algérien, zéro friction : trois taps pour une vente, zéro clavier iOS pour saisir un montant.

Le niveau de finition attendu est celui d'une application commerciale phare (Shopify, Revolut, Linear) — jamais un prototype, jamais une grille grise, jamais un dégradé générique.

## État du projet

**Phase 0 — cadrage en cours.** Le dépôt est amorcé (Vite, React, TypeScript strict, PWA, Vitest, conventions agents). Les 30 questions de cadrage sont dans `.scratch/0001-grill-questions/questions.md` (local, non versionné).

**Ne pas écrire de spec, de tickets, d'écrans ni de modèle de données métier** tant que l'utilisateur n'a pas répondu et confirmé l'ensemble des 30 questions. Après confirmation : `/to-spec`, `/to-tickets`, puis implémentation.

## Commandes

| Commande               | Rôle                                        |
| ---------------------- | ------------------------------------------- |
| `npm run dev`          | Serveur de développement                    |
| `npm run typecheck`    | `tsc -b --force`, zéro erreur               |
| `npm run lint`         | Oxlint                                      |
| `npm run test`         | Vitest                                      |
| `npm run build`        | Typecheck + build Vite + service worker PWA |
| `npm run preview`      | Sert le build de production                 |
| `npm run format`       | Prettier (écrit)                            |
| `npm run format:check` | Prettier (vérifie)                          |

## Règles non négociables

1. **Argent = entiers en dinars.** Aucun flottant, aucune division monétaire en virgule flottante. Tout montant en base et dans le code est un `number` entier de DA (ou un type dédié), jamais un float.
2. **Snapshot du coût.** Chaque vente conserve `cost_price_da` au moment de la création. Une modification future du catalogue ne doit jamais réécrire la _Fayda_ historique.
3. **Local-first d'abord.** Toute écriture (produit, vente, paiement, sortie caisse) est persistée dans IndexedDB en moins de 16 ms, puis poussée par une outbox idempotente. L'application ne attend jamais le réseau.
4. **Aucun mode furtif.** Pas de flou, pas de masquage des montants : _Fayda_, _Ras El Mal_ et _Caisse_ sont visibles et assumés. L'application est privée parce qu'elle est sur son iPhone, pas parce qu'elle cache.
5. **Une vente ne se bloque jamais.** Coût inconnu, article hors catalogue, avance partielle : il existe toujours un chemin en un tap pour terminer la vente.
6. **Français UI + termes métier algériens.** `VENDU`, `Fayda`, `Ras El Mal`, `Avance`, `Reste / El Baki`, `Sur Commande`, `Sortie Caisse`, `DA`, `Mlayen`. Aucun texte anglais visible.
7. **Prix doubles.** Toute somme affichée montre les DA en premier (ou Mlayen selon le réglage) et la conversion en Mlayen en dessous, avec `tabular-nums` sur tous les chiffres.
8. **Couleurs sémantiques.** Émeraude = _Fayda_ / succès ; ambre = _Ras El Mal_ / avance en attente ; cramoisi réservé aux ventes sous le coût (`Perte !`) et aux sorties de caisse.
9. **Mobile iPhone uniquement d'abord.** 390 × 844 est le viewport de référence. Pas de débordement horizontal, boutons principaux ≥ 48 px (`VENDU` ≥ 56 px), zones de sécurité iOS respectées, pas d'occlusion par la barre d'onglets.
10. **Aucune suppression dure.** Ventes et paiements sont immuables ; annulation, retour ou échange produisent des événements traçables.

## Architecture cible (décidée dans le brief)

- **3 onglets** : `Vendre` (cockpit + catalogue + feuille de vente), `Journal` (caisse, avances, sorties, corrections), `Bilans` (KPI, graphiques, classements).
- **Réglages / Catalogue caché** derrière l'icône d'engrenage protégée par code.
- **Stockage** : IndexedDB via `idb` + `Repository` + `BackendAdapter`.
  - `LocalDevAdapter` actif automatiquement sans `VITE_SUPABASE_URL` (PIN de test `1234567`, données de démarrage réalistes).
  - `SupabaseAdapter` prêt pour l'étape cloud finale (Postgres, RLS, outbox, API `/api/verify-pin`).
- **Auth** : écran de verrouillage 7 chiffres, session persistante (une seule authentification).
- **Production** : migrations Supabase, seed, API PIN, `vercel.json`, checklist de déploiement — livrés prêts, mais le cloud n'est branché qu'à la toute fin.

## Documentation de domaine

- Lire `GLOSSARY.md` avant de nommer un concept métier ; utiliser son vocabulaire exact (pas de synonymes non listés).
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
