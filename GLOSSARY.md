# Drahmi — domaine Boutique Literie & Lits

Vocabulaire métier du commerce de literie algérien, tel que l'application et les agents doivent l'employer. Les définitions sont volontairement courtes : elles disent ce qu'un terme **est**, pas comment il est calculé.

## La marchandise

**Catalogue** :
L'ensemble des **Catégories**, **Modèles**, **Tailles** — et, quand le modèle en propose, de ses **Couleurs** et **Nuances** — que la boutique propose à la vente ; chaque variante vendable porte son prix de vente et son **Prix d'achat**.

**Catégorie** :
Un groupe de **Modèles** partageant un usage ou un type de produit (« Matelas », « Lits & commandes », « Autres », ou une catégorie créée par la boutique). Les trois catégories de base ne se suppriment jamais mais se renomment ; une catégorie personnalisée ne se supprime que si aucun **Modèle** ne l'utilise. Une **Vente** garde la catégorie de sa ligne au moment où elle est enregistrée, même si le **Modèle** change de catégorie ensuite.

**Modèle** :
Un produit vendu sous un même nom commercial (« Matelas Ortho », « Lit Capitonné »), décliné en **Tailles** et, si la boutique le souhaite, en **Couleurs** et **Nuances**.

**Taille** :
Une dimension de vente d'un **Modèle** (`90×190`, `160×190`…). Un modèle sans couleur se vend par taille : la taille est la variante. Un modèle coloré décline chaque taille en **Nuances**, et c'est la nuance qui porte le prix de vente, le **Prix d'achat** et la ligne de **Stock**.

**Couleur** :
Un groupe de **Nuances** qui partagent un même ton général (« Beige », « Bleu »). Une couleur ne se vend pas et ne porte ni prix ni stock : elle range et nomme les nuances. Le mot affiché est toujours **Couleur** — jamais « famille » ni « gamme ».

**Nuance** :
Le nom exact d'une déclinaison d'un **Modèle** dans une **Couleur** (« Sable », « Lin », « Bleu nuit »). Une nuance **est** une variante : elle porte son prix de vente, son **Prix d'achat**, sa nature **En stock** / **Sur Commande** et sa propre ligne de **Stock** (ses commandes en attente et ses acheteurs). Une nuance n'est jamais une note libre : deux nuances ne partagent ni prix ni quantité. À l'écran, elle s'écrit toujours avec sa couleur (« Beige Sable ») ; replis : nuance → couleur → taille.

**Vente Libre** :
Une vente d'un article absent du **Catalogue**, saisie à la main : dimension inhabituelle, lot, article divers. Son **Prix d'achat** peut être saisi au moment de la vente (montant proposé ou montant libre) ou défini plus tard.

**En stock** :
La nature d'une variante vendue comme une pièce physique déjà achetée : la vente la fait sortir du stock (mouvement `vente`, négatif). S'oppose à **Sur Commande** ; voir **Mode de vente**.

**Sur Commande** :
Une vente d'un article fabriqué par l'atelier après la commande du client. Son **Prix d'achat** peut n'être connu qu'à la livraison de l'atelier. Une taille **Sur Commande** est une **Commande en attente** : elle **entre** dans le stock choisi à la vente, y reste tant que la commande n'est pas livrée, et en **sort** quand la vente est marquée **Livrée**. Ce n'est jamais une pièce physique en rayon : le comptage initial d'une taille Sur Commande compte les commandes déjà vendues, pas des lits sur une étagère. C'est l'autre **Mode de vente** possible.

**Mode de vente** :
Le défaut de la variante : **En stock** ou **Sur Commande**, réglé pour tout un modèle en une fois dans la fiche produit, puis modifiable taille par taille et nuance par nuance. Depuis l'ADR 0014, ce n'est plus qu'une **présélection** : la nature réelle d'une vente est la **Nature de la vente**, choisie ligne par ligne au comptoir. Deux nuances d'une même taille peuvent avoir deux défauts différents, et la même variante peut être vendue des deux façons — le Stock affiche alors ses deux compteurs. Changer le défaut ne réinterprète jamais les mouvements passés.

