import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it } from 'vitest'

import { cellQtyOf } from '@/domain/stock'
import type { Variant } from '@/domain/types'

import { getDb } from './db'
import { seedDemoData } from './demo'
import { loadSnapshot } from './repo'
import { DEFAULT_SETTINGS } from './seed'
import { seedCatalog } from './seed-runner'

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'settings',
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'stockMovements',
      'linkedStock',
      'outbox',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('settings').clear(),
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
    tx.objectStore('outbox').clear(),
  ])
  await tx.done
}

describe('demo seed — colour families and shades (R-MAJ-8, SPEC §4.6)', () => {
  beforeEach(async () => {
    await clearDatabase()
    await seedCatalog()
  })

  it('gives the demo Niva bed two families: Beige ×3 and Bleu ×2', async () => {
    const before = await loadSnapshot()
    const nivaProductId = before.products.find((product) => product.nameFr === 'Niva')?.id
    if (!nivaProductId) throw new Error('Niva missing from the seeded catalogue')
    const adoptedBase = before.variants.find(
      (variant) => variant.productId === nivaProductId && variant.sizeLabel === '160×190',
    )
    if (!adoptedBase) throw new Error('Niva 160×190 missing from the seeded catalogue')

    await seedDemoData(DEFAULT_SETTINGS)
    const after = await loadSnapshot()
    const rows = after.variants.filter((variant) => variant.productId === nivaProductId)

    // Two sizes × five shades: one variant per (size, shade).
    expect(rows).toHaveLength(10)
    expect(new Set(rows.map((variant) => variant.optionLabel))).toEqual(
      new Set(['Beige sable', 'Beige clair', 'Beige foncé', 'Bleu nuit', 'Bleu ciel']),
    )
    const beige = rows.filter((variant) => variant.optionFamily === 'Beige')
    const bleu = rows.filter((variant) => variant.optionFamily === 'Bleu')
    expect(beige).toHaveLength(6)
    expect(bleu).toHaveLength(4)
    // Arabic names travel with the shade (the demo must show the AR UI too).
    expect(rows.find((variant) => variant.optionLabel === 'Bleu nuit')?.optionLabelAr).toBe(
      'أزرق ليلي',
    )

    // The existing variant is **adopted**, never regenerated: its stock id and
    // its "default" flag survive.
    const adopted = rows.find(
      (variant) => variant.sizeLabel === '160×190' && variant.optionLabel === 'Beige sable',
    )
    expect(adopted?.id).toBe(adoptedBase.id)
    expect(adopted?.isDefault).toBe(true)
    expect(rows.filter((variant) => variant.isDefault)).toHaveLength(1)

    // Order is flattened: size groups contiguous, families contiguous.
    const ordered = [...rows].sort((a, b) => a.sortOrder - b.sortOrder)
    const sizes = ordered.map((variant) => variant.sizeLabel)
    expect(sizes.slice(0, 5).every((size) => size === sizes[0])).toBe(true)
    expect(sizes.slice(5).every((size) => size === sizes[5])).toBe(true)
    expect(ordered.slice(0, 3).map((variant) => variant.optionFamily)).toEqual([
      'Beige',
      'Beige',
      'Beige',
    ])
  })

  it('turns one bed model into a bought bed « En stock »', async () => {
    await seedDemoData(DEFAULT_SETTINGS)
    const snapshot = await loadSnapshot()
    const hk = snapshot.products.find((product) => product.nameFr === 'HK')
    if (!hk) throw new Error('HK missing from the seeded catalogue')
    const rows = snapshot.variants.filter((variant) => variant.productId === hk.id)

    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((variant) => variant.availability === 'stock')).toBe(true)
    // No colour on the bought bed: the demo only colours Niva.
    expect(rows.every((variant) => !('optionFamily' in variant))).toBe(true)
    // Its pieces are counted, so the Stock tab can show them.
    expect(
      rows.every((variant) => cellQtyOf(snapshot.stockMovements, variant.id, 'stock1').counted),
    ).toBe(true)
  })

  it('keys the demo counts and tickets per shade, never per size', async () => {
    await seedDemoData(DEFAULT_SETTINGS)
    const snapshot = await loadSnapshot()
    const nivaProductId = snapshot.products.find((product) => product.nameFr === 'Niva')?.id
    const rows = snapshot.variants.filter((variant) => variant.productId === nivaProductId)
    const byShade = (shade: string): Variant => {
      const found = rows.find(
        (variant) => variant.sizeLabel === '160×190' && variant.optionLabel === shade,
      )
      if (!found) throw new Error(`Demo shade missing: ${shade}`)
      return found
    }

    // Two shades of the same size get two different quantities (the old
    // `nom|taille` key gave them the same one).
    const quantities = ['Beige sable', 'Beige clair', 'Beige foncé', 'Bleu nuit', 'Bleu ciel'].map(
      (shade) => cellQtyOf(snapshot.stockMovements, byShade(shade).id, 'stock1').qty,
    )
    expect(new Set(quantities).size).toBeGreaterThan(1)
    expect(cellQtyOf(snapshot.stockMovements, byShade('Beige foncé').id, 'stock1').qty).toBe(0)

    // Each demo ticket for the bed points at a real variant and carries the
    // matching snapshot: a ticket never names another shade than its stock line.
    const nivaLines = snapshot.lines.filter((line) => line.productId === nivaProductId)
    expect(nivaLines.length).toBeGreaterThanOrEqual(3)
    for (const line of nivaLines) {
      const variant = snapshot.variants.find((item) => item.id === line.variantId)
      expect(variant).toBeDefined()
      expect(line.optionLabel).toBe(variant?.optionLabel)
      expect(line.optionFamily).toBe(variant?.optionFamily)
    }
    expect(new Set(nivaLines.map((line) => line.optionLabel)).size).toBeGreaterThanOrEqual(2)

    // A mattress line keeps its historical payload: no option keys at all.
    const vitality = snapshot.lines.find((line) => line.nameFr === 'Vitality')
    expect(vitality).toBeDefined()
    expect(vitality && 'optionFamily' in vitality).toBe(false)

    // The demo is local-only: it never queues anything for the cloud.
    expect(await (await getDb()).getAll('outbox')).toEqual([])
  })

  it('seeds once: a second call writes nothing', async () => {
    await seedDemoData(DEFAULT_SETTINGS)
    const first = await loadSnapshot()

    await seedDemoData(DEFAULT_SETTINGS)
    const second = await loadSnapshot()

    expect(second.sales).toHaveLength(first.sales.length)
    expect(second.variants).toHaveLength(first.variants.length)
    expect(second.lines).toHaveLength(first.lines.length)
  })
})
