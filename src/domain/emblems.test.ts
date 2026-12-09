import { describe, expect, it } from 'vitest'

import {
  EMBLEM_ALIAS,
  EMBLEM_IDS,
  LEGACY_EMBLEMS,
  defaultEmblemForCategory,
  isEmblem,
  resolveEmblem,
} from './emblems'
import type { Emblem } from './types'

describe('emblem catalogue', () => {
  it('lists the eight current Hugeicons marks exactly once', () => {
    expect(new Set(EMBLEM_IDS).size).toBe(EMBLEM_IDS.length)
    expect(EMBLEM_IDS).toEqual([
      'matelas',
      'lit',
      'litSuperpose',
      'chevet',
      'armoire',
      'commode',
      'oreiller',
      'surMesure',
    ])
  })

  it('keeps the legacy marks readable but out of the picker', () => {
    expect(LEGACY_EMBLEMS).toHaveLength(9)
    for (const legacy of LEGACY_EMBLEMS) {
      expect(EMBLEM_IDS).not.toContain(legacy)
      expect(isEmblem(legacy)).toBe(true)
      expect(EMBLEM_IDS).toContain(resolveEmblem(legacy))
      expect(EMBLEM_ALIAS[legacy]).toBe(resolveEmblem(legacy))
    }
  })

  it('recognises only known emblems', () => {
    expect(isEmblem('lit')).toBe(true)
    expect(isEmblem('ortho')).toBe(true)
    expect(isEmblem('inconnu')).toBe(false)
    expect(isEmblem(null)).toBe(false)
    expect(isEmblem(42)).toBe(false)
  })

  it('resolves a legacy mark to its current equivalent', () => {
    expect(resolveEmblem('ortho')).toBe('matelas')
    expect(resolveEmblem('springs')).toBe('matelas')
    expect(resolveEmblem('sommier')).toBe('lit')
    expect(resolveEmblem('kids')).toBe('litSuperpose')
    expect(resolveEmblem('capitonne')).toBe('lit')
    expect(resolveEmblem('coffre')).toBe('lit')
    expect(resolveEmblem('teteDeLit')).toBe('lit')
    expect(resolveEmblem('pillow')).toBe('oreiller')
    expect(resolveEmblem('custom')).toBe('surMesure')
    expect(resolveEmblem('lit')).toBe('lit')
  })

  it('gives a category-appropriate default icon to new products', () => {
    expect(defaultEmblemForCategory('matelas')).toBe('matelas')
    expect(defaultEmblemForCategory('lits')).toBe('lit')
    expect(defaultEmblemForCategory('autre')).toBe('surMesure')
    expect(defaultEmblemForCategory('uuid-de-categorie')).toBe('surMesure')
  })

  it('is assignable to the Emblem union', () => {
    const emblems: Emblem[] = [...EMBLEM_IDS, ...LEGACY_EMBLEMS]
    expect(emblems).toHaveLength(EMBLEM_IDS.length + LEGACY_EMBLEMS.length)
  })
})
