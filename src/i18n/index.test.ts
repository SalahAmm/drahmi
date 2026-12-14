import { describe, expect, it } from 'vitest'

import { EMBLEM_IDS } from '@/domain/emblems'

import { translate, type I18nKey } from './index'

describe('i18n', () => {
  it('translates both languages', () => {
    expect(translate('fr', 'nav.sell')).toBe('Vendre')
    expect(translate('ar', 'nav.sell')).toBe('البيع')
    expect(translate('fr', 'sheet.sellButton', { amount: '38 000 DA' })).toBe('Vendu • 38 000 DA')
  })

  it('keeps domain terms in Arabic', () => {
    expect(translate('ar', 'sell.fayda')).toContain('الفايدة')
    expect(translate('ar', 'sheet.reste')).toContain('الباقي')
  })

  it('uses Prix d’achat / سعر الشراء instead of Ras El Mal', () => {
    const renamed: I18nKey[] = [
      'sell.capital',
      'sheet.loss',
      'insights.capital',
      'insights.composition',
      'report.reconcileNote',
      'settings.costPrice',
      'onboarding.step2Body',
    ]
    for (const key of renamed) {
      expect(translate('fr', key)).not.toContain('Ras El Mal')
      expect(translate('ar', key)).not.toContain('رأس المال')
    }
    expect(translate('fr', 'sell.capital')).toBe('Prix d’achat')
    expect(translate('ar', 'sell.capital')).toBe('سعر الشراء')
    expect(translate('fr', 'settings.costPrice')).toBe('Prix d’achat')
    expect(translate('ar', 'settings.costPrice')).toBe('سعر الشراء')
    expect(translate('fr', 'sheet.loss', { amount: '1 000 DA' })).toContain('prix d’achat')
  })

  it('labels every product emblem in both languages', () => {
    for (const emblem of EMBLEM_IDS) {
      const key = `emblem.${emblem}` as I18nKey
      expect(translate('fr', key).length).toBeGreaterThan(0)
      expect(translate('ar', key).length).toBeGreaterThan(0)
    }
  })

  it('has the category and Journal delete copy', () => {
    expect(translate('fr', 'settings.categories')).toBe('Catégories')
    expect(translate('ar', 'settings.categories')).toBe('الفئات')
    expect(translate('fr', 'settings.addCategory')).toBe('Ajouter une catégorie')
    expect(translate('fr', 'journal.deleteSale')).toBe('Supprimer la vente')
    expect(translate('ar', 'journal.deleteSale')).toBe('حذف البيع')
  })

  it('has the shared-stock copy in both languages', () => {
    // The dock and the screen speak the merchant's words, not "inventory".
    expect(translate('fr', 'nav.stock')).toBe('Stock')
    expect(translate('ar', 'nav.stock')).toBe('المخزون')
    expect(translate('fr', 'stock.title')).toBe('Stock')
    expect(translate('fr', 'stock.tab1')).toBe('Stock 1')
    expect(translate('fr', 'stock.tab2')).toBe('Stock 2')
    expect(translate('ar', 'stock.rupture')).toBe('نفد')
    expect(translate('fr', 'stock.rupture')).toBe('Rupture')
    expect(translate('ar', 'stock.notCounted')).toBe('غير محسوب')
    expect(translate('fr', 'stock.notCounted')).toBe('Non compté')

    // Both counters share the same reserve vocabulary and the same sentences.
    expect(translate('fr', 'stock.source')).toBe('Quel stock ?')
    expect(translate('ar', 'stock.source')).toBe('أي مخزن؟')
    expect(translate('fr', 'stock.sourceHint')).toBe('D’où sort la marchandise ?')
    expect(translate('fr', 'stock.sourceOrderHint')).toBe('Sera ajouté en commande à ce stock')
    expect(translate('ar', 'stock.sourceOrderHint')).toBe('ستُضاف إلى هذا المخزن كطلب')
    expect(translate('fr', 'stock.saleFrom', { stock: 'Stock 2' })).toBe('Pris de Stock 2')
    expect(translate('ar', 'stock.saleFrom', { stock: 'المخزن 2' })).toBe('من المخزن 2')
    // A transfer read from its destination names the reserve it came from.
    expect(translate('fr', 'stock.moveFrom', { stock: 'Stock 2' })).toBe('Depuis Stock 2')
    expect(translate('ar', 'stock.moveFrom', { stock: 'المخزن 2' })).toBe('من المخزن 2')
    // The made-to-order source is no longer an option: a bed enters a reserve.
    {
      const removed = (key: string): string => translate('fr', key as I18nKey)
      expect(removed('stock.sourceNone')).toBeUndefined()
      expect(removed('stock.sourceNoneHint')).toBeUndefined()
      expect(translate('ar', 'stock.sourceNone' as I18nKey)).toBeUndefined()
      expect(translate('ar', 'stock.sourceNoneHint' as I18nKey)).toBeUndefined()
    }
    expect(translate('fr', 'stock.saleOrderFrom', { stock: 'Stock 2' })).toBe(
      'En commande — Stock 2',
    )
    expect(translate('ar', 'stock.saleOrderFrom', { stock: 'المخزن 2' })).toBe(
      'في الطلب — المخزن 2',
    )
    // The pending-order vocabulary: a count, a buyer and a delivery reason.
    expect(translate('fr', 'stock.commande')).toBe('Commande')
    expect(translate('ar', 'stock.commande')).toBe('طلب')
    expect(translate('fr', 'stock.deliveredTag')).toBe('Livrée')
    expect(translate('ar', 'stock.deliveredTag')).toBe('سُلّم')
    expect(translate('fr', 'stock.onOrder', { n: '3' })).toBe('3 en commande')
    expect(translate('ar', 'stock.onOrder', { n: '3' })).toBe('3 في الطلب')
    expect(translate('fr', 'stock.onOrderShort')).toBe('En commande')
    expect(translate('ar', 'stock.onOrderShort')).toBe('حسب الطلب')
    expect(translate('fr', 'stock.onOrderTotal', { n: '3' })).toBe('3 en commande')
    expect(translate('fr', 'stock.ordersTitle')).toBe('Commandes en attente')
    expect(translate('ar', 'stock.ordersTitle')).toBe('طلبات قيد الانتظار')
    expect(translate('fr', 'stock.orderNoName')).toBe('Sans nom')
    expect(translate('fr', 'stock.orderBaseline', { n: '2' })).toBe('2 sans nom (comptage initial)')
    expect(translate('ar', 'stock.orderBaseline', { n: '2' })).toBe('2 بدون اسم (جرد أولي)')
    expect(translate('fr', 'stock.orderSheetHint')).toBe(
      'Commandes déjà vendues, pas encore livrées',
    )
    expect(translate('fr', 'stock.bedsHint')).toBe('Les lits se comptent en commandes non livrées.')
    expect(translate('fr', 'stock.orderLinkedShop')).toBe('Boutique 2')
    expect(translate('ar', 'stock.orderLinkedShop')).toBe('المحل 2')
    expect(translate('fr', 'stock.orderLinkedHint')).toBe(
      'Livraison à marquer depuis l’app de la Boutique 2.',
    )
    expect(translate('fr', 'stock.orderStateOrdered')).toBe('Commandé')
    expect(translate('fr', 'stock.orderStateWorkshop')).toBe('Atelier')
    expect(translate('fr', 'stock.orderStateReady')).toBe('Prêt')
    // The hero number sits right above this caption: the label is the bare unit,
    // singular or plural, so the number is never repeated or lost.
    expect(translate('fr', 'stock.pieces')).toBe('pièces')
    expect(translate('fr', 'stock.pieceOne')).toBe('pièce')
    expect(translate('ar', 'stock.pieces')).toBe('قطعة')
    expect(translate('ar', 'stock.pieceOne')).toBe('قطعة')
    // Sentences that embed a count really interpolate it.
    expect(translate('fr', 'stock.toCount', { n: '3' })).toBe('3 à compter')
    expect(translate('ar', 'stock.toCount', { n: '3' })).toBe('3 بحاجة إلى جرد')
    expect(translate('fr', 'sell.inStock', { n: 3 })).toBe('3 en stock')
    expect(translate('ar', 'sell.inStock', { n: 3 })).toBe('3 في المخزون')
    expect(translate('fr', 'sell.inStockOne')).toBe('En stock')

    // The Arabic stock screen is fully Arabic: no leftover Latin sentence.
    for (const key of [
      'stock.title',
      'stock.rupture',
      'stock.notCounted',
      'stock.emptyTitle',
      'stock.emptyBody',
      'stock.moveNeedsCount',
      'stock.orderNoName',
      'stock.commande',
      'stock.deliveredTag',
      'stock.sourceOrderHint',
      'stock.ordersTitle',
      'stock.orderSheetHint',
      'stock.bedsHint',
      'stock.orderLinkedHint',
    ] as const) {
      expect(translate('ar', key)).not.toMatch(/[A-Za-z]/)
    }
  })

  it('has the 56 V4 color and shade keys in both languages', () => {
    const v4Keys: I18nKey[] = [
      'sheet.sizeAndColor',
      'sheet.lineOf',
      'sheet.noSize',
      'sheet.pickModelHint',
      'common.noColor',
      'common.colorCount',
      'common.colorCountOne',
      'common.shadeCount',
      'common.shadeCountOne',
      'common.shadesOf',
      'stock.ledgerHint',
      'settings.sizes',
      'settings.colors',
      'settings.colorsHint',
      'settings.noColors',
      'settings.addColor',
      'settings.addShade',
      'settings.colorName',
      'settings.colorNameAr',
      'settings.shadeNameFr',
      'settings.shadeNameAr',
      'settings.shade',
      'settings.colorDot',
      'settings.colorDotNone',
      'settings.colorDotHint',
      'settings.shadeBulkHint',
      'settings.shadeArHint',
      'settings.reuseColor',
      'settings.reuseEmpty',
      'settings.reuseCopied',
      'settings.reuseCopiedOne',
      'settings.reuseDuplicates',
      'settings.saleMode',
      'settings.saleModeHint',
      'settings.saleModeExceptions',
      'settings.shadeInUse',
      'settings.colorInUse',
      'settings.duplicateShade',
      'settings.duplicateColor',
      'settings.colorRequired',
      'settings.shadeRequired',
      'settings.optionNameTooLong',
      'settings.firstColorKeepsStock',
      'settings.sizePriceHint',
      'settings.sizeRequired',
      'settings.sizeDuplicate',
      'settings.noSizes',
      'settings.removeShade',
      'settings.removeColor',
      'settings.removeColorConfirm',
      'journal.exchangeHint',
      'journal.exchangeSame',
      'journal.exchangeTrace',
      'journal.exchangeToOrder',
      'journal.exchangeToStock',
      'journal.firstLineOnly',
    ]

    // The UX-SPEC table is final: 56 keys, no duplicate, both dictionaries.
    expect(v4Keys).toHaveLength(56)
    expect(new Set(v4Keys).size).toBe(56)
    for (const key of v4Keys) {
      expect(translate('fr', key).length, key).toBeGreaterThan(0)
      expect(translate('ar', key).length, key).toBeGreaterThan(0)
    }

    // The Arabic copy carries no Latin character outside `{placeholder}` slots.
    for (const key of v4Keys) {
      expect(translate('ar', key).replace(/\{[^}]*\}/g, ''), key).not.toMatch(/[A-Za-z]/)
    }
  })

  it('uses the frozen V4 copy for the rewritten labels and count patterns', () => {
    // The three existing labels the increments rewrites (UX-SPEC §2.3).
    expect(translate('fr', 'sheet.newSize')).toBe('Nouvelle taille ou couleur')
    expect(translate('ar', 'sheet.newSize')).toBe('المقاس أو اللون الجديد')
    expect(translate('fr', 'journal.exchange')).toBe('Échange de taille ou de couleur')
    expect(translate('ar', 'journal.exchange')).toBe('تبديل المقاس أو اللون')
    expect(translate('fr', 'journal.exchangeDone')).toBe('Changement enregistré')
    expect(translate('ar', 'journal.exchangeDone')).toBe('تم تسجيل التبديل')

    // Section headings and the house singular/plural pattern (UX-SPEC §2.2).
    expect(translate('fr', 'settings.colors')).toBe('Couleurs et nuances')
    expect(translate('ar', 'settings.colors')).toBe('الألوان والدرجات')
    expect(translate('fr', 'settings.colorDot')).toBe('Point de couleur')
    expect(translate('ar', 'settings.colorDot')).toBe('نقطة اللون')
    expect(translate('fr', 'settings.saleMode')).toBe('Mode de vente')
    expect(translate('ar', 'settings.saleMode')).toBe('طريقة البيع')
    expect(translate('fr', 'stock.ledgerHint')).toBe('Touchez une nuance pour compter.')

    expect(translate('fr', 'common.colorCountOne')).toBe('1 couleur')
    expect(translate('fr', 'common.colorCount', { n: 3 })).toBe('3 couleurs')
    expect(translate('fr', 'common.shadeCountOne')).toBe('1 nuance')
    expect(translate('fr', 'common.shadeCount', { n: 8 })).toBe('8 nuances')
    expect(translate('ar', 'common.colorCountOne')).toBe('لون واحد')
    expect(translate('ar', 'common.shadeCountOne')).toBe('درجة واحدة')

    // Composed labels really interpolate the data they receive.
    expect(translate('fr', 'common.shadesOf', { name: 'Beige' })).toBe('Nuances de Beige')
    expect(translate('ar', 'common.shadesOf', { name: 'بيج' })).toBe('درجات بيج')
    expect(translate('fr', 'sheet.lineOf', { n: 2, total: 3 })).toBe('Ligne 2 sur 3')
    expect(translate('ar', 'sheet.lineOf', { n: 2, total: 3 })).toBe('السطر 2 من 3')
    expect(translate('fr', 'settings.optionNameTooLong', { n: 24 })).toBe(
      'Nom trop long (24 caractères maximum).',
    )
    expect(translate('fr', 'sheet.sizeAndColor')).toBe('Taille et couleur')
    expect(translate('ar', 'sheet.sizeAndColor')).toBe('المقاس واللون')
  })
})