**Commande en attente** :
Un lit **Sur Commande** vendu et pas encore livré. Il est visible dans le **Stock** sous sa taille — et sous sa **Nuance** quand le modèle a des couleurs — avec l'acheteur (nom, téléphone, date, état, livraison, note — jamais de montant). Sa quantité entre à la vente (`commande`, positive) et sort à la livraison (impact désactivé `delivered`). Les commandes vendues avant l'application sont un nombre sans nom, affiché « sans nom (comptage initial) ».

**Livrée** :
L'état d'une **Commande en attente** remise au client. « Marquer livrée » (Journal) est la seule action qui retire le lit du stock. Une commande livrée ne revient pas si la vente est ensuite rétablie.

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

## Le stock

**Stock** :
Deux choses suivies par **stock** et par variante — une **Taille**, ou une **Nuance** quand le modèle a des couleurs — en quantités entières. Un matelas **En stock** y est une **pièce physique** (la vente la fait sortir). Un lit **Sur Commande** y est une **Commande en attente** (la vente le fait entrer, la livraison le fait sortir). Le stock vit dans l'application propriétaire et couvre les deux boutiques : les deux magasins puisent dans les deux stocks. Le stock ne contient jamais de montant. À l'écran (ADR 0015/0016), l'accueil montre **une réserve à la fois** : une seule liste, produit par produit, groupée par **Catégorie** ; chaque ligne porte ses deux compteurs en pastilles libellées (« En stock : N », « Sur commande : N », « À compter »), et les contrôles (réserve, recherche, mode Tout/type/Sur commande) restent visibles pendant le scroll. Un produit sans aucun compteur actif dans la réserve est masqué de la liste mais reste trouvable par la recherche.

**Stock 1 / Stock 2** :
Les deux stocks de la boutique. Pour un matelas, c'est la réserve physique d'où sortent les pièces ; pour un lit Sur Commande, c'est le stock auquel la commande est rattachée. Le choix est **toujours** fait par celui qui vend.

**Quel stock ?** :
Le choix, au moment de la vente, du stock concerné (Stock 1 ou Stock 2). L'application pré-sélectionne simplement le dernier stock utilisé sur l'appareil (Stock 1 au premier lancement) ; elle ne l'impose jamais par rôle.

**Mouvement de stock** :
Une écriture signée du registre de stock. Cinq natures : **Vente** (négative, matelas), **Commande** (positive, lit en attente), **Réception** (positive), **Inventaire** (quantité absolue comptée) et **Transfert** (négatif sur le stock d'origine, positif sur la destination). Un mouvement ne se supprime jamais ; une erreur se corrige par un nouvel inventaire.

**Réception** :
Une entrée de marchandise dans une réserve : livraison du fournisseur, retour d'un client, réassort.

**Inventaire** :
Le comptage réel d'un article dans un stock. L'inventaire enregistre **la quantité comptée elle-même**, pas un écart : tout ce qui a bougé avant lui est déjà dans ce nombre, donc seuls les mouvements **plus récents** s'y ajoutent. Cela marque la cellule comme **Comptée**. Tant qu'un article n'a pas été compté, il est affiché **« Non compté »**. Pour une taille **Sur Commande**, l'inventaire compte les **commandes déjà vendues non livrées** — l'acheteur n'est pas connu pour ces commandes-là, elles restent « sans nom (comptage initial) ».

**Rupture** :
Une quantité de pièces **En stock** à zéro ou en dessous après comptage. Elle s'affiche sans bloquer la vente. Une **Commande en attente** n'est jamais une rupture. Le cramoisi n'est pas employé pour le stock : c'est une quantité, pas de l'argent perdu.

**Transfert** :
Le déplacement de pièces d'un stock vers l'autre, sans vente ni dépense. Il exige que les deux stocks de l'article soient comptés.

**Retrait de stock** :
La sortie manuelle de pièces d'une étagère comptée (casse, perte, retour fournisseur), en un tap dans la fiche de l'article. C'est une réception négative dans le registre — aucun nouveau type de mouvement. Un retrait ne concerne que les articles **En stock** comptés ; un lit en attente se retire par la **Livraison**, jamais par un retrait.

**Carte de commande** :
La fiche visible d'une **Commande en attente** dans le Stock (ADR 0013) : acheteur (nom — « Sans nom » quand il n'a pas été saisi —, téléphone, date), réserve, boutique, état, et les actions **Appeler** / **Marquer livrée**. Le nombre affiché d'un lit est toujours la somme de ses cartes plus la quantité anonyme : les deux ne peuvent pas se contredire.

