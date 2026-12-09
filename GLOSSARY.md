# Drahmi — domaine Boutique Literie & Lits

Vocabulaire métier du commerce de literie algérien, tel que l'application et les agents doivent l'employer. Les définitions sont volontairement courtes : elles disent ce qu'un terme **est**, pas comment il est calculé.

## La marchandise

**Catalogue** :
L'ensemble des **Catégories**, **Modèles** et **Tailles** que la boutique propose à la vente ; chaque **Taille** porte son prix de vente et son **Prix d'achat**.

**Catégorie** :
Un groupe de **Modèles** partageant un usage ou un type de produit (« Matelas », « Lits & commandes », « Autres », ou une catégorie créée par la boutique). Les trois catégories de base ne se suppriment jamais mais se renomment ; une catégorie personnalisée ne se supprime que si aucun **Modèle** ne l'utilise. Une **Vente** garde la catégorie de sa ligne au moment où elle est enregistrée, même si le **Modèle** change de catégorie ensuite.

**Modèle** :
Un produit vendu sous un même nom commercial (« Matelas Ortho », « Lit Capitonné »), décliné en **Tailles**.

**Taille** :
Une variante vendable d'un **Modèle** (`90×190`, `160×190`…), avec son propre prix de vente et son propre prix d'achat.

**Vente Libre** :
Une vente d'un article absent du **Catalogue**, saisie à la main : dimension inhabituelle, lot, article divers. Son **Prix d'achat** peut être saisi au moment de la vente (montant proposé ou montant libre) ou défini plus tard.

**Sur Commande** :
Une vente d'un article fabriqué par l'atelier après la commande du client. Son **Prix d'achat** peut n'être connu qu'à la livraison de l'atelier.

## L'argent

**Vente** :
Une transaction finalisée où de la marchandise est cédée à un client à un prix négocié, avec un règlement. Une **Vente** peut laisser un **Reste**.

**Vente supprimée (erreur de saisie)** :
Une **Vente** enregistrée par erreur (mauvaise touche, doublon) et retirée des **Bilans** et de la **Caisse**. Elle ne crée aucun mouvement de caisse, reste visible dans le **Journal** comme trace et peut être rétablie. Elle ne peut être ni une **Vente** à perte ni un **Retour**.

**Fayda** :
Ce que la boutique gagne réellement sur une **Vente** : le prix de vente moins le **Prix d'achat**. Les charges de fonctionnement et les pertes de la journée sont retranchées au niveau de la **Fayda Nette** du jour, pas de la vente.

**Prix d'achat** (سعر الشراء) :
La part du prix de vente qui correspond au coût d'achat grossiste de l'article, mise de côté pour racheter du stock. Ce n'est pas du bénéfice et cela ne se dépense pas comme tel. Inconnu, il laisse la **Fayda** en attente jusqu'à sa saisie. C'est le terme affiché en français et en arabe ; l'ancien nom **Ras El Mal** est historique.

**Caisse** :
L'argent liquide physiquement présent dans le tiroir ou la poche, suivi par journée.

**Caisse Attendue** :
Le montant qui devrait se trouver dans la **Caisse** : les encaissements du jour moins les **Sorties Caisse** du jour.

**Avance** :
De l'argent liquide remis par un client avant que la marchandise ne soit livrée. Elle entre en **Caisse** le jour où elle est reçue.

**Reste (El Baki)** :
La somme qu'un client doit encore sur une **Vente** après ses **Avances**.

**Mlayen** :
Les centimes de dinar : 1 DA = 100 centimes. « 3,8 M » se lit 3 800 000 centimes, soit 38 000 DA.

**Sortie Caisse** :
De l'argent liquide retiré de la **Caisse** pour autre chose qu'un remboursement client.

**Masrouf** :
Une dépense de fonctionnement courante payée en liquide : essence, porteur, thé, petites fournitures.

**Fournisseur** :
Le grossiste ou l'atelier auprès duquel la boutique achète la marchandise.

**Clôture** :
Le comptage de fin de journée qui compare la **Caisse Attendue** à l'argent réellement présent.

**Perte** :
Une **Vente** conclue sous le **Prix d'achat** de l'article. La **Fayda** de cette vente est négative.

**Boutique liée** :
La boutique d'un second magasin rattachée à un propriétaire. Elle partage la base du propriétaire mais garde sa propre caisse : sa **Caisse**, sa **Clôture** et sa **Fayda** ne se mélangent jamais à celles de la boutique propriétaire. Elle ne contient aucun **Prix d'achat**.

**Vendeur** :
L'employé qui tient une **Boutique liée**. Il vend, reçoit des **Avances** et laisse des **Restes** ; il ne voit ni **Fayda**, ni **Prix d'achat**, ni **Caisse**, ni **Bilans**. Le propriétaire lit ses **Ventes** en lecture seule.

## Termes évités

- Ne pas dire « profit », « bénéfice » ni « marge » : le terme du domaine est **Fayda**.
- Ne pas dire « capital » seul : le terme du domaine est **Prix d'achat**.
- Ne pas dire « Ras El Mal » : terme historique de la v1, remplacé à l'écran et dans les documents par **Prix d'achat** / **سعر الشراء**. Les identifiants internes `rasElMal`, les tokens `--capital*` et les clés i18n `sell.capital`, `insights.capital` et `sheet.cost` restent tels quels pour la compatibilité des sauvegardes, du cloud et des tests.
- Ne pas appeler « famille » une **Catégorie** : le champ `Product.family` porte bien l'identifiant de la **Catégorie**, mais le terme affiché et documenté est **Catégorie**.
- Ne pas dire « acompte » : le terme du domaine est **Avance**.
- Ne pas dire « commande » pour une **Vente** : une **Vente** est conclue, une commande peut encore être **Sur Commande**.
