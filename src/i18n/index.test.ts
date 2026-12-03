import { describe, expect, it } from 'vitest'

import { translate } from './index'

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
})
