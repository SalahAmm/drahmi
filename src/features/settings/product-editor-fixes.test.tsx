import 'fake-indexeddb/auto'

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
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
import { SettingsScreen } from './SettingsScreen'

// Le Drawer Base UI est un portail avec piège de focus et animations ; un
// passe-plat garde ces tests sur la machine à états de l'éditeur. Le vrai
// tiroir est couvert par la QA Playwright.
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

const ISO = '2026-01-01T00:00:00.000Z'

const PRODUCT: Product = {
  id: 'product-niva',
  nameFr: 'Niva',
  nameAr: 'نيفا',
  family: 'lits',
  emblem: 'lit',
  pinned: false,
  sortOrder: 0,
  createdAt: ISO,
  updatedAt: ISO,
}

type User = ReturnType<typeof userEvent.setup>

function variant(
  id: string,
  sizeLabel: string,
  sellPriceDa: number,
  sortOrder: number,
  patch: Partial<Variant> = {},
): Variant {
  return {
    id,
    productId: PRODUCT.id,
    sizeLabel,
    sellPriceDa,
    costPriceDa: sellPriceDa - 10_000,
    availability: 'stock',
    isDefault: sortOrder === 0,
    sortOrder,
    updatedAt: ISO,
    ...patch,
  }
}

/** Modèle sans couleur d'origine : deux tailles, `legacy-90` par défaut. */
function legacyVariants(): Variant[] {
  return [variant('legacy-90', '90×190', 38_000, 0), variant('legacy-160', '160×190', 48_000, 1)]
}

