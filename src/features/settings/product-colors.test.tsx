import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toastManager } from '@/components/ui/toast'
import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { seedCatalog } from '@/data/seed-runner'
import type { Product, Variant } from '@/domain/types'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { ProductEditor } from './ProductEditor'

// The Base UI drawer is a portal with focus trapping and animations; a
// pass-through keeps these unit tests about the editor state machine. The real
// drawer is exercised by the Playwright QA run.
vi.mock('@/components/ui/drawer', () => {
  function PassThrough({ children }: { children?: ReactNode }) {
    return <>{children}</>
  }

  return {
    Drawer: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <>{children}</> : null,
    DrawerPopup: PassThrough,
    DrawerHeader: PassThrough,
    DrawerPanel: PassThrough,
    DrawerFooter: PassThrough,
    DrawerTitle: PassThrough,
    DrawerClose: () => null,
  }
})

const PRODUCT: Product = {
  id: 'product-niva',
  nameFr: 'Niva',
  nameAr: 'نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const SOURCE: Product = {
  ...PRODUCT,
  id: 'product-source',
  nameFr: 'Source',
  nameAr: 'مصدر',
  sortOrder: 1,
}

type User = ReturnType<typeof userEvent.setup>

function variant(
  id: string,
  sizeLabel: string,
  sellPriceDa: number,
  costPriceDa: number | null,
  sortOrder: number,
): Variant {
  return {
    id,
    productId: PRODUCT.id,
    sizeLabel,
    sellPriceDa,
    costPriceDa,
    availability: 'stock',
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    [
      'products',
      'variants',
      'sales',
      'lines',
      'payments',
      'movements',
      'closings',
      'outbox',
      'settings',
      'stockMovements',
      'linkedStock',
    ],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('payments').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('closings').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('settings').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

afterEach(() => {
  cleanup()
})

beforeEach(async () => {
  localStorage.clear()
  await clearDatabase()
  await seedCatalog()
  const snapshot = await loadSnapshot()
  useAppStore.setState({
    ...snapshot,
    ready: true,
    loadError: null,
    adapterKind: 'local',
    unlocked: true,
    adminUntil: null,
    syncError: null,
    syncing: false,
  })
})

/** Trois tailles, 90×190 étoilée : le modèle legacy de référence. */
async function seedNiva({ withStock = false }: { withStock?: boolean } = {}): Promise<Product> {
  const variants = [
    variant('variant-90', '90×190', 38_000, 25_000, 0),
    variant('variant-160', '160×190', 48_000, 32_000, 1),
    variant('variant-180', '180×200', 58_000, 38_000, 2),
  ]
  await useAppStore.getState().saveProduct(PRODUCT, variants)
  if (withStock) {
    await useAppStore.getState().countStock({
      variantId: 'variant-90',
      stockId: 'stock1',
      countedQty: 4,
    })
  }
  return PRODUCT
}

function renderEditor(product: Product | null) {
  const onClose = vi.fn()
  render(
    <I18nProvider language="fr">
      <ProductEditor open product={product} onClose={onClose} />
    </I18nProvider>,
  )
  return onClose
}

function savedVariants(productId: string): Variant[] {
  return useAppStore
    .getState()
    .variants.filter((variant) => variant.productId === productId)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

async function addColor(user: User, nameFr: string, nameAr = ''): Promise<void> {
  await user.click(screen.getByRole('button', { name: /Ajouter une couleur/i }))
  const form = document.querySelector('[data-editor-color-form]')
  if (!form) throw new Error('formulaire de couleur absent')
  const scope = within(form as HTMLElement)
  await user.type(scope.getByLabelText('Nom de la couleur (français)'), nameFr)
  if (nameAr) await user.type(scope.getByLabelText('Nom de la couleur (arabe)'), nameAr)
  await user.click(scope.getByRole('button', { name: /^Ajouter$/ }))
}

function colorCard(nameFr: string): HTMLElement {
  const card = document.querySelector(`[data-editor-color="${nameFr}"]`)
  if (!card) throw new Error(`carte couleur « ${nameFr} » absente`)
  return card as HTMLElement
}

async function addShades(user: User, colorName: string, text: string): Promise<void> {
  const card = colorCard(colorName)
  const input = within(card).getByLabelText('Nuance (français)')
  await user.clear(input)
  await user.type(input, text)
  await user.click(within(card).getByRole('button', { name: 'Ajouter une nuance' }))
}

async function save(user: User): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
}

function shadeChip(labelFr: string): HTMLElement {
  const chip = document.querySelector(`[data-editor-shade="${labelFr}"]`)
  if (!chip) throw new Error(`chip nuance « ${labelFr} » absente`)
  return chip as HTMLElement
}

describe('ProductEditor — couleurs et nuances', () => {
  it('attache la première couleur aux variantes existantes sans changer leur identifiant', async () => {
    const user = userEvent.setup()
    const product = await seedNiva({ withStock: true })
    const onClose = renderEditor(product)

    await addColor(user, 'Beige', 'بيج')
    await addShades(user, 'Beige', 'Sable')

    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(1)
    // Aucun nouveau modèle n'est créé pour un simple ajout de couleur.
    expect(savedVariants(PRODUCT.id)).toHaveLength(3)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved).toHaveLength(3)
    expect(saved.map((variant) => variant.id).sort()).toEqual([
      'variant-160',
      'variant-180',
      'variant-90',
    ])
    for (const variant of saved) {
      expect(variant.optionFamily).toBe('Beige')
      expect(variant.optionFamilyAr).toBe('بيج')
      expect(variant.optionLabel).toBe('Sable')
      expect(variant.availability).toBe('stock')
    }
    // Les valeurs de base de la taille sont conservées, le stock reste attaché.
    expect(saved.find((variant) => variant.id === 'variant-90')).toMatchObject({
      sizeLabel: '90×190',
      sellPriceDa: 38_000,
      costPriceDa: 25_000,
    })
    expect(
      useAppStore.getState().stockMovements.some((row) => row.variantId === 'variant-90'),
    ).toBe(true)
    // Une seule variante par défaut (correction R-MAJ-3).
    expect(saved.filter((variant) => variant.isDefault)).toHaveLength(1)
    expect(saved.find((variant) => variant.isDefault)?.id).toBe('variant-90')
    // `sortOrder` aplati 0..n-1 avant l'écriture (SPEC §1.4).
    expect(saved.map((variant) => variant.sortOrder)).toEqual([0, 1, 2])
  })

  it('crée les nuances en lot depuis une liste séparée par des virgules', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable, Clair, Perle')

    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(3)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved).toHaveLength(9)
    const labels = [...new Set(saved.map((variant) => variant.optionLabel))]
    expect(labels.sort()).toEqual(['Clair', 'Perle', 'Sable'])
    // La première nuance a adopté les trois variantes existantes (ids conservés).
    expect(
      saved
        .filter((variant) => variant.optionLabel === 'Sable')
        .map((variant) => variant.id)
        .sort(),
    ).toEqual(['variant-160', 'variant-180', 'variant-90'])
    // Une variante par taille et par nuance.
    for (const sizeLabel of ['90×190', '160×190', '180×200']) {
      expect(saved.filter((variant) => variant.sizeLabel === sizeLabel)).toHaveLength(3)
    }
  })

  it('refuse une nuance en double (casse et espaces normalisés) sans rien créer', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')

    const card = colorCard('Beige')
    const input = within(card).getByLabelText('Nuance (français)')
    await user.type(input, ' sable ')
    await user.click(within(card).getByRole('button', { name: 'Ajouter une nuance' }))

    expect(within(card).getByRole('alert')).toHaveTextContent(
      'Cette nuance existe déjà dans cette couleur.',
    )
    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(1)
    expect(savedVariants(PRODUCT.id)).toHaveLength(3)
  })

  it('refuse une couleur en double', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    renderEditor(product)

    await addColor(user, 'Beige')
    await addColor(user, ' beige ')

    const form = document.querySelector('[data-editor-color-form]')
    if (!form) throw new Error('formulaire de couleur absent')
    expect(within(form as HTMLElement).getByRole('alert')).toHaveTextContent(
      'Cette couleur existe déjà.',
    )
    expect(document.querySelectorAll('[data-editor-color]')).toHaveLength(1)
  })

  it('garde exactement une taille étoilée après un changement de défaut', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')

    const sizeRows = [...document.querySelectorAll('[data-editor-size]')]
    expect(sizeRows).toHaveLength(3)
    const secondRow = sizeRows[1]
    if (!secondRow) throw new Error('ligne de taille absente')
    await user.click(
      within(secondRow as HTMLElement).getByRole('button', { name: 'Taille par défaut' }),
    )

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    const defaults = saved.filter((variant) => variant.isDefault)
    expect(defaults).toHaveLength(1)
    expect(defaults[0]?.sizeLabel).toBe('160×190')
  })

  it('désactive le retrait d’une nuance, d’une couleur ou d’une taille qui a un historique de stock', async () => {
    const user = userEvent.setup()
    const product = await seedNiva({ withStock: true })
    renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')

    const card = colorCard('Beige')
    expect(within(card).getByRole('button', { name: 'Retirer cette couleur' })).toBeDisabled()
    expect(within(card).getByText(/historique de stock/)).toBeInTheDocument()

    await user.click(shadeChip('Sable'))
    expect(screen.getByRole('button', { name: 'Retirer cette nuance' })).toBeDisabled()
    expect(screen.getAllByText(/historique de stock/).length).toBeGreaterThan(0)

    const sizeRows = [...document.querySelectorAll('[data-editor-size]')]
    const firstRow = sizeRows[0]
    if (!firstRow) throw new Error('ligne de taille absente')
    expect(within(firstRow as HTMLElement).getByRole('button', { name: /Retirer/ })).toBeDisabled()
  })

  it('applique le Mode de vente à toutes les variantes et garde les surcharges par taille', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')

    await user.click(screen.getByRole('button', { name: 'Sur commande' }))
    expect(screen.queryByText('Certaines tailles ont un autre mode.')).not.toBeInTheDocument()

    await user.click(shadeChip('Sable'))
    const panel = document.querySelector('div[data-editor-shade-open="true"]')
    if (!panel) throw new Error('panneau de nuance absent')
    const stockButtons = within(panel as HTMLElement).getAllByRole('button', { name: 'En stock' })
    const firstStockButton = stockButtons[0]
    if (!firstStockButton) throw new Error('bouton En stock absent')
    await user.click(firstStockButton)
    expect(screen.getAllByText('Certaines tailles ont un autre mode.').length).toBeGreaterThan(0)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved.find((variant) => variant.sizeLabel === '90×190')?.availability).toBe('stock')
    expect(saved.find((variant) => variant.sizeLabel === '160×190')?.availability).toBe('commande')
    expect(saved.find((variant) => variant.sizeLabel === '180×200')?.availability).toBe('commande')
  })

  it('enregistre le point de couleur choisi dans la palette', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    const card = colorCard('Beige')
    await user.click(within(card).getByLabelText('facultatif'))
    await user.click(within(card).getByRole('button', { name: '#D8C3A5' }))
    const input = within(card).getByLabelText('Nuance (français)')
    await user.type(input, 'Sable')
    await user.click(within(card).getByRole('button', { name: 'Ajouter une nuance' }))

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved).toHaveLength(3)
    expect(saved.every((variant) => variant.optionHex === '#D8C3A5')).toBe(true)
  })

  it('refuse un nom de nuance de plus de 24 caractères', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable aux reflets bleus du soir, Clair')

    const card = colorCard('Beige')
    expect(within(card).getByRole('alert')).toHaveTextContent(
      'Nom trop long (24 caractères maximum).',
    )
    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(0)
  })

  it('ajoute une taille : une variante par nuance, aux valeurs du formulaire', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')
    expect(document.querySelectorAll('[data-editor-size]')).toHaveLength(3)

    await user.type(screen.getByLabelText('Taille'), '200×200')
    await user.type(screen.getByLabelText('Prix de vente'), '68000')
    await user.type(screen.getByLabelText('Prix d’achat'), '45000')
    await user.click(screen.getByRole('button', { name: /Ajouter une taille/ }))
    expect(document.querySelectorAll('[data-editor-size]')).toHaveLength(4)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved).toHaveLength(4)
    expect(saved.find((variant) => variant.sizeLabel === '200×200')).toMatchObject({
      optionFamily: 'Beige',
      optionLabel: 'Sable',
      sellPriceDa: 68_000,
      costPriceDa: 45_000,
      availability: 'stock',
    })
    expect(saved.map((variant) => variant.id)).toEqual(
      expect.arrayContaining(['variant-160', 'variant-180', 'variant-90']),
    )
  })

  it('surcharge le prix d’une seule taille depuis le panneau de nuance', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')
    await user.click(shadeChip('Sable'))
    const panel = document.querySelector('div[data-editor-shade-open="true"]')
    if (!panel) throw new Error('panneau de nuance absent')
    const priceInput = within(panel as HTMLElement).getByLabelText('Prix de vente Sable 160×190')
    await user.clear(priceInput)
    await user.type(priceInput, '55000')

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved.find((variant) => variant.sizeLabel === '160×190')?.sellPriceDa).toBe(55_000)
    expect(saved.find((variant) => variant.sizeLabel === '90×190')?.sellPriceDa).toBe(38_000)
    expect(saved.find((variant) => variant.sizeLabel === '180×200')?.sellPriceDa).toBe(58_000)
  })

  it('reprend une couleur d’un autre modèle en copiant ses libellés, sans référence', async () => {
    const user = userEvent.setup()
    const sourceVariants: Variant[] = [
      {
        ...variant('source-sable', '90×190', 40_000, 26_000, 0),
        productId: SOURCE.id,
        optionFamily: 'Beige',
        optionFamilyAr: 'بيج',
        optionLabel: 'Sable',
        optionLabelAr: 'رملي',
        optionHex: '#D8C3A5',
      },
      {
        ...variant('source-clair', '90×190', 40_000, 26_000, 1),
        productId: SOURCE.id,
        isDefault: false,
        optionFamily: 'Beige',
        optionFamilyAr: 'بيج',
        optionLabel: 'Clair',
        optionLabelAr: 'فاتح',
        optionHex: '#F5F0E6',
      },
    ]
    await useAppStore.getState().saveProduct(SOURCE, sourceVariants)
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await user.click(screen.getByRole('button', { name: 'Reprendre une couleur' }))
    const row = document.querySelector('[data-editor-reuse-row="Beige"]')
    if (!row) throw new Error('ligne de reprise absente')
    await user.click(row as HTMLElement)

    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(2)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved).toHaveLength(6)
    for (const variant of saved) {
      expect(variant.optionFamily).toBe('Beige')
      expect(variant.optionFamilyAr).toBe('بيج')
    }
    // Les variantes existantes gardent leurs identifiants : la reprise adopte
    // la base de chaque taille pour la première nuance copiée.
    const ids = saved.map((variant) => variant.id)
    expect(new Set(ids).size).toBe(6)
    expect(ids).toEqual(expect.arrayContaining(['variant-160', 'variant-180', 'variant-90']))
    expect(saved.filter((variant) => variant.optionLabel === 'Sable')).toHaveLength(3)
    expect(saved.filter((variant) => variant.optionLabel === 'Clair')).toHaveLength(3)
    // La source n'a pas bougé : aucune référence partagée entre les modèles.
    expect(savedVariants(SOURCE.id)).toHaveLength(2)
  })

  it('laisse le chemin sans couleur inchangé (mêmes champs, mêmes valeurs enregistrées)', async () => {
    const user = userEvent.setup()
    const product = useAppStore.getState().products.find((item) => item.family === 'matelas')
    if (!product) throw new Error('catalogue de test incomplet')
    const before = savedVariants(product.id)
    expect(before.length).toBeGreaterThan(1)
    const onClose = renderEditor(product)

    // Le modèle sans couleur garde la section « Tailles et prix » et l'état vide.
    expect(screen.getByText('Tailles et prix')).toBeInTheDocument()
    expect(screen.getByText('Ce modèle se vend dans une seule couleur.')).toBeInTheDocument()
    expect(screen.queryByText('Mode de vente')).not.toBeInTheDocument()

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const after = savedVariants(product.id)
    expect(after.map((variant) => variant.id)).toEqual(before.map((variant) => variant.id))
    expect(
      after.map((variant) => [
        variant.sizeLabel,
        variant.sellPriceDa,
        variant.costPriceDa,
        variant.availability,
        variant.isDefault,
      ]),
    ).toEqual(
      before.map((variant) => [
        variant.sizeLabel,
        variant.sellPriceDa,
        variant.costPriceDa,
        variant.availability,
        variant.isDefault,
      ]),
    )
    // Aucune clé de couleur n'est fabriquée pour un modèle qui n'en a jamais eu.
    expect(after.every((variant) => !('optionFamily' in variant))).toBe(true)
  })

  it('attrape le refus du dépôt et laisse la feuille ouverte', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')

    const realSaveProduct = useAppStore.getState().saveProduct
    useAppStore.setState({
      saveProduct: vi.fn().mockRejectedValue(new Error('Nuance en double : Beige Sable')),
    })
    const toastSpy = vi.spyOn(toastManager, 'add')

    await save(user)

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: 'Cette nuance existe déjà dans cette couleur.',
        }),
      )
    })
    expect(onClose).not.toHaveBeenCalled()
    useAppStore.setState({ saveProduct: realSaveProduct })
  })

  it('annonce une seule fois que la première couleur reprend le stock compté', async () => {
    const user = userEvent.setup()
    const product = await seedNiva({ withStock: true })
    renderEditor(product)

    await addColor(user, 'Beige')

    // The notice is up while the sizes still have no colour: the operator is
    // about to attach the inventory he already counted (UX-SPEC §5.9).
    expect(
      screen.getByText(
        'Vos tailles actuelles gardent leur stock : la première couleur reprend les quantités déjà comptées.',
      ),
    ).toBeInTheDocument()

    await addShades(user, 'Beige', 'Sable')

    // All three sizes adopted the shade: there is no colourless variant left,
    // so the notice disappears instead of becoming wallpaper.
    expect(screen.queryByText(/Vos tailles actuelles gardent leur stock/)).toBeNull()
  })

  it('garde deux couleurs et huit nuances sans mur d’inputs', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable, Lin, Perle, Nuit')
    await addColor(user, 'Bleu')
    await addShades(user, 'Bleu', 'Sable, Lin, Perle, Nuit')

    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(8)
    // At rest each colour card holds only the two names and the quick-add line:
    // the 3 sizes × 2 prices only exist inside an open shade panel.
    for (const name of ['Beige', 'Bleu']) {
      const card = colorCard(name)
      expect(card.querySelectorAll('input').length).toBeLessThanOrEqual(4)
      expect(within(card).queryByDisplayValue('38000')).toBeNull()
    }
    // Exactly one shade panel can be open, and none is by default.
    expect(document.querySelectorAll('[data-editor-shade-open="true"]')).toHaveLength(0)
  })

  it('retire une nuance sans historique, et laisse les autres intactes', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable, Lin')
    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(2)

    // Sable adopted the three historical variants; Lin was created new. With no
    // stock movement anywhere, removing Sable is allowed and removes its rows.
    await user.click(shadeChip('Sable'))
    const remove = screen.getByRole('button', { name: 'Retirer cette nuance' })
    expect(remove).toBeEnabled()
    await user.click(remove)

    expect(document.querySelector('[data-editor-shade="Sable"]')).toBeNull()
    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(1)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants(PRODUCT.id)
    expect(saved).toHaveLength(3)
    expect(saved.every((variant) => variant.optionLabel === 'Lin')).toBe(true)
    // The adopted ids left with their shade: nothing was silently re-attached.
    expect(saved.map((variant) => variant.id)).not.toContain('variant-90')
  })

  it('enregistre les libellés arabes de la nuance et efface le point de couleur', async () => {
    const user = userEvent.setup()
    const product = await seedNiva()
    const onClose = renderEditor(product)

    await addColor(user, 'Beige', 'بيج')
    const card = colorCard('Beige')

    // Optional Arabic name + a dot for the first shade.
    await user.click(within(card).getByLabelText('facultatif'))
    await user.type(within(card).getByLabelText('Nuance (arabe)'), 'رملي')
    await user.click(within(card).getByRole('button', { name: '#D8C3A5' }))
    const input = within(card).getByLabelText('Nuance (français)')
    await user.type(input, 'Sable')
    await user.click(within(card).getByRole('button', { name: 'Ajouter une nuance' }))

    expect(within(card).getByText('رملي')).toBeInTheDocument()

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const sable = savedVariants(PRODUCT.id).find((variant) => variant.optionLabel === 'Sable')
    expect(sable).toMatchObject({
      optionFamily: 'Beige',
      optionFamilyAr: 'بيج',
      optionLabel: 'Sable',
      optionLabelAr: 'رملي',
      optionHex: '#D8C3A5',
    })

    // Now clear the dot on a second shade: `optionHex` stays a present key at
    // `null` (tri-state), so the removal reaches the cloud instead of vanishing.
    await user.click(shadeChip('Sable'))
    const panel = document.querySelector('div[data-editor-shade-open="true"]')
    if (!panel) throw new Error('panneau de nuance absent')
    await user.click(within(panel as HTMLElement).getByRole('button', { name: 'Aucun point' }))
    await save(user)

    // `onClose` was already called by the first save: wait for the store itself.
    await waitFor(() => {
      const cleared = savedVariants(PRODUCT.id).find((variant) => variant.optionLabel === 'Sable')
      expect(cleared?.optionHex).toBeNull()
    })
  })
})
