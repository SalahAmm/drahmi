# « Ras El Mal » renommé « Prix d'achat » à l'écran, identifiants internes conservés

Le terme affiché est désormais **Prix d'achat** / **سعر الشراء** partout où l'opérateur le lit : cockpit de Vendre, feuille de vente, Journal, Bilans, bilan PDF, Réglages et guide. C'est le même montant qu'avant — le coût d'achat grossiste mis de côté pour racheter du stock — seul le nom change, pour coller au vocabulaire réel du comptoir et rester compréhensible en français simple. Les identifiants internes ne bougent pas : `Metrics.rasElMal`, les tokens `--capital`, `--capital-bright`, `--capital-soft`, les classes `text-capital` / `bg-capital-soft` et les clés i18n `sell.capital`, `insights.capital`, `sheet.cost` gardent leur nom historique et ne reçoivent qu'une nouvelle valeur.

## Options considérées

- **Renommer aussi les identifiants** (`capital` → `prixAchat`, avec migration des sauvegardes, du cloud et de l'outbox) : rejeté. Le gain est nul côté opérateur et le risque élevé (copies JSON, lignes cloud, tests, anciennes versions en cache).
- **Nouveaux identifiants en alias des anciens** : rejeté. Deux sources de vérité pour un même montant, et une dette qui ne se rembourse jamais.
- **Garder « Ras El Mal » en second libellé** : rejeté. L'interface doit rester simple : un seul terme visible par concept.

## Conséquences

- Aucune migration de données ni de contrat de synchronisation : les sauvegardes et les lignes cloud existantes restent valides.
- `GLOSSARY.md` définit **Prix d'achat** et classe **Ras El Mal** dans les termes évités (terme historique) ; les documents de projet emploient le nouveau terme.
- Les tokens ambre continuent de porter le prix d'achat et l'avance en attente. L'ADR 0004 reste un document historique : ses exemples de vocabulaire comptoir ne sont plus le libellé affiché.
- Toute future évolution du vocabulaire passe par une nouvelle décision, jamais par un renommage silencieux des identifiants.
