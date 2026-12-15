# Boutique 1 × Boutique 2 — matrice stock et durcissement production

Date : 2026-12-14 · Décision : ADR 0017 (réception après comptage)
Rappel de vocabulaire : **Boutique 1** = application propriétaire,
**Boutique 2** = application vendeur (employé), **المخزن 1 / 2** = les deux
réserves physiques du registre partagé. Quatre combinaisons par produit :
boutique × réserve, chacune avec deux compteurs (pièces / commandes).

Objectif production : aucun mouvement perdu, dupliqué, mis dans la mauvaise
réserve ou le mauvais compteur — et toute divergence visible + réparable,
jamais silencieuse. « Zéro bug » n'est pas prouvable ; chaque ligne ci-dessous
dit **comment la preuve est obtenue** et ce qui reste manuel.

## Matrice des interactions

| #   | Scénario                                                                                                                                | Attendu (registre + écrans)                                                                                                                                                      | Couverture                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Vendeur vend « Sur Commande » hors ligne → reconnexion                                                                                  | +1 commande dans la réserve choisie ; carte acheteur chez le propriétaire (acheteur, note, réserve, boutique) ; aucun montant visible côté vendeur                               | E2E staging `scripts/qa-shop2-stock.mjs` §1 **exécuté le 2026-12-15 — PASS** (vente hors ligne vendeur, carte acheteur + note chez le propriétaire, aucun `Fayda`/`Prix d'achat`/`Caisse` côté vendeur) + tests repo/projection locaux                                         |
| S2  | Vendeur livre la commande                                                                                                               | Impact désactivé `delivered` ; la carte disparaît ; total = cartes restantes (INV-S1)                                                                                            | E2E §1 **exécuté le 2026-12-15 — PASS** (livraison marquée côté vendeur, carte retirée chez le propriétaire : avant=1, après=0) + `StockScreen.test` (local)                                                                                                                                             |
| S3  | Propriétaire compte l'étagère (scope shelf) puis synchronisation d'une vente vendeur **datée d'avant** le comptage mais **reçue après** | La quantité comptée ne bouge pas (baseline) **et** la ligne est signalée « Reçu après le comptage : N mouvement(s) à vérifier » (ligne produit + fiche) ; réparation = recompter | **ADR 0017** — `stock-view.test.ts`, `stock-link.test.ts`, `stock-easy.test.tsx` (badge ligne + encadré fiche)                                                                  |
| S4  | Même chose côté commandes (comptage orders forcé-synchro, puis commande tardive)                                                        | File = cartes + anonyme (INV-S1 vérifié par réserve) ; commande tardive signalée, livraison tardive silencieuse (inactive)                                                       | ADR 0017 — tests domaine                                                                                                                                                        |
| S5  | Ventes hors ligne simultanées des deux boutiques sur la même cellule                                                                    | Les deltas signés s'additionnent (jamais d'écrasement) ; page miroir réingérée = aucun double comptage (déduplication par id)                                                    | **Local** : `stock-view.test.ts` (10 − 1 − 2 = 7 ; ingestion doublée idempotente) ; **exécuté le 2026-12-15 — PASS** (comptage de base 5, vente propriétaire hors ligne appliquée une seule fois 5→4, carte vendeur visible en Stock 2) |
| S6  | Vente vendeur hors ligne → rechargement de l'app (PWA) → reconnexion                                                                    | La vente part une seule fois (id = id de ligne, `on_conflict=id`) ; carte visible une seule fois chez le propriétaire                                                            | E2E §2 du script **exécuté le 2026-12-15 — PASS** (carte visible une seule fois, n=1 ; limite harnais SW derrière SSO Vercel, voir ci-dessous)                                                                                                    |
| S7  | Annulation / remboursement / suppression d'erreur / rétablissement, des deux côtés                                                      | L'impact bascule `active`/`deactivatedBy` de façon symétrique ; un rétablissement ne ressuscite jamais une livraison                                                             | Tests repo (`stock-repo.test`) + séquences `stock-view.test`                                                                                                                    |
| S8  | Échange de taille (dont vers une commande)                                                                                              | Ancien impact désactivé `exchange`, nouvel impact créé dans la bonne réserve/portée ; pas de double comptage                                                                     | Tests repo + journal (suite complète)                                                                                                                                           |
| S9  | Transfert المخزن 1 ↔ المخزن 2 pendant que l'autre boutique vend hors ligne                                                              | Le transfert exige les deux cellules comptées ; la vente hors ligne s'additionne ensuite dans sa réserve, sans annuler le transfert                                              | Tests repo (transfert) ; course simultanée : **pilote manuel**                                                                                                                  |
| S10 | Comptage commandes sous le nombre de cartes nommées                                                                                     | Refus + bloc de réconciliation (livrer ou confirmer), aucune écriture bancale                                                                                                    | `StockSheets` + `StockScreen.test` (local)                                                                                                                                      |
| S11 | Mouvement orphelin (vente lit sans impact, ancien build)                                                                                | Détecté (90 jours), réparable en un tap depuis « Détails » ; jamais de quantité inventée                                                                                         | `orphanOrderLinesOf` + tests                                                                                                                                                    |
| S12 | Miroir Boutique 2 en retard (TTL 2 min, hors ligne)                                                                                     | Dernier état connu affiché + âge de synchro ; jamais de blanc ni de zéro inventé                                                                                                 | `stock-link.test` + QA visuelle                                                                                                                                                 |
| S13 | Session expirée / PIN au milieu d'une file outbox                                                                                       | Le code local répond hors ligne ; l'outbox repart à la reconnexion, sans doublon                                                                                                 | Tests outbox/repo ; E2E staging pour la session réelle                                                                                                                          |
| S14 | Catalogue/nuances créés côté propriétaire                                                                                               | Le vendeur les reçoit sans prix d'achat ni quantité (miroir 5 min) ; une ancienne version vendeur dégrade en sans-couleur, sans crash                                            | `linked_catalogue()` + tests vendeur                                                                                                                                            |
| S15 | Restauration (nouveau téléphone, backup JSON, snapshot cloud)                                                                           | Compteurs identiques aux sommes SQL ; le miroir lié se resynchronise ; aucun mouvement rejoué en double                                                                          | Drill local vert (`npm run qa:restore`) ; restauration cloud = drill manuel sur les vrais iPhone                                                                                |

