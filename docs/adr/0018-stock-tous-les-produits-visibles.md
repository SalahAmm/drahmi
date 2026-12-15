# Stock : tous les produits du catalogue sont visibles sans recherche

Retour terrain (2026-12-15) : les produits créés au catalogue apparaissent sur
l'écran Vendre mais pas sur l'accueil Stock tant qu'ils n'ont ni comptage ni
commande dans la réserve regardée (règle ADR 0016, l. 16-17) — pour les compter,
l'opérateur devait d'abord taper leur nom dans la recherche, exactement la
friction que la navigation produit d'abord voulait supprimer.

Décision : en modes **Tout** et **par type**, l'accueil liste **tout le catalogue**
(produits avec variantes), comptés ou non — une taille jamais comptée porte la
pastille « À compter » et se compte au tap, sans recherche préalable. Le mode
**Sur commande** est inchangé : commandes en attente uniquement (`orderQty > 0`),
car c'est une file d'action (« qu'est-ce qu'il reste à faire/livrer ? »), pas un
filtre de catalogue ; son libellé arabe passe à « طلبات معلقة »
(`stock.pendingOrders`, FR inchangé « Sur commande ») pour le dire. La recherche
reste un raccourci optionnel, plus une obligation. Aucun changement de registre,
de projection, de sync ou de schéma : seule la règle de visibilité de
`visibleRows` change.
