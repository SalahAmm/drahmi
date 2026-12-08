# Déploiement — 5 minutes

> **Déjà exécutée le 3 décembre 2026.** Production : https://drahmi-kappa.vercel.app — Supabase et Vercel sont branchés. Cette checklist reste la procédure de référence pour une reconstruction ou un nouveau projet.

Drahmi fonctionne déjà **100 % hors-ligne** sur l'iPhone (mode local, code `123456`). Cette checklist branche la sauvegarde et la synchronisation cloud. Elle se fait une fois, avec un ordinateur.

> Le cloud est optionnel. Tant que les variables `VITE_SUPABASE_*` sont vides, l'application reste en mode local et ne demande aucun compte.

---

## 1. Supabase (2 minutes)

1. Créez un projet sur [supabase.com](https://supabase.com) — région **eu-west** ou **eu-central** (proche de l'Algérie), mot de passe de base de données fort, conservé dans un gestionnaire de mots de passe.
2. **Authentication → Users → Add user** : email `shop@drahmi.local`, mot de passe fort, cochez **Auto Confirm User**. Notez ce mot de passe : il servira uniquement au serveur.
3. **SQL Editor → New query** : collez le contenu de `supabase/migrations/001_initial_schema.sql`, puis **Run**. Attendez « Success ».
4. Nouvelle query : collez `supabase/seed.sql`, puis **Run**. Les 7 familles de produits et 18 tailles sont créées.
5. Nouvelle query : collez `supabase/migrations/002_sale_cancel_kind.sql`, puis **Run** (colonne de la suppression « erreur de saisie »).
6. **Project Settings → API** : notez `Project URL` et `anon public key`.

## 1 bis. Mettre à jour une base existante (migrations)

À chaque version qui ajoute une colonne, exécutez le fichier de migration correspondant dans **SQL Editor → New query → Run**, **avant** de déployer l'application (le fichier est idempotent, il peut être relancé sans risque).

| Migration                  | Version                                   | Rôle                                              |
| -------------------------- | ----------------------------------------- | ------------------------------------------------- |
| `002_sale_cancel_kind.sql` | suppression d'une vente saisie par erreur | ajoute `sales.cancel_kind` (`refund` / `mistake`) |

Tant que cette migration n'est pas exécutée, l'application continue de vendre et de synchroniser normalement ; seule la suppression d'une vente pour erreur reste en attente de synchronisation (Réglages → Synchronisation affiche l'erreur).

## 2. Vercel (2 minutes)

1. Importez ce dépôt dans Vercel. Framework détecté : **Vite**. Build : `npm run build`. Output : `dist`. (`vercel.json` s'en occupe.)
2. **Settings → Environment Variables** (Production) :

```
VITE_SUPABASE_URL=https://<projet>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
SUPABASE_URL=https://<projet>.supabase.co
SUPABASE_ANON_KEY=<anon public key>
SHOP_EMAIL=shop@drahmi.local
SHOP_PASSWORD=<mot de passe du user Supabase>
ACCESS_CODE_HASH=<hash généré ci-dessous>
```

3. Générez le hash du code à 6 chiffres (remplacez `123456` par le code choisi) :

```bash
node scripts/hash-pin.mjs 123456
```

Copiez la ligne `pbkdf2$sha256$...` dans `ACCESS_CODE_HASH`. Ce hash n'est jamais exposé au navigateur. 4. **Deploy**. Notez l'URL de production (`https://…vercel.app`).

## 3. iPhone (1 minute)

1. Ouvrez l'URL dans **Safari** sur l'iPhone de la boutique.
2. **Écran d'installation** : Partager → « Sur l'écran d'accueil » → Ajouter.
3. Ouvrez Drahmi **depuis l'écran d'accueil** (pas depuis Safari), puis entrez le code à 6 chiffres.
4. Choisissez la langue (Français / العربية), vérifiez le catalogue dans **Réglages → Catalogue**, et faites une vente test.
5. Dans **Réglages → Synchronisation**, vérifiez « Cloud connecté » puis vendez quelque chose : la file doit retomber à 0.

> ⚠️ Saisissez toujours les données depuis l'application installée. Sur iOS, un onglet Safari et l'application installée ont deux stockages séparés.

## 4. Changer le code d'accès plus tard

1. Générez un nouveau hash : `node scripts/hash-pin.mjs <nouveau code>`.
2. Mettez à jour `ACCESS_CODE_HASH` dans Vercel → **Redeploy**.
3. Aucun autre changement n'est nécessaire ; la session iPhone reste valide.

## 5. Sauvegarde et restauration

- **Réglages → Données → Exporter une copie** : un fichier JSON complet, enregistré dans Fichiers / partagé vers WhatsApp ou iCloud. À faire une fois par mois.
- **Importer** remplace les données locales par le fichier choisi.
- Le cloud est une sauvegarde continue des écritures ; l'export JSON reste la restauration garantie.

## Dépannage

| Symptôme                                     | Cause probable                      | Correction                                                           |
| -------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------- |
| `server_not_configured`                      | variables serveur manquantes        | ajouter les 6 variables Vercel, redéployer                           |
| `rate_limited`                               | 6 mauvais codes en 1 minute         | attendre 60 s                                                        |
| `invalid_code`                               | mauvais code                        | vérifier le code, ou régénérer `ACCESS_CODE_HASH`                    |
| Application vide côté cloud                  | RLS / mauvais utilisateur           | vérifier que les données ont été créées par le même user Supabase    |
| « Local prêt » au lieu de « Cloud connecté » | `VITE_SUPABASE_*` absentes du build | ajouter les variables **avant** le build puis redéployer             |
| Ancienne version affichée                    | service worker                      | fermer/réouvrir l'application ; un toast « Nouvelle version » suffit |
| Vente supprimée qui reste en attente         | migration `002` non exécutée        | exécuter `002_sale_cancel_kind.sql` puis Synchroniser                |

## Ce qui reste local par choix

Les ventes, paiements et sorties de caisse sont d'abord écrits dans IndexedDB puis poussés par une **outbox idempotente** (`UUIDv4` + `updated_at`). Une coupure réseau, un avion ou une cave sans signal ne bloquent jamais une vente. Le PIN, lui, protège l'accès à l'application et n'est vérifié par le serveur qu'à l'ouverture de session.