## Ce qui a été durci avec l'ADR 0017

- `receivedAt` local uniquement sur les lignes du miroir Boutique 2
  (premier reçu préservé à chaque resync) — jamais poussé au serveur.
- Détection « reçu après comptage » dans la projection, par réserve et par
  portée, exposée sur la ligne produit et dans la fiche (« à vérifier »).
- Le script dual-shop E2E vise la nouvelle navigation (pastilles) et gagne
  les scénarios S6 (hors ligne + rechargement + resync exactement une fois)
  et S5 (ventes simultanées des deux boutiques, comptage de base déterministe
  du propriétaire avant les ventes) — **exécuté le 2026-12-15 contre le
  tenant staging : PASS complet, 0 échec, exit 0** (détail ci-dessous).
  Correctifs app déployés dans la preview propriétaire pour ce run :
  rafraîchissement du miroir toutes les 60 s sur l'écran Stock ouvert
  (TTL interne 2 min) et second refresh du snapshot 15 s après la
  croissance du miroir (l'outbox pousse les mouvements avant les ventes).

## Vérifications exécutées le 2026-12-15 (lecture seule)

- **Production lue en lecture seule** (REST, clé service — aucune écriture) :
  colonnes `count_scope` (stock_movements) et `sale_nature` (sale_lines)
  présentes → **migration 009 appliquée** ; table `shop_links` présente avec
  **1 boutique liée** ; volumes actuels : 8 mouvements de stock, 12 ventes
  (données de pilote).
- **Sauvegarde nocturne** : runs GitHub Actions `backup.yml` verts les
  12, 13 et 14 décembre 2026 (14 s).
- **Staging bloqué côté infra** : le projet répond sur `/auth/v1/health`
  (200) et accepte le password-grant du propriétaire de test (200), mais
  PostgREST répond **401** avec la clé anon comme avec le JWT utilisateur.
  Diagnostic du 2026-12-15 : la paire URL/clé du fichier staging est
  **cohérente** (référence de projet identique dans l'URL et dans le JWT
  anon, rôle `anon`) — ce n'est donc pas un mauvais credential collé au
  mauvais projet, mais bien le service API du projet staging qui rejette
  tout (à restaurer/redémarrer depuis le tableau de bord Supabase).
  Aucun token de gestion Supabase ni clé service staging dans ce poste pour
  le réparer ou provisionner la boutique liée de test
  (`supabase projects list` exige un access token absent) ; Docker absent
  de ce poste, donc pas de stack locale non plus. Les previews Vercel
  existantes pointent sur la production (variables Preview = production),
  elles ne peuvent pas servir d'environnement d'E2E sans écritures en prod.
- **Drill de restauration local vert** (`npm run qa:restore`,
  `scripts/qa-restore-drill.mjs`) : comptage guidé (7) → export réel →
  destruction complète d'IndexedDB + storage → déverrouillage et onboarding
  sur appareil vierge → import confirmé → quantité restaurée lue **7** sur
  la fiche. La restauration depuis le snapshot cloud reste un drill manuel
  sur appareil réel (S15).
- **E2E dual-shop exécuté le 2026-12-15 — PASS complet (exit 0, 0 échec)** :
  previews Vercel du tenant staging (propriétaire `drahmi-b9bc7265g`,
  vendeur `drahmi-vendeur-5c1h570qr`, bypass SSO d'automatisation, santé
  200 des deux côtés) via `scripts/qa-shop2-stock.mjs`. Verts : écrans
  vendeur sans `Fayda` / `Prix d'achat` / `Caisse` ; vente vendeur hors
  ligne → carte acheteur + note de ligne chez le propriétaire ; livraison
  vendeur → carte retirée (avant=1, après=0) ; S6 rechargement → carte
  vue une seule fois (n=1) ; S5 comptage de base 5 → vente propriétaire
  hors ligne appliquée une fois (5→4) et carte vendeur en Stock 2.
  Données de test supprimées ensuite (SQL scopé staging uniquement) :
  ventes de test 0, mouvements staging du jour 0, ventes staging du jour
  0 ; propriétaire staging revenu à ses 2 ventes préexistantes,
  vendeur staging à 0. **Aucune écriture sur le tenant production.**
- **Limite harnais S6 (prouvée par sonde le 2026-12-15)** : derrière la
  protection SSO des previews Vercel, le service worker ne peut pas
  s'enregistrer (« script resource is behind a redirect »), le précache
  est vide et un rechargement hors ligne tombe sur la page d'erreur du
  navigateur. Le script E2E survit donc au rechargement hors ligne puis
  rouvre l'app en ligne **dans le même contexte** (même IndexedDB) : la
  vente en file part alors exactement une fois. Sur les domaines de
  production (sans SSO), l'enregistrement SW et le précache fonctionnent
  normalement ; la survie IndexedDB + resync est, elle, prouvée ici.

## Limites connues (assumées, documentées)

- **Horloge du téléphone propriétaire fausse** : ses propres mouvements sont
  reçus à l'instant où ils sont écrits ; une horloge propriétaire décalée
  reste indétectable. Parade : heure automatique sur les deux iPhone
  (étape d'installation du runbook).
- **Lignes antérieures à l'ADR 0017** : pas d'horodatage de réception, donc
  pas de signalement — jamais de faux positif, mais un retard déjà consommé
  avant la mise à jour ne sera pas signalé rétroactivement.
- **Fenêtre de déploiement** : déployer les deux projets Vercel dans la même
  fenêtre (runbook) ; un ancien build vendeur n'écrira pas les commandes
  `commande`/`sale_nature` — l'outbox rejoue après mise à jour, sans perte,
  mais le propriétaire ne voit ces commandes qu'après resync du vendeur.
- **Date métier** : elle vient de l'horloge de l'appareil vendeur ; une
  vente à minuit moins deux minutes peut porter la date du lendemain. Sans
  effet sur les quantités, visible dans le Journal.

## Checklist pilote (avant de déclarer « production »)

1. ~~Staging : débloquer son API, appliquer 001–009, provisionner la
   boutique liée de test, déployer les deux builds preview, lancer
   `scripts/qa-shop2-stock.mjs` (S1, S2, S5, S6 verts)~~ — **fait le
   2026-12-15 : PASS complet, exit 0** (voir ci-dessus).
2. ~~Vérifier en production que la migration 009 est appliquée et que la
   sauvegarde nocturne est verte~~ — **fait le 2026-12-15** (voir
   ci-dessus). Reste le drill de restauration cloud sur appareil réel (S15) ;
   le drill local par fichier est vert (`npm run qa:restore`).
3. Semaine pilote sur les deux iPhones réels : chaque jour, comparer
   3 compteurs tirés au sort (app vs étagère physique) et le total SQL
   des commandes par réserve ; consigner tout écart (date, réserve, portée).
4. Critère de sortie : aucun écart non expliqué sur la semaine ; tout
   signal « reçu après comptage » résolu par un recomptage consigné ;
   outbox vide des deux côtés en fin de journée.
5. Passage en production : déployer les deux projets dans la même fenêtre,
   vente test vendeur visible chez le propriétaire, puis annonce à l'équipe.
