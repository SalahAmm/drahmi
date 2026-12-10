# Drahmi — Runbook production

> Document opérateur. Ne contient aucun secret. Les valeurs sensibles vivent dans
> Vercel Environment Variables, `.env.shop.local`, `.env.staging.local` et le
> gestionnaire de mots de passe. Le dépôt GitHub est privé.

## Surfaces

| Surface                 | URL                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| Application             | https://drahmi-kappa.vercel.app                                                            |
| Vendeur (boutique liée) | https://drahmi-vendeur.vercel.app (projet Vercel `drahmi-vendeur`, connecté au même dépôt) |
| Alias Git main          | https://drahmi-git-main-salahs-projects-3d6de3d3.vercel.app                                |
| Projet Vercel           | https://vercel.com/salahs-projects-3d6de3d3/drahmi                                         |
| Base Supabase           | https://supabase.com/dashboard/project/azhxiusqgtnzksrzommo                                |
| Dépôt GitHub            | https://github.com/SalahAmm/drahmi                                                         |
| Santé                   | https://drahmi-kappa.vercel.app/api/health                                                 |

## Environnements

| Environnement         | Données                                               | Usage                                       |
| --------------------- | ----------------------------------------------------- | ------------------------------------------- |
| Production            | `shop_id` du vrai compte boutique                     | L'iPhone du frère uniquement                |
| Preview               | `shop_id` du compte de test `staging@drahmi.dz`       | Tests E2E et vérifications avant production |
| Development (Vercel)  | local-first, sans cloud                               | `vercel dev`                                |
| Local (`npm run dev`) | `.env.local` (production) ou local si variables vides | Développement ; `npm run qa` force le local |
| Vendeur (Vercel)      | `shop_id` du compte lié, même base                    | Uniquement l'iPhone de l'employé            |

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
  tables publiques via PostgREST (toutes les boutiques, `shop_links` inclus). Artifact privé conservé
  30 jours. Secrets `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` dans GitHub → Settings → Secrets.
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

## Deuxième boutique (boutique liée)

Un employé vend dans un second magasin sur une **application séparée**, sans voir la Fayda, le prix d'achat, la Caisse ni les Bilans. Le propriétaire lit ses tickets dans l'onglet « Boutique 2 ». Décision et raisons : [ADR 0010](./adr/0010-boutique-liee-vendeur.md).

**Invariants à ne jamais casser :**

1. La boutique liée **ne contient aucun prix d'achat** : pas de lignes `variants`, `sale_lines.cost_da` nul. C'est ce qui garantit qu'aucun coût ne peut fuir, même avec la clé `anon`.
2. Le propriétaire **n'écrit jamais** dans la boutique liée : son onglet est en lecture seule, aucune policy d'écriture n'existe pour lui. C'est l'employé qui encaisse et corrige, dans sa propre application.
3. Le projet Vercel « drahmi » (propriétaire) ne porte **jamais** `VITE_ROLE` ; le projet « drahmi-vendeur » ne porte **jamais** les identifiants du propriétaire.
4. Sans `shop_links`, l'application du propriétaire est identique à avant : quatre onglets (Vendre, Journal, Bilans, Stock).

**Mise en place (une fois) :**

1. Appliquer `supabase/migrations/006_linked_shop.sql` (additive, rejouable). Sauvegarde nocturne verte au préalable.
2. Générer le hash du code d'accès de l'employé : `node scripts/hash-pin.mjs <6 chiffres>`.
3. Provisionner, avec la clé service role en variable d'environnement :

   ```bash
   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
   OWNER_EMAIL=boutique@drahmi.dz \
   LINKED_EMAIL=vendeur@drahmi.dz LINKED_PASSWORD='...' \
   LINKED_LABEL='Boutique 2' LINKED_PIN_HASH='pbkdf2$sha256$...' \
   npm run provision:linked
   ```

