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
})