/** Modèle à deux couleurs : Beige/Sable et Bleu/Nuit sur les deux tailles. */
function coloredVariants(): Variant[] {
  const beige = { optionFamily: 'Beige', optionFamilyAr: 'بيج' }
  const blue = { optionFamily: 'Bleu', optionFamilyAr: 'أزرق' }
  const sable = { ...beige, optionLabel: 'Sable', optionLabelAr: 'رملي' }
  const nuit = { ...blue, optionLabel: 'Nuit', optionLabelAr: 'ليل' }
  return [
    variant('col-90-beige', '90×190', 38_000, 0, sable),
    variant('col-160-beige', '160×190', 48_000, 1, { ...sable, isDefault: false }),
    variant('col-90-bleu', '90×190', 38_000, 2, { ...nuit, isDefault: false }),
    variant('col-160-bleu', '160×190', 48_000, 3, { ...nuit, isDefault: false }),
  ]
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

async function seedProduct(
  variants: Variant[],
  { withStock = false }: { withStock?: boolean } = {},
): Promise<void> {
  await useAppStore.getState().saveProduct(PRODUCT, variants)
  if (withStock) {
    await useAppStore.getState().countStock({
      variantId: 'legacy-90',
      stockId: 'stock1',
      countedQty: 4,
    })
  }
}

function renderEditor(product: Product | null = PRODUCT) {
  const onClose = vi.fn()
  render(
    <I18nProvider language="fr">
      <ProductEditor open product={product} onClose={onClose} />
    </I18nProvider>,
  )
  return onClose
}

function savedVariants(productId = PRODUCT.id): Variant[] {
  return useAppStore
    .getState()
    .variants.filter((item) => item.productId === productId)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

async function addColor(user: User, nameFr: string, nameAr = ''): Promise<void> {
  await user.click(screen.getByRole('button', { name: /Ajouter une couleur/i }))
  const form = document.querySelector('[data-editor-color-form]')
  if (!form) throw new Error('formulaire de couleur absent')
  const scope = within(form as HTMLElement)
  await user.type(scope.getByLabelText('Nom de la couleur (français)'), nameFr)
  if (nameAr) await user.type(scope.getByLabelText('Nom de la couleur (arabe)'), nameAr)
  await user.click(scope.getByRole('button', { name: 'Ajouter' }))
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

function hasAlert(text: string): boolean {
  return screen.queryAllByRole('alert').some((node) => node.textContent?.includes(text) ?? false)
}

describe('P1-1 — un renommage de couleur sur un nom déjà pris est bloqué', () => {
  it('refuse un nom FR déjà pris (normalisé) et n’écrit rien', async () => {
    const user = userEvent.setup()
    await seedProduct(coloredVariants())
    const onClose = renderEditor()

    expect(document.querySelectorAll('[data-editor-color]')).toHaveLength(2)

    const bleu = colorCard('Bleu')
    const input = within(bleu).getByLabelText('Nom de la couleur (français)')
    await user.clear(input)
    await user.type(input, ' beige ')

    expect(hasAlert('Cette couleur existe déjà.')).toBe(true)
    // Les deux cartes restent distinctes : aucune fusion silencieuse.
    expect(document.querySelectorAll('[data-editor-color]')).toHaveLength(2)

    await save(user)

    expect(onClose).not.toHaveBeenCalled()
    const saved = savedVariants()
    expect(new Set(saved.map((item) => item.optionFamily))).toEqual(new Set(['Beige', 'Bleu']))
    expect(new Set(saved.map((item) => item.optionFamilyAr))).toEqual(new Set(['بيج', 'أزرق']))
  })

  it('refuse un nom arabe de famille déjà pris et n’écrit rien', async () => {
    const user = userEvent.setup()
    await seedProduct(coloredVariants())
    const onClose = renderEditor()

    const bleu = colorCard('Bleu')
    const input = within(bleu).getByLabelText('Nom de la couleur (arabe)')
    await user.clear(input)
    await user.type(input, 'بيج')

    expect(hasAlert('Cette couleur existe déjà.')).toBe(true)

    await save(user)

    expect(onClose).not.toHaveBeenCalled()
    const saved = savedVariants()
    expect(new Set(saved.map((item) => item.optionFamilyAr))).toEqual(new Set(['بيج', 'أزرق']))
  })

  it('refuse à la création une couleur dont le nom arabe existe déjà', async () => {
    const user = userEvent.setup()
    await seedProduct(coloredVariants())
    renderEditor()

    await addColor(user, 'Vert', 'بيج')

    const form = document.querySelector('[data-editor-color-form]')
    if (!form) throw new Error('formulaire de couleur absent')
    expect(within(form as HTMLElement).getByRole('alert')).toHaveTextContent(
      'Cette couleur existe déjà.',
    )
    expect(document.querySelectorAll('[data-editor-color]')).toHaveLength(2)
  })
})

describe('P1-2 — deux tailles identiques sont visibles et bloquent l’enregistrement', () => {
  it('affiche l’erreur sous la ligne legacy et n’enregistre rien', async () => {
    const user = userEvent.setup()
    await seedProduct([variant('legacy-90', '90×190', 38_000, 0)])
    const onClose = renderEditor()

    await user.click(screen.getByRole('button', { name: /Ajouter une taille/ }))
    const secondRow = screen.getByLabelText('Tailles et prix 2')
    await user.type(secondRow, '90 x 190')

    expect(hasAlert('Cette taille existe déjà.')).toBe(true)

    await save(user)

    expect(onClose).not.toHaveBeenCalled()
    expect(savedVariants()).toHaveLength(1)
  })
})

describe('P2-1 — retirer la dernière nuance garde une variante de base sans couleur', () => {
  it('conserve l’identifiant, le prix et le stock de chaque taille, champs à null', async () => {
    const user = userEvent.setup()
    await seedProduct([
      variant('legacy-90', '90×190', 38_000, 0),
      variant('legacy-160', '160×190', 48_000, 1),
      variant('legacy-180', '180×200', 58_000, 2),
    ])
    const onClose = renderEditor()

    await addColor(user, 'Beige', 'بيج')
    await addShades(user, 'Beige', 'Sable')
    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(1)

    await user.click(shadeChip('Sable'))
    await user.click(screen.getByRole('button', { name: 'Retirer cette nuance' }))

    expect(document.querySelectorAll('[data-editor-shade]')).toHaveLength(0)
    // Le brouillon n'est pas vide : il retombe sur le layout legacy.
    expect(screen.getByText('Tailles et prix')).toBeInTheDocument()
    expect(document.querySelectorAll('[data-editor-color]')).toHaveLength(0)

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants()
    expect(saved.map((item) => item.id).sort()).toEqual(['legacy-160', 'legacy-180', 'legacy-90'])
    for (const item of saved) {
      // Les cinq clés sont présentes à `null` : le retrait atteindra le cloud.
      expect('optionFamily' in item).toBe(true)
      expect(item.optionFamily).toBeNull()
      expect(item.optionFamilyAr).toBeNull()
      expect(item.optionLabel).toBeNull()
      expect(item.optionLabelAr).toBeNull()
      expect(item.optionHex).toBeNull()
    }
    expect(saved.find((item) => item.id === 'legacy-90')?.sellPriceDa).toBe(38_000)
    expect(saved.filter((item) => item.isDefault)).toHaveLength(1)
  })
})

describe('P2-2 — renommer la taille étoilée garde le défaut', () => {
  it('suit le renommage en mode Couleurs', async () => {
    const user = userEvent.setup()
    await seedProduct([
      variant('legacy-90', '90×190', 38_000, 0),
      variant('legacy-160', '160×190', 48_000, 1),
      variant('legacy-180', '180×200', 58_000, 2),
    ])
    const onClose = renderEditor()

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')

    const secondRow = document.querySelector('[data-editor-size="160×190"]')
    if (!secondRow) throw new Error('ligne de taille absente')
    await user.click(
      within(secondRow as HTMLElement).getByRole('button', { name: 'Taille par défaut' }),
    )

    const input = screen.getByLabelText('Taille 2')
    await user.clear(input)
    await user.type(input, '165×190')

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const defaults = savedVariants().filter((item) => item.isDefault)
    expect(defaults).toHaveLength(1)
    expect(defaults[0]?.sizeLabel).toBe('165×190')
  })

  it('suit le renommage en layout legacy', async () => {
    const user = userEvent.setup()
    await seedProduct([
      variant('legacy-90', '90×190', 38_000, 0, { isDefault: false }),
      variant('legacy-160', '160×190', 48_000, 1, { isDefault: true }),
      variant('legacy-180', '180×200', 58_000, 2, { isDefault: false }),
    ])
    const onClose = renderEditor()

    const input = screen.getByLabelText('Tailles et prix 2')
    await user.clear(input)
    await user.type(input, '165×190')

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const defaults = savedVariants().filter((item) => item.isDefault)
    expect(defaults).toHaveLength(1)
    expect(defaults[0]?.sizeLabel).toBe('165×190')
  })
})

describe('P2-3 — une variante arrivée après l’ouverture n’est pas supprimée', () => {
  it('la réécrit au lieu de pousser un delete', async () => {
    const user = userEvent.setup()
    await seedProduct(legacyVariants())
    const onClose = renderEditor()

    // Simule la lecture cloud/import qui remplace le catalogue pendant l'édition.
    const arrived = variant('arrived-200', '200×200', 68_000, 2)
    await act(async () => {
      useAppStore.setState({
        variants: [...useAppStore.getState().variants, arrived],
      })
    })

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    expect(savedVariants().map((item) => item.id)).toContain('arrived-200')
    const outbox = await getDb().then((db) => db.getAll('outbox'))
    expect(
      outbox.some(
        (item) =>
          item.entity === 'variant' && item.op === 'delete' && item.entityId === 'arrived-200',
      ),
    ).toBe(false)
  })
})

describe('P2-4 — la suppression du modèle respecte l’historique de stock', () => {
  it('désactive la suppression quand une variante a bougé du stock', async () => {
    await seedProduct(legacyVariants(), { withStock: true })
    renderEditor()

    expect(screen.getByRole('button', { name: 'Supprimer le modèle' })).toBeDisabled()
    expect(screen.getAllByText(/historique de stock/).length).toBeGreaterThan(0)
    expect(useAppStore.getState().products.some((item) => item.id === PRODUCT.id)).toBe(true)
  })

  it('supprime un modèle sans historique', async () => {
    const user = userEvent.setup()
    await seedProduct(legacyVariants())
    renderEditor()

    await user.click(screen.getByRole('button', { name: 'Supprimer le modèle' }))
    await user.click(screen.getByRole('button', { name: 'Supprimer' }))

    await waitFor(() => {
      expect(useAppStore.getState().products.some((item) => item.id === PRODUCT.id)).toBe(false)
    })
  })
})

describe('ADR 0014 — la nature par défaut se change même avec un historique', () => {
  it('applique la bascule du modèle à toutes les variantes, historique compris', async () => {
    const user = userEvent.setup()
    await seedProduct(
      [
        variant('legacy-90', '90×190', 38_000, 0),
        variant('legacy-160', '160×190', 48_000, 1),
        variant('legacy-180', '180×200', 58_000, 2),
      ],
      { withStock: true },
    )
    const onClose = renderEditor()

    await addColor(user, 'Beige', 'بيج')
    await addShades(user, 'Beige', 'Sable')

    await user.click(shadeChip('Sable'))
    const panel = document.querySelector('div[data-editor-shade-open="true"]')
    if (!panel) throw new Error('panneau de nuance absent')

    const lockedRow = panel.querySelector('[data-editor-shade-size="90×190"]')
    const freeRow = panel.querySelector('[data-editor-shade-size="160×190"]')
    if (!lockedRow || !freeRow) throw new Error('ligne de taille absente')
    // ADR 0014: the toggle sets the preselected default for future sales —
    // free even with stock history; past movements keep their own meaning.
    const lockedButtons = within(lockedRow as HTMLElement).getAllByRole('button', {
      name: /En stock|Sur commande/,
    })
    expect(lockedButtons.length).toBeGreaterThan(0)
    expect(lockedButtons.every((button) => !(button as HTMLButtonElement).disabled)).toBe(true)
    expect(
      within(freeRow as HTMLElement).getByRole('button', { name: 'Sur commande' }),
    ).toBeEnabled()

    const modeSection = document.querySelector('[data-editor-model-mode]')
    if (!modeSection) throw new Error('section Mode de vente absente')
    await user.click(
      within(modeSection as HTMLElement).getByRole('button', { name: 'Sur commande' }),
    )
    // The model toggle now applies to every variant: no exception remains.
    expect(screen.queryByText('Certaines tailles ont un autre mode.')).not.toBeInTheDocument()

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    const saved = savedVariants()
    expect(saved.find((item) => item.id === 'legacy-90')?.availability).toBe('commande')
    expect(saved.find((item) => item.id === 'legacy-160')?.availability).toBe('commande')
    expect(saved.find((item) => item.id === 'legacy-180')?.availability).toBe('commande')
  })

  it('laisse la nature modifiable en layout legacy pour une variante comptée (ADR 0014)', async () => {
    await seedProduct(legacyVariants(), { withStock: true })
    renderEditor()

    const row = screen.getByLabelText('Tailles et prix 1').closest('.rounded-xl')
    if (!row) throw new Error('ligne legacy absente')
    const natureButtons = within(row as HTMLElement).getAllByRole('button', {
      name: /En stock|Sur commande/,
    })
    expect(natureButtons.length).toBe(2)
    expect(natureButtons.every((button) => !(button as HTMLButtonElement).disabled)).toBe(true)
    // The deletion lock hint stays: the variant itself cannot be removed.
    expect(within(row as HTMLElement).getByText(/historique de stock/)).toBeInTheDocument()
  })

  it('écrit la nature du brouillon quand un rafraîchissement a divergé (ADR 0014)', async () => {
    const user = userEvent.setup()
    await seedProduct(legacyVariants(), { withStock: true })
    const onClose = renderEditor()

    // Le dépôt (stocké) dit « Sur Commande » ; le brouillon ouvert dit « En stock ».
    await act(async () => {
      useAppStore.setState({
        variants: useAppStore
          .getState()
          .variants.map((item) =>
            item.id === 'legacy-90' ? { ...item, availability: 'commande' } : item,
          ),
      })
      // A real refresh writes IndexedDB too. ADR 0014: the draft is the
      // operator's deliberate edit — saving writes the draft's default, and
      // past movements keep their own meaning regardless.
      const db = await getDb()
      const stored = await db.get('variants', 'legacy-90')
      if (stored) await db.put('variants', { ...stored, availability: 'commande' })
    })

    await save(user)
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    expect(savedVariants().find((item) => item.id === 'legacy-90')?.availability).toBe('stock')
  })
})

describe('P2-5 — le catalogue des Réglages compte les tailles distinctes', () => {
  it('affiche deux tailles pour deux tailles × deux nuances', async () => {
    await seedProduct(coloredVariants())
    useAppStore.setState({ adminUntil: Date.now() + 60_000 })

    render(
      <I18nProvider language="fr">
        <SettingsScreen onClose={vi.fn()} />
      </I18nProvider>,
    )

    // La ligne du catalogue est le seul bouton qui porte le nom **et** un prix.
    const nivaRow = (await screen.findAllByText('Niva'))
      .map((node) => node.closest('button'))
      .find((button) => button?.textContent?.trim().endsWith(' DA') ?? false)
    expect(nivaRow?.textContent).toContain('2 tailles')
    expect(nivaRow?.textContent).not.toContain('4 tailles')
  })
})

describe('retours et cibles tactiles', () => {
  it('mappe une panne inconnue sur son message, pas sur « nuance en double »', async () => {
    const user = userEvent.setup()
    await seedProduct(legacyVariants())
    const onClose = renderEditor()

    const realSaveProduct = useAppStore.getState().saveProduct
    useAppStore.setState({
      saveProduct: vi.fn().mockRejectedValue(new Error('Espace de stockage plein')),
    })
    const toastSpy = vi.spyOn(toastManager, 'add')

    await save(user)

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: 'Espace de stockage plein',
        }),
      )
    })
    expect(onClose).not.toHaveBeenCalled()
    useAppStore.setState({ saveProduct: realSaveProduct })
  })

  it('donne 44 px au bouton « Aucun point » et au libellé de taille', async () => {
    const user = userEvent.setup()
    await seedProduct(legacyVariants())
    renderEditor()

    await addColor(user, 'Beige')
    await addShades(user, 'Beige', 'Sable')
    const card = colorCard('Beige')
    await user.click(within(card).getByLabelText('facultatif'))
    expect(within(card).getByRole('button', { name: 'Aucun point' }).className).toContain('h-11')

    const sizeInput = screen.getByLabelText('Taille 1')
    expect(sizeInput.className).toContain('h-11')
  })
})
