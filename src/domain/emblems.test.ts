import { describe, expect, it } from 'vitest'

import { EMBLEM_IDS, defaultEmblemForCategory, isEmblem } from './emblems'
import type { Emblem } from './types'

describe('emblem catalogue', () => {
  it('lists every emblem exactly once', () => {
    expect(new Set(EMBLEM_IDS).size).toBe(EMBLEM_IDS.length)
    expect(EMBLEM_IDS).toContain('matelas')
    expect(EMBLEM_IDS).toContain('lit')
    expect(EMBLEM_IDS).toContain('chevet')
    expect(EMBLEM_IDS).toContain('armoire')
    expect(EMBLEM_IDS).toHaveLength(14)
  })

  it('recognises only known emblems', () => {
    expect(isEmblem('lit')).toBe(true)
    expect(isEmblem('inconnu')).toBe(false)
    expect(isEmblem(null)).toBe(false)
    expect(isEmblem(42)).toBe(false)
  })

  it('gives a category-appropriate default icon to new products', () => {
    expect(defaultEmblemForCategory('matelas')).toBe('matelas')
    expect(defaultEmblemForCategory('lits')).toBe('lit')
    expect(defaultEmblemForCategory('autre')).toBe('custom')
    expect(defaultEmblemForCategory('uuid-de-categorie')).toBe('custom')
  })

  it('is assignable to the Emblem union', () => {
    const emblems: Emblem[] = [...EMBLEM_IDS]
    expect(emblems).toHaveLength(EMBLEM_IDS.length)
  })
})