4. Créer le projet Vercel `drahmi-vendeur` depuis le même dépôt, et y mettre **uniquement** : `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ROLE=vendeur`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SHOP_EMAIL`/`SHOP_PASSWORD`/`ACCESS_CODE_HASH` du compte lié, et éventuellement `VITE_DEFAULT_LANGUAGE=ar`.
5. Vérifier avant d'installer :

   ```bash
   SUPABASE_URL=... SUPABASE_ANON_KEY=... \
   OWNER_EMAIL=... OWNER_PASSWORD=... LINKED_EMAIL=... LINKED_PASSWORD=... \
   WRITE_PROBE=1 npm run verify:linked
   ```

6. Installer le vendeur sur l'iPhone de l'employé, **premier déverrouillage en ligne** (le catalogue n'arrive qu'avec une session), puis une vente d'essai visible dans l'onglet « Boutique 2 ».

**Retour arrière :** supprimer la ligne `shop_links` (`delete from public.shop_links where linked_id = '<uid vendeur>'`) fait disparaître l'onglet au prochain lancement ; supprimer le projet Vercel `drahmi-vendeur` arrête l'application de l'employé ; `drop function public.linked_catalogue(); drop function public.linked_shop_id(); drop table public.shop_links;` et les policies `*_select_linked` achèvent le nettoyage. Aucune donnée de la boutique principale n'est touchée.

**Changer le code d'accès de l'employé :** depuis son application, **Réglages → Code d'accès — Boutique 2** (carte visible seulement quand un lien existe) : il saisit son propre code (preuve d'autorité) puis le nouveau code de l'employé deux fois. Le serveur vérifie le code du propriétaire, écrit le hash PBKDF2 du compte lié et partage le rate-limit des autres endpoints. **Aucune migration, aucun redéploiement.**

- L'employé doit ensuite se connecter **une fois en ligne** avec le nouveau code : son téléphone l'adopte alors et **l'ancien code cesse de fonctionner** (réconciliation serveur livrée). Sans réseau, l'ancien code reste accepté localement jusqu'à cette première ouverture en ligne.
- Repli hors application (support) : `node scripts/hash-pin.mjs <6 chiffres>`, puis mettre à jour `shop_credentials` de l'email de l'employé ; inutile de toucher `ACCESS_CODE_HASH` du projet vendeur quand la ligne existe.
- Les **sessions déjà ouvertes** de l'employé restent valides jusqu'à expiration de leur jeton ; en cas de compromission, révoquer aussi la session dans Supabase (Auth → Users → sign out).

**Bilan PDF de la boutique 2 :** Boutique 2 → Bilans → **Bilan PDF**. Généré sur le téléphone (canvas → PDF), hors ligne depuis le cache, FR/AR ; il contient les KPI, le détail mensuel (année) ou journalier, les classements, le nombre de ventes annulées exclues et l'heure de lecture des données. **Aucun prix d'achat, aucune Fayda** — cette boutique n'en stocke pas. Disponible uniquement si la fenêtre contient au moins une vente.

**Repartir de zéro sur la boutique liée** (utile après des ventes de test) : sauvegarder d'abord (`select * from public.sales where shop_id = '<uid>'` et tables liées), puis supprimer uniquement ses ventes — les lignes et paiements suivent par cascade — **et son registre de stock**, qui n'a volontairement aucune clé étrangère vers les ventes :

```sql
delete from public.sales where shop_id = '<uid vendeur>';
delete from public.stock_movements where shop_id = '<uid vendeur>';
```

Contrôler ensuite : `sales`, `sale_lines`, `sale_payments` et `stock_movements` de cette boutique à 0, les ventes et le stock du propriétaire inchangés, la ligne `shop_links` toujours présente (l'onglet reste). Le téléphone de l'employé n'a jamais reçu ces tickets s'ils ont été créés côté cloud ; sinon, il faut aussi les retirer localement en réinitialisant son application — sans quoi il rejouera ses propres lignes de stock à la prochaine synchronisation. Le propriétaire peut **Synchroniser** depuis Réglages, ou rouvrir l'onglet Stock, pour que son miroir oublie les lignes supprimées.

## Stock partagé (pièces et commandes en attente)

Un seul stock, tenu dans l'application propriétaire, avec **deux stocks** (`stock1` / `stock2`) que les deux boutiques partagent. Un matelas **En stock** y est une pièce physique ; un lit **Sur Commande** y est une **commande déjà vendue, pas encore livrée**. Décision et raisons : [ADR 0011](./adr/0011-stock-deux-reserves.md).

**Invariants à ne jamais casser :**

1. `public.stock_movements` ne contient **aucune colonne monétaire** : ni prix, ni coût. C'est ce qui permet au propriétaire de lire les mouvements de la boutique liée sans faire fuiter un coût (même rôle `authenticated` pour les deux comptes).
2. Le stock est un **registre de deltas signés**, jamais un compteur absolu : deux appareils hors ligne doivent additionner leurs ventes. Une ligne de vente impacte le stock avec `id = saleLineId` ; `active` passe à faux quand la vente cesse de compter, `deactivated_by` dit pourquoi (`cancel` = rétablissable, `delivered` = jamais ressuscité ; `exchange` n'est plus écrit et reste toléré pour l'ancienne version).
3. Une quantité à zéro ou « Non compté » **ne bloque jamais une vente**. Le stock n'entre ni dans la Caisse, ni dans la Fayda, ni dans les Bilans.
4. Le vendeur n'affiche **aucune quantité** et n'écrit jamais chez le propriétaire : il enregistre seulement l'impact de ses propres ventes sous sa boutique, que le propriétaire lit par la policy additive.
5. Le miroir `linkedStock` de l'IndexedDB propriétaire est un **cache en lecture seule**, jamais poussé dans l'outbox.
6. Le libellé du catalogue dit la **nature** de l'article, pas une permission : `En stock` (matelas) = pièces physiques, vente négative ; `Sur Commande` (lit) = commande en attente, vente positive, sortie à la **livraison**. Le vendeur choisit **toujours** le stock à la vente ; le dernier choix de l'appareil n'est qu'une pré-sélection.
7. La commande en attente **porte son acheteur** : nom, téléphone, date, état, livraison, note viennent de la vente, jamais du registre de stock. Aucun montant n'est affiché dans le stock.
8. Les commandes vendues **avant l'application** sont un comptage initial **sans nom** ; la fiche affiche « N sans nom (comptage initial) » pour que le compte et la liste se réconcilient.

### Compter et livrer un lit « Sur Commande »

1. L'onglet Stock liste toutes les tailles. Une taille Sur Commande jamais comptée affiche **« En commande »** ; touchez-la pour **Compter** le nombre de commandes déjà vendues, non livrées, puis saisissez un nombre dans chaque stock. Les actions Ajouter/Déplacer sont masquées pour un lit : ce n'est pas une pièce en réserve.
2. Une vente de lit ajoute la commande au stock choisi (« Quel stock ? ») et chaque commande affiche son acheteur. Un panier mixte matelas + lit : le matelas sort du stock choisi, le lit y entre en commande.
3. Dans le Journal, **« Marquer livrée »** retire le lit du stock (impact désactivé `delivered`) et sa ligne de la liste des acheteurs. C'est la seule action de sortie ; une livraison déjà faite ne se rejoue pas.
4. **Les ventes de lits antérieures à cette version ne sont pas recalculées** : elles n'ont aucun mouvement. Le comptage initial (nombre de commandes en attente, sans nom) remet la réalité d'aplomb ; chaque nouvelle vente ajoute une commande nommée.
5. Une vente de lit supprimée par erreur retire la commande et son acheteur ; le rétablissement la remet. Une vente livrée puis rétablie ne revient **pas** dans le stock.

**Mise en place :**

1. Sauvegarde nocturne verte, puis appliquer `supabase/migrations/007_stock.sql` (additive, rejouable). **La migration a été complétée deux fois** : colonne `deactivated_by`, puis types `commande` et raison `delivered`. La ré-exécuter élargit les contraintes sans toucher aux lignes.
2. Déployer l'application : au premier lancement, la base locale passe en **version 2** (nouvelles tables de stock) sans toucher aux lignes existantes. Faire un export JSON avant/après par précaution.
3. **Déployer `drahmi-vendeur` dans la même fenêtre.** Une ancienne version du vendeur n'écrit pas la commande (+1) : le propriétaire ne verra pas les lits vendus par la Boutique 2 tant qu'elle n'est pas à jour. Vérifier ensuite qu'une vente de lit côté vendeur apparaît bien comme commande en attente.
4. Compter deux ou trois matelas et un lit dans chaque stock, vérifier une vente matelas (« Quel stock ? Stock 2 »), une vente lit avec nom du client, puis « Marquer livrée » et la disparition du lit.

> Sans `007`, l'application locale continue de fonctionner et le registre reste en file d'attente. En revanche `fetchAll` renvoie `null` (une table manquante fait échouer la lecture complète) : un appareil **neuf** ne peut donc pas importer son snapshot cloud, et « Restaurer depuis le cloud » est indisponible. Appliquer la migration avant tout changement d'appareil.

**Retour arrière :** l'onglet Stock disparaît avec le déploiement précédent ; les lignes `stock_movements` peuvent rester en base (inertes) ou être supprimées : `drop table public.stock_movements;`. Aucune vente, aucun paiement et aucun réglage n'est touché.

**Repartir de zéro sur le stock :** supprimer les mouvements de la boutique propriétaire (les agents de vente n'écrivent pas dedans) :

```sql
delete from public.stock_movements where shop_id = '<uid propriétaire>';
delete from public.stock_movements where shop_id = '<uid vendeur>';
```

L'application réaffiche alors tout en « Non compté » puis se resynchronise au prochain lancement ; le téléphone du propriétaire doit être synchronisé avant pour ne pas rejouer ses lignes locales.

**Limites connues :**

- Le miroir du stock de la boutique liée se rafraîchit à l'ouverture de l'onglet Stock, au retour du réseau et au retour au premier plan, avec un TTL de 2 minutes. Hors ligne, le propriétaire voit le dernier état connu (« Hors ligne — dernière mise à jour … »).
- **Règle de comptage :** un inventaire enregistre la **quantité réellement comptée**, et l'application ignore tout mouvement antérieur à ce comptage. Une vente de la Boutique 2 faite avant le comptage mais synchronisée après ne décale donc plus le chiffre. La seule limite restante est l'ordre des horloges des deux téléphones : compter de préférence quand les deux appareils sont à jour (ou recompter après la synchro), et garder les deux iPhone à l'heure automatique.
- Aucun décrément rétroactif : les ventes antérieures à la version Stock n'ont pas de mouvement. Un rétablissement de vente n'écrit rien s'il n'y a pas de mouvement d'origine.
- Passer une taille de « En stock » à « Sur Commande » (ou l'inverse) **change la nature de la cellule** : les mouvements passés restent, mais sont relus sous la nouvelle nature (pièces → commandes ou commandes → pièces) et la quantité affichée peut devenir incohérente. Compter la cellule dans chaque stock après le changement, en connaissance de cause.
- Les mouvements sont immuables côté application : une erreur se corrige par un nouvel inventaire, jamais par une suppression.
- Le miroir lit au plus 50 000 lignes du registre lié (des décennies de ventes). Au-delà, il faudra afficher une bannière « tronqué » plutôt que de couper en silence.
- **Performance connue :** après chaque écriture de stock, l'application relit le snapshot complet de la base locale ; au-delà de quelques milliers de mouvements (plusieurs années d'activité), cette relance peut approcher la seconde sur un iPhone ancien. L'écriture elle-même reste locale et quasi instantanée, aucune vente n'attend le réseau ; si cela devient sensible, optimiser la relance par table (`loadStockSnapshot` ciblé) — mesuré dans `.scratch/stock/PERF.md`.
- Le rendu de la fiche d'un lit dépend du snapshot « Boutique 2 » en lecture seule : chaque rafraîchissement du miroir peut re-rendre la fiche ouverte. Acceptable à l'échelle d'un carnet de commandes, à revoir si le miroir devient très volumineux.

## Synchronisation (les deux applications)

La file d'envoi (outbox) est vidée, **sans action de l'opérateur**, dans ces cas :

- après chaque écriture (vente, paiement, sortie, produit, mouvement de stock) — une file qui vient de grossir est poussée immédiatement, même dans la fenêtre de 15 s ;
- au retour au premier plan et au retour du réseau (`online`) ;
- après chaque déverrouillage ;
- **repise automatique toutes les 15 s** tant qu'il reste des lignes en attente (échec, réseau mort), tant que l'app est ouverte ;
- bouton « Synchroniser » des Réglages pour le propriétaire.

Côté vendeur, le miroir du catalogue est relu à l'ouverture, au déverrouillage, au retour au premier plan, au retour du réseau et **toutes les 5 minutes** tant que l'app reste ouverte (TTL de 5 min). Une pastille « En attente de synchro » qui reste allumée plus de 30 s alors que le réseau est bon signale un vrai refus serveur : ouvrir Réglages → Synchronisation (propriétaire) ou consulter les logs Vercel.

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
- **Perte du téléphone du vendeur** : révoquer sa session Supabase, changer son mot de passe et son
  code d'accès (`shop_credentials` pour son email), supprimer la ligne `shop_links` si la boutique doit
  être détachée, puis réinstaller l'application vendeur.

## Monitoring

- UptimeRobot (gratuit) : HTTP(s) sur `/api/health`, intervalle 5 min, alerte email.
- Vercel → Logs : erreurs Edge `/api/verify-pin`, `/api/health`.
- GitHub Actions : CI, backup nocturne ; vérifier l'onglet Actions chaque semaine.

## Limites connues

- Un opérateur par boutique ; la boutique liée est une seconde application, pas un second onglet du
  téléphone du propriétaire.
- Pas de PITR base (plan gratuit) : la sauvegarde JSON nocturne est la protection.
- L'échange de taille trace l'événement par une note de vente, pas par une table
  d'audit complète ; l'impact de stock, lui, suit la ligne et change de variante.
- **Stock :** le registre est hors argent ; une cellule comptée vaut « quantité comptée + mouvements plus récents que ce comptage » (aucun compteur stocké). Les lits **Sur Commande** y sont des commandes en attente : la vente les fait entrer, « Marquer livrée » les fait sortir. Le miroir du stock de la boutique liée a un TTL de 2 min et reste périmé hors ligne ; l'inventaire reste juste parce qu'il est absolu, seul l'écart affiché avant validation peut être périmé.
- Le branch protection GitHub est indisponible sur un dépôt privé gratuit ; la CI
  et la revue de code sont les garde-fous.
- **Boutique liée :** l'employé n'a **aucun total** (ni jour, ni mois), aucune Fayda, aucun Prix
  d'achat, aucune Caisse, aucun Bilan ; il n'a ni clôture ni remboursement (l'argent qui sort reste au
  propriétaire) ; le propriétaire lit ses tickets (fiche en lecture seule) et ses bilans — total vendu,
  encaissé, reste, panier moyen, ventes par jour, classements — **sans Fayda ni Prix d'achat**, car
  cette boutique n'en stocke aucun ; son miroir du catalogue se rafraîchit à l'ouverture, au retour du
  réseau et toutes les cinq minutes, donc un prix modifié peut vivre quelques minutes côté employé.