**Nature de la vente** :
Le choix fait **à chaque ligne de vente** au comptoir (ADR 0014) : **En stock** — la pièce part du stock choisi ; **Sur Commande** — la commande entre en attente. La nature portée par la variante (le **Mode de vente** du catalogue) n'est plus que le défaut présélectionné : un lit acheté fini se vend « En stock », le même modèle fabriqué par l'atelier se vend « Sur Commande », dans les deux boutiques. Changer le défaut au catalogue ne réinterprète aucun mouvement passé.

**Note de ligne** :
La remarque libre saisie pour une ligne de vente au comptoir (couleur voulue par le client, pieds en bois…) : elle s'affiche sur la **Carte de commande** du Stock et sur le ticket. Une note par ligne, pas par vente. Elle ne bloque jamais la vente.

**Premier comptage** :
Le parcours guidé qui compte, une cellule à la fois, les pièces jamais comptées **de la réserve affichée** (ADR 0015), lancé depuis la section repliée « Pas encore compté » de l'accueil Stock. Il remplace le compteur permanent par cellule : il décroît jusqu'à disparaître. Il compte des **pièces**, jamais des commandes — y compris pour un lit acheté fini dont le défaut est **Sur Commande** ; la file des commandes en attente (les cartes) est connue sans comptage.

## Termes évités

- Ne pas dire « profit », « bénéfice » ni « marge » : le terme du domaine est **Fayda**.
- Ne pas dire « capital » seul : le terme du domaine est **Prix d'achat**.
- Ne pas dire « Ras El Mal » : terme historique de la v1, remplacé à l'écran et dans les documents par **Prix d'achat** / **سعر الشراء**. Les identifiants internes `rasElMal`, les tokens `--capital*` et les clés i18n `sell.capital`, `insights.capital` et `sheet.cost` restent tels quels pour la compatibilité des sauvegardes, du cloud et des tests.
- Ne pas appeler « famille » une **Catégorie** : le champ `Product.family` porte bien l'identifiant de la **Catégorie**, mais le terme affiché et documenté est **Catégorie**.
- Ne pas dire « famille », « gamme », « teinte », « coloris » ni « shade » à l'écran : le terme du domaine est **Couleur** pour le groupe (« Beige ») et **Nuance** pour le nom exact (« Sable »). Les identifiants internes `optionFamily`, `familyLabel` et `groupByFamily` gardent « family » pour la compatibilité ; ils ne s'affichent jamais.
- Ne pas dire « variante » à l'écran : on dit **Taille** ou **Nuance**. Une nuance **est** une variante, mais le mot visible est celui que dit le client.
- Ne pas traiter une **Nuance** comme une note ou une décoration : c'est une dimension du **Catalogue** et du **Stock**, avec son prix, son **Prix d'achat**, sa nature et sa quantité.
- Ne pas dire « acompte » : le terme du domaine est **Avance**.
- Ne pas dire « commande » pour une **Vente** : une **Vente** est conclue, une commande peut encore être **Sur Commande**.
- Ne pas confondre **Stock** et **Catalogue** : le Catalogue porte les modèles, les tailles et les prix ; le Stock porte les pièces physiques et les commandes en attente. Ne pas dire « stock » pour parler d'une rupture de prix ou d'un modèle absent du catalogue.
