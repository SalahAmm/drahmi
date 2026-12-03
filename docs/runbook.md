# Drahmi — Runbook production

> Document opérateur. Ne contient aucun secret. Les valeurs sensibles vivent dans
> Vercel Environment Variables, `.env.shop.local`, `.env.staging.local` et le
> gestionnaire de mots de passe. Le dépôt GitHub est privé.

## Surfaces

| Surface        | URL                                                         |
| -------------- | ----------------------------------------------------------- |
| Application    | https://drahmi-kappa.vercel.app                             |
| Alias Git main | https://drahmi-git-main-salahs-projects-3d6de3d3.vercel.app |
| Projet Vercel  | https://vercel.com/salahs-projects-3d6de3d3/drahmi          |
| Base Supabase  | https://supabase.com/dashboard/project/azhxiusqgtnzksrzommo |
| Dépôt GitHub   | https://github.com/SalahAmm/drahmi                          |
| Santé          | https://drahmi-kappa.vercel.app/api/health                  |

## Environnements

| Environnement         | Données                                               | Usage                                       |
| --------------------- | ----------------------------------------------------- | ------------------------------------------- |
| Production            | `shop_id` du vrai compte boutique                     | L'iPhone du frère uniquement                |
| Preview               | `shop_id` du compte de test `staging@drahmi.dz`       | Tests E2E et vérifications avant production |
| Development (Vercel)  | local-first, sans cloud                               | `vercel dev`                                |
| Local (`npm run dev`) | `.env.local` (production) ou local si variables vides | Développement ; `npm run qa` force le local |

**Règle d'or :** ne jamais lancer un test destructif avec les identifiants de
production. Les tests de ventes, clôtures et restaurations utilisent le compte
Preview (test) qui est isolé par RLS (`shop_id = auth.uid()`).

## Déploiement

1. Toute modification passe par une branche + CI GitHub Actions.
2. Déployer d'abord en Preview (Vercel le fait sur la branche), lancer le smoke test Preview.
3. Merger dans `main` → Vercel déploie automatiquement en Production.
4. Vérifier `/api/health`, la page, l'API PIN et le manifeste.
5. Surveiller les logs Vercel 24 h.

Le projet est connecté à GitHub ; chaque push sur `main` déploie. L'auteur des
commits doit correspondre au compte GitHub (`SalahAmm
<159954881+SalahAmm@users.noreply.github.com>`) sinon Vercel bloque le déploiement
Git (« couldn't find a Git account for the commit author »).

## Sauvegardes

- **Automatique :** GitHub Actions `backup.yml`, chaque nuit, export JSON des
  tables publiques via PostgREST. Artifact privé conservé 30 jours. Secrets
  `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` dans GitHub → Settings → Secrets.
- **Locale :** `D:\Drahmi\.backups\*.json` (gitignoré), créée avant toute
  migration ou opération risquée.
- **Supabase :** sauvegardes quotidiennes du plan ; ne pas en dépendre seul.

### Restaurer

1. **Depuis l'app (recommandé pour un iPhone)** : Réglages → _Restaurer depuis le
   cloud_. L'app télécharge le snapshot cloud et remplace les données locales.
   Les ventes non synchronisées sont perdues : synchroniser avant.
2. **Depuis un export local** : Réglages → _Importer_, après confirmation.
3. **Base complète** : partir du dernier artifact JSON, vérifier les compteurs,
   restaurer dans un projet Supabase vide (migrations + seed + copie des lignes
   avec `shop_id` d'origine), puis pointer l'app dessus. Tester sur Preview avant.

## Changer le code d’accès

Le propriétaire le change lui-même dans **Réglages → Code d’accès → Changer le code** (6 chiffres, connexion requise). Le hash est écrit dans `public.shop_credentials` ; l’ancien code cesse immédiatement de fonctionner en ligne.

- `ACCESS_CODE_HASH` n’est qu’un **code de démarrage** : dès qu’une ligne `shop_credentials` existe, c’est elle qui fait foi. Ne pas compter sur l’ancienne variable après le premier changement.
- Le nouvel hash est PBKDF2-SHA256, sel aléatoire, jamais de code en clair.
- Après le changement, le vérificateur hors-ligne du téléphone est remis à jour. Sur un autre appareil, verrouiller/déverrouiller en ligne une fois.
- **Code perdu / récupération** : avec l’accès Supabase, générer un hash puis mettre à jour la ligne (ne pas la supprimer, sinon le code de démarrage redevient actif) :

```powershell
node scripts/hash-pin.mjs <6 chiffres>
# puis, côté serveur uniquement :
# upsert shop_credentials(shop_email, pin_hash, updated_at)
```

## Incident

- **Supabase indisponible** : l'app continue en local ; l'outbox se vide au
  retour du réseau. Ne pas réinstaller l'app pendant l'incident.
- **Déploiement cassé** : Vercel → Deployments → déploiement précédent →
  _Promote to Production_. Aucune migration destructive n'est appliquée sans
  sauvegarde préalable.
- **Fuite de secret** : révoquer/rouler `SHOP_PASSWORD`, `ACCESS_CODE_HASH`,
  `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Settings → API), puis redéployer.
- **Perte de téléphone** : révoquer la session Supabase (Auth → Users → sign out),
  changer le mot de passe boutique et le code d'accès, puis réinstaller.

## Monitoring

- UptimeRobot (gratuit) : HTTP(s) sur `/api/health`, intervalle 5 min, alerte email.
- Vercel → Logs : erreurs Edge `/api/verify-pin`, `/api/health`.
- GitHub Actions : CI, backup nocturne ; vérifier l'onglet Actions chaque semaine.

## Limites connues

- Un seul opérateur / un seul compte boutique ; pas de multi-appareils simultané.
- Pas de PITR base (plan gratuit) : la sauvegarde JSON nocturne est la protection.
- L'échange de taille trace l'événement par une note de vente, pas par une table
  d'audit complète.
- Le branch protection GitHub est indisponible sur un dépôt privé gratuit ; la CI
  et la revue de code sont les garde-fous.
