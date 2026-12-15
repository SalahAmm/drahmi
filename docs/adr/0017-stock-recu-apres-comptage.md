# Stock reçu après comptage : l'arrivée prime sur l'horloge de l'autre téléphone

Le registre tranche « avant/après un comptage » sur `createdAt` (puis `id`) —
l'horloge de l'appareil qui a écrit la ligne. Or le push envoie cette horloge
telle quelle (`created_at` du serveur = horloge du vendeur, jamais l'heure de
réception), et le miroir Boutique 2 remplace le registre lié à chaque
synchronisation. Conséquence : une vente créée avant un comptage du
propriétaire mais synchronisée après — téléphone vendeur lent ou horloge
décalée — est exclue de la quantité comptée **en silence**, alors que
physiquement elle peut être postérieure au comptage. Le runbook documentait
le risque (« compter quand les deux appareils sont à jour ») sans détection.

Décision : le miroir horodate la **réception** de chaque ligne sur l'appareil
du propriétaire. `StockMovement.receivedAt` est local uniquement (le push
construit sa charge champ par champ, il ne part jamais au serveur) ; il est
posé à la première ingestion (`mergeReceivedAt` dans `stock-link.ts`, préservé
tel quel ensuite, y compris quand `active` bascule). La projection compare,
par cellule et par portée, la réception de chaque mouvement actif à celle de
la dernière ligne `inventaire` : **reçu après le comptage mais daté d'avant**
= divergence signalée (`lateShelfQty` / `lateOrderQty` / `lateCount` dans
`StockReserveView`, repris par les sections et les lignes de l'écran Stock).
Les lignes sans `receivedAt` (locales, historiques, antérieures à cette
version) retombent sur `createdAt` et ne peuvent donc jamais être signalées
à tort — au prix de ne pas détecter un retard déjà consommé avant la mise
à jour.

L'action de réparation reste le **recomptage** de l'article dans ce stock :
aucune écriture automatique ne « corrige » un registre dont on ignore le
sens physique. Le signal est visible à deux endroits : pastille d'avertissement
sur la ligne du produit, encadré dans la fiche sous les compteurs.

## Options considérées

- **Horodatage serveur** (`created_at default now()` sans l'écraser) :
  rejeté comme seule source — la charge client écrase déjà la colonne, et la
  changer casserait l'ordre historique des lignes existantes ; l'heure
  serveur ne dit en outre rien d'une ligne déjà présente avant la mise à jour.
- **Interdire de compter quand le miroir n'est pas frais** : rejeté — un
  comptage est un fait physique local, il ne doit jamais attendre le réseau.
- **Réconcilier automatiquement** (appliquer le mouvement retardataire sur
  la baseline) : rejeté — impossible de savoir si le comptage incluait déjà
  son effet ; appliquer à nouveau compterait double.

## Conséquences

- 0017 **conserve** tout de 0011–0016 : registre, baselines scopées, INV-S1,
  miroir en lecture seule, aucune migration. Le champ est optionnel et
  absent des charges réseau et des lignes distantes.
- Limite assumée : un mouvement de **l'appareil propriétaire lui-même**
  (horloge fausse sur son propre téléphone) reste indétectable — il est reçu
  à l'instant où il est écrit. La parade reste l'heure automatique sur les
  deux iPhones (procédure d'installation).
- Couverture : détection et absence de faux positifs sur lignes legacy —
  `stock-view.test.ts` ; première réception préservée — `stock-link.test.ts`.
  Le scénario dual-shop complet (vente hors ligne, rechargement, resync)
  est dans `scripts/qa-shop2-stock.mjs` (staging uniquement).
