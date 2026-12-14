# Déploiement — 5 minutes

> **Déjà exécutée le 3 décembre 2026.** Production : https://drahmi-kappa.vercel.app — Supabase et Vercel sont branchés. Cette checklist reste la procédure de référence pour une reconstruction ou un nouveau projet.

Drahmi fonctionne déjà **100 % hors-ligne** sur l'iPhone (mode local, code `123456`). Cette checklist branche la sauvegarde et la synchronisation cloud. Elle se fait une fois, avec un ordinateur.

> Le cloud est optionnel. Tant que les variables `VITE_SUPABASE_*` sont vides, l'application reste en mode local et ne demande aucun compte.

---

## 1. Supabase (2 minutes)

1. Créez un projet sur [supabase.com](https://supabase.com) — région **eu-west** ou **eu-central** (proche de l'Algérie), mot de passe de base de données fort, conservé dans un gestionnaire de mots de passe.
2. **Authentication → Users → Add user** : email `shop@drahmi.local`, mot de passe fort, cochez **Auto Confirm User**. Notez ce mot de passe : il servira uniquement au serveur.
3. **SQL Editor → New query** : collez le contenu de `supabase/migrations/001_initial_schema.sql`, puis **Run**. Attendez « Success ».
4. Nouvelle query : collez `supabase/seed.sql`, puis **Run**. Les modèles de démarrage et 18 tailles sont créés.
5. Nouvelle query : collez `supabase/migrations/002_sale_cancel_kind.sql`, puis **Run** (colonne de la suppression « erreur de saisie »).
6. Nouvelle query : collez `supabase/migrations/002_security_hardening.sql`, puis **Run** (limitation durable du code PIN).
7. Nouvelle query : collez `supabase/migrations/003_optional_variant_cost.sql`, puis **Run** (prix d'achat encore inconnu accepté).
8. Nouvelle query : collez `supabase/migrations/004_shop_credentials.sql`, puis **Run** (code d'accès changeable depuis l'application).
9. Nouvelle query : collez `supabase/migrations/005_categories_and_family.sql`, puis **Run** (catégories personnalisées).
10. Nouvelle query : collez `supabase/migrations/007_stock.sql`, puis **Run** (stock partagé, deux réserves).
11. Nouvelle query : collez `supabase/migrations/008_variant_options.sql`, puis **Run** (couleurs et nuances nommées).
12. **Project Settings → API** : notez `Project URL` et `anon public key`.

## 1 bis. Mettre à jour une base existante (migrations)

À chaque version qui ajoute une colonne, exécutez le fichier de migration correspondant dans **SQL Editor → New query → Run**, **avant** de déployer l'application (le fichier est idempotent, il peut être relancé sans risque).

| Migration                       | Version                                       | Rôle                                                                                                                                                                                |
| ------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `002_sale_cancel_kind.sql`      | suppression d'une vente saisie par erreur     | ajoute `sales.cancel_kind` (`refund` / `mistake`)                                                                                                                                   |
| `002_security_hardening.sql`    | limitation durable du code PIN                | compteurs de tentatives en base (RPC), sans Redis                                                                                                                                   |
| `003_optional_variant_cost.sql` | prix d'achat encore inconnu                   | rend `variants.cost_price_da` nullable                                                                                                                                              |
| `004_shop_credentials.sql`      | code d'accès changeable                       | table `shop_credentials` lue par `/api/verify-pin` et `/api/change-pin`                                                                                                             |
| `005_categories_and_family.sql` | catégories et instantané de catégorie         | retire le `check` de `products.family`, ajoute `shop_settings.categories` (`jsonb`) et `sale_lines.category_id` (`text`)                                                            |
| `006_linked_shop.sql`           | boutique liée (vendeur)                       | `shop_links`, `linked_shop_id()`, `linked_catalogue()` (sans prix d'achat), policies `select` additives                                                                             |
| `007_stock.sql`                 | stock partagé, pièces et commandes en attente | table `stock_movements` (quantités seules, aucune colonne monétaire), types `vente`/`commande`/`reception`/`inventaire`/`transfert`, RLS propriétaire, lecture additive du shop lié |
| `008_variant_options.sql`       | couleurs et nuances nommées                   | dix colonnes `option_*` nullables sur `variants` et `sale_lines`, `linked_catalogue()` recréée avec les cinq champs camelCase et toujours sans prix d'achat, `notify pgrst`         |

**La migration `007` doit être exécutée avant le déploiement de la version qui introduit le Stock.** Sans elle, l'application locale continue de fonctionner (ventes, caisse, bilans, stock local), mais les écritures de stock (mouvements de vente compris) restent en file d'attente : PostgREST refuse la table inconnue, l'outbox les rejoue et rien n'est perdu. L'erreur est visible dans **Réglages → Synchronisation**. Après exécution, touchez **Synchroniser**. En revanche, sans `007`, la lecture cloud complète échoue : un **appareil neuf** ne peut pas importer son snapshot et « Restaurer depuis le cloud » est indisponible — appliquer la migration avant tout changement de téléphone.

**Mise à jour « lits en commande ».** La migration `007` a été complétée deux fois après sa première application : colonne `deactivated_by`, puis types `commande` et raison `delivered`. **Ré-exécutez le fichier** dans le SQL Editor (idempotent : il élargit les contraintes sans toucher aux lignes), puis redéployez **le propriétaire et `drahmi-vendeur` ensemble**. Sans ce redéploiement, l'ancienne application continue de fonctionner mais les lits vendus ne s'ajoutent pas au stock : la commande n'apparaît pas comme « en commande » et la livraison ne la retire pas.

**Mise à jour de l'iPhone vers la version Stock.** L'application ouvre la base locale en version 2 : elle est migrée automatiquement au premier lancement et **toutes les données existantes sont conservées** (ventes, journal, catalogue, réglages). Par précaution, faites un **Réglages → Données → Exporter une copie** avant d'installer la nouvelle version. Le stock démarre « Non compté » : rien n'est inventé, le propriétaire fait son premier inventaire depuis l'onglet Stock. Aucune donnée de stock n'existe sur un appareil avant cette version : si un iPhone a servi aux essais d'une version de pré-lancement, **réinitialiser son stock** (Réglages → Données, ou comptage) avant de s'en servir pour de vrai.

**La migration `005` doit être exécutée avant le déploiement de la version qui introduit les catégories.** Sans elle, l'application locale continue de fonctionner (ventes, caisse, bilans, filtres), mais **chaque écriture de réglages** (le client envoie la liste des catégories dès qu'il en a une) et **chaque nouvelle ligne de vente** restent en file d'attente (PostgREST refuse les colonnes `shop_settings.categories` / `sale_lines.category_id` inconnues) ; l'outbox les rejoue et rien n'est perdu. L'erreur est visible dans **Réglages → Synchronisation**. Après exécution, touchez **Synchroniser** : la file repart sans perte. Les lignes de vente anciennes n'ont pas d'instantané de catégorie : elles retombent sur la catégorie actuelle du produit puis sur l'emblème, sans migration de données.

**Mise à jour « couleurs et nuances ».** La migration `008_variant_options.sql` doit être exécutée **avant** de déployer la version V4, et `drahmi-vendeur` se déploie **dans la même fenêtre** (le vendeur reçoit les couleurs par `linked_catalogue()`). Sans `008`, l'application locale continue de fonctionner : les couleurs restent locales et les écritures qui les portent attendent dans l'outbox (`400`/`PGRST204` côté PostgREST), puis repartent après la migration ; grâce à la garde tri-état, aucune nuance locale n'est effacée par une lecture cloud. Après exécution, touchez **Synchroniser** et vérifiez `has_family = true` et `leaks_cost = false` avec les requêtes du [runbook](./docs/runbook.md). **Aucune couleur n'est livrée avec l'application** : la production reste identique à avant V4 tant que le propriétaire ne crée pas ses couleurs.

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

## 6. Deuxième boutique (facultatif)

Une application séparée pour l'employé d'un second magasin, sur la **même base**. Procédure complète et retour arrière : [docs/runbook.md](./docs/runbook.md).

1. Appliquer `006_linked_shop.sql`.
2. Créer le compte de l'employé et le lien :
   `OWNER_EMAIL=… LINKED_EMAIL=… LINKED_PASSWORD=… LINKED_PIN_HASH=… npm run provision:linked`.
3. Nouveau projet Vercel **drahmi-vendeur** (même dépôt) avec `VITE_ROLE=vendeur` et **ses propres** identifiants ; jamais ceux du propriétaire.
4. Vérifier : `WRITE_PROBE=1 npm run verify:linked`.
5. Installer sur l'iPhone de l'employé, premier déverrouillage **en ligne** (le catalogue arrive du propriétaire), vente d'essai visible dans l'onglet « Boutique 2 ».

Le propriétaire ne change rien à son application : sans lien, elle reste à quatre onglets.

## 7. Stock partagé (après la mise à jour)

1. Appliquer `007_stock.sql` (ou le ré-exécuter : idempotent).
2. Déployer la nouvelle version ; à la première ouverture, l'iPhone migre sa base locale (les données existantes sont conservées).
3. **Déployer aussi `drahmi-vendeur` dans la même fenêtre** : une ancienne version du vendeur n'écrit ni la sortie d'un matelas ni l'entrée d'un lit en commande, et fausse la quantité jusqu'au prochain comptage.
4. **Réglages → Données → Exporter une copie** avant et après la mise à jour.
5. Ouvrir l'onglet **Stock**, choisir **Stock 1**, compter deux ou trois matelas, puis compter un lit : le nombre saisi pour un lit est le nombre de commandes déjà vendues non livrées.
6. Faire une vente de matelas en choisissant **Stock 2** dans « Quel stock ? », vérifier que la quantité baisse du bon côté.
7. Faire une vente de lit, choisir le stock, noter le nom du client, vérifier que la commande apparaît « N en commande » avec son acheteur ; puis ouvrir la vente dans le **Journal** → **Marquer livrée** et vérifier qu'elle disparaît.
8. Côté vendeur, la feuille de vente affiche le même sélecteur et les mêmes champs client (sans aucune quantité) : une vente de lit de la Boutique 2 apparaît dans le stock du propriétaire à la prochaine connexion.

## 8. Couleurs et nuances (après la mise à jour)

1. Appliquer `008_variant_options.sql` (ou le ré-exécuter : idempotent), puis exécuter les **requêtes de vérification** de [docs/runbook.md](./docs/runbook.md) (section « Couleurs et nuances »). Aucune ne doit échouer.
2. Déployer le propriétaire, puis **`drahmi-vendeur` dans la même fenêtre**. Le vendeur reçoit les couleurs par `linked_catalogue()` avec un miroir rafraîchi au plus toutes les **5 minutes**.
3. **Réglages → Données → Exporter une copie** avant et après la mise à jour.
4. Sur l'iPhone du propriétaire : **Réglages → Catalogue**, ouvrir un modèle, puis **Couleurs et nuances** → **Ajouter une couleur** → ajouter deux nuances. Enregistrer.
5. **Stock** : vérifier que les tailles déjà comptées gardent leur quantité, désormais lue sur la **nuance** ; une couleur ajoutée après coup affiche « Non compté », ce qui est la vérité.
6. **Vendre** un article coloré : taille → couleur → nuance, puis vérifier dans le **Journal** que le ticket affiche `160×190 · Beige Sable` (le libellé exact de l'article).
7. Côté vendeur : forcer la synchro (rouvrir l'application avec du réseau, ou attendre 5 min), ouvrir la feuille de vente et vérifier qu'une couleur s'affiche, **sans aucune quantité**.
8. **Le smoke test doit vérifier l'existant** : un modèle sans couleur garde exactement l'écran d'avant (grille Stock 3 colonnes, rail de vente simple), et aucune couleur n'apparaît en production avant que le propriétaire n'en crée une.

## 9. Si un push n'apparaît pas dans Vercel

Si le webhook Git manque (aucun nouveau déploiement dans `vercel ls` alors que la CI est verte), déployer à la main depuis le dépôt :

```
vercel deploy --prod --yes --project drahmi
vercel deploy --prod --yes --project drahmi-vendeur
```

Vérifier ensuite les deux alias (`assets/index-*.js` doit changer), `/api/health`, puis le smoke. C'est le chemin de secours de toutes les mises à jour, dont « lits en commande » : la CI a déployé le build, pas le webhook.

## Dépannage

| Symptôme                                                                    | Cause probable                                                | Correction                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `server_not_configured`                                                     | variables serveur manquantes                                  | ajouter les 6 variables Vercel, redéployer                                                 |
| `rate_limited`                                                              | 6 mauvais codes en 1 minute                                   | attendre 60 s                                                                              |
| `invalid_code`                                                              | mauvais code                                                  | vérifier le code, ou régénérer `ACCESS_CODE_HASH`                                          |
| Application vide côté cloud                                                 | RLS / mauvais utilisateur                                     | vérifier que les données ont été créées par le même user Supabase                          |
| « Local prêt » au lieu de « Cloud connecté »                                | `VITE_SUPABASE_*` absentes du build                           | ajouter les variables **avant** le build puis redéployer                                   |
| Ancienne version affichée                                                   | service worker                                                | fermer/réouvrir l'application ; un toast « Nouvelle version » suffit                       |
| Vente supprimée qui reste en attente                                        | migration `002` non exécutée                                  | exécuter `002_sale_cancel_kind.sql` puis Synchroniser                                      |
| Catégories personnalisées ou produits bloqués en « En attente de synchro »  | migration `005` non exécutée                                  | exécuter `005_categories_and_family.sql`, puis Synchroniser                                |
| Erreur de synchro sur des lignes de vente                                   | colonne `sale_lines.category_id` absente (`005` non exécutée) | même correction ; les ventes déjà enregistrées restent lisibles                            |
| Catégorie impossible à supprimer                                            | catégorie de base ou utilisée par un modèle                   | c'est voulu : renommer la catégorie, ou changer la catégorie des modèles avant suppression |
| Mouvements de stock bloqués en « En attente »                               | migration `007` non exécutée                                  | exécuter `007_stock.sql`, puis Synchroniser                                                |
| Stock d'une réserve non à jour après une vente de la Boutique 2             | miroir hors ligne                                             | ouvrir l'onglet Stock avec du réseau ; le miroir se rafraîchit (2 min de cache)            |
| Couleurs bloquées en « En attente », `400`/`PGRST204` sur un article coloré | migration `008` non exécutée                                  | exécuter `008_variant_options.sql`, attendre ~5 s (`notify pgrst`), puis Synchroniser      |
| Couleur créée par le propriétaire invisible côté vendeur                    | miroir de 5 min, ou `linked_catalogue()` non recréée          | exécuter `008_variant_options.sql`, forcer la synchro ; vérifier `has_family = true`       |
| Nuance impossible à retirer dans la fiche produit                           | elle a un historique de stock                                 | c'est voulu : compter la cellule ou renommer la nuance ; le stock ne se supprime pas       |
| Ligne d'un ancien ticket sans couleur                                       | ticket antérieur à V4                                         | normal : il affiche la taille seule, sans libellé inventé                                  |

## Ce qui reste local par choix

Les ventes, paiements et sorties de caisse sont d'abord écrits dans IndexedDB puis poussés par une **outbox idempotente** (`UUIDv4` + `updated_at`). Une coupure réseau, un avion ou une cave sans signal ne bloquent jamais une vente. Le déverrouillage est lui aussi local-first : après un premier déverrouillage en ligne, l'appareil conserve un vérificateur dérivé du code et s'ouvre immédiatement, même sans réseau ; la session cloud est rafraîchie en arrière-plan. `remoteImportedAt` est un marqueur **local, jamais poussé**, qui empêche de retélécharger tout le snapshot cloud à chaque ouverture. Changer le code d'accès en ligne invalide l'ancien vérificateur.
