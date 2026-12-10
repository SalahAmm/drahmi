# Deuxième boutique : vendeur en lecture seule, base et dépôt partagés

Un deuxième magasin tenu par un employé rejoint Drahmi **sans second projet Supabase** : le projet existant héberge un second compte `auth.users`, une table `shop_links(owner_id, linked_id)` relie les deux boutiques, des policies `select` **additives** laissent le propriétaire lire les ventes de la boutique liée, et un RPC `linked_catalogue()` sert à l'employé le catalogue du propriétaire **sans jamais nommer `cost_price_da`**. L'employé travaille sur un **déploiement Vercel séparé** (`VITE_ROLE=vendeur`) : deux tuiles — le catalogue et la feuille de vente, puis **« Mes ventes »**, sa liste de tickets avec **exactement les mêmes actions qu'au Journal du propriétaire** pour ce qu'il fait au comptoir : encaisser un reste, échanger une taille, marquer une commande livrée, **supprimer une vente saisie par erreur** (traçable et rétablissable), mais **aucun total, aucune Fayda, aucun Prix d'achat, aucune Caisse, aucun Bilan, aucun remboursement** (l'argent qui sort reste chez le propriétaire). Le propriétaire gagne un onglet **« Boutique 2 »** qui lit les tickets à distance, par fenêtre de dates (aujourd'hui, 7 jours, mois, **année**), avec cache local pour l'affichage hors ligne : **la fiche d'un ticket** (lignes, prix de vente, paiements, reste, état), **les bilans de cette boutique** (total vendu, encaissé, reste, panier moyen, ventes par jour ou **par mois** avec le détail des douze mois, meilleures ventes) et **les produits vendus ligne par ligne**. **Sans Fayda ni Prix d'achat**, puisque cette boutique n'en stocke aucun. Rien n'entre dans son IndexedDB et il n'écrit jamais dans la boutique liée, donc sa Caisse, sa Clôture et ses Bilans ne bougent pas d'un dinar.

La boutique liée **ne contient aucun coût** : pas de lignes `variants`, `sale_lines.cost_da` toujours nul. Un nombre qui n'existe pas ne peut pas fuir — c'est plus sûr que de masquer une colonne, et cela évite les privilèges par colonne, impossibles à distinguer entre deux comptes du même rôle `authenticated`.

## Options considérées

- **Second projet Supabase** : rejeté. Le catalogue et la lecture des deux boutiques ne seraient plus partagés, alors que le brief veut le même dépôt de données.
- **Fusion complète dans une seule boutique** (ventes de l'employé dans la Caisse et les Bilans du propriétaire) : rejeté. Deux tiroirs-caisses distincts, deux Fayda distinctes ; mélanger les deux rend chaque dinar ambigu.
- **Masquage côté écran** : rejeté. La clé `anon` voyage dans le bundle et l'IndexedDB de l'employé contiendrait les coûts.
- **Copie du catalogue avec réattribution d'identifiants** : rejeté. `products.id` est une clé primaire globale ; une copie exige une table de correspondance et dérive à chaque changement de prix.
- **Privilèges de colonne** : rejeté. Les deux boutiques partagent le rôle `authenticated` ; PostgreSQL ne distingue pas les utilisateurs au niveau des colonnes.

## Conséquences

- **Aucune modification des tables, colonnes ou policies existantes** : la migration 006 est strictement additive et rejouable ; un déploiement de l'application sans la migration (ou l'inverse) reste sûr — l'absence de `shop_links` se lit comme « aucune boutique liée ».
- L'application du propriétaire ne change pas tant qu'aucune ligne `shop_links` n'existe : trois onglets, mêmes chiffres, mêmes tests, mêmes captures QA.
- L'employé ne peut ni voir la boutique du propriétaire, ni écrire ailleurs que chez lui (RLS `shop_id = auth.uid()`), ni obtenir un nombre de coût : le RPC ne sélectionne pas la colonne, et sa boutique n'en contient aucune.
- Le propriétaire **ne peut pas écrire** dans la boutique liée, ni par l'API REST ni par un RPC : aucune policy d'écriture n'existe pour lui. C'est l'employé qui encaisse les restes et corrige ses ventes, dans sa propre boutique ; le propriétaire lit.
- Nouvelle variable de build `VITE_ROLE` (`owner` par défaut) : son absence conserve le comportement actuel. Deux projets Vercel, un seul dépôt.
- Limites connues : pas de clôture de caisse ni de remboursement pour l'employé ; il ne voit **aucun total** (ni jour, ni mois) — c'est la règle du propriétaire, qui garde les chiffres ; son catalogue est un miroir en lecture seule, rafraîchi à l'ouverture et au retour du réseau ; un catalogue vide côté propriétaire ne doit jamais écraser le miroir local.
- `docs/runbook.md` documente les deux surfaces, les variables d'environnement et la procédure de provisionnement ; `GLOSSARY.md` définit **Boutique liée** et **Vendeur**.

> **Mise à jour (ADR 0011).** L'application propriétaire a désormais **quatre onglets** (Vendre, Journal, Bilans, Stock) et un cinquième « Boutique 2 » lorsque la boutique est liée. Le reste de cet ADR — boutique liée en lecture seule, aucun coût stocké, deux caisses séparées — reste en vigueur.
