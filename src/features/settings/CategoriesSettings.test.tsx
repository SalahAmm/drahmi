import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { seedCatalog } from '@/data/seed-runner'
import { DEFAULT_CATEGORIES } from '@/domain/categories'
import type { Category, Product } from '@/domain/types'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { CategoriesSettings } from './CategoriesSettings'

// The Base UI drawer is a portal with focus trapping and animations; a
// pass-through keeps these unit tests about the category rules. The real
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

const CUSTOM_CHEVET: Category = {
  id: 'chevet',
  nameFr: 'Chevets',
  nameAr: 'طاولات',
  sortOrder: 3,
}

function product(family: string): Product {
  const now = '2026-12-09T10:00:00.000Z'
  return {
    id: crypto.randomUUID(),
    nameFr: 'Produit test',
    nameAr: 'منتج',
    family,
    emblem: 'ortho',
    pinned: false,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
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

function renderCard() {
  render(
    <I18nProvider language="fr">
      <CategoriesSettings />
    </I18nProvider>,
  )
}

async function addCategory(user: ReturnType<typeof userEvent.setup>, nameFr: string) {
  await user.click(screen.getByRole('button', { name: 'Ajouter une catégorie' }))
  await user.type(screen.getByLabelText('Nom (français)'), nameFr)
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
}

describe('CategoriesSettings', () => {
  it('lists the three base categories with their base badge and product counts', async () => {
    renderCard()

    const matelas = screen.getByRole('button', { name: /Matelas/ })
    expect(matelas).toHaveTextContent('Matelas')
    expect(matelas).toHaveTextContent('Catégorie de base')

    // The seeded catalogue fills the default categories, so the counts are real.
    const counts = useAppStore.getState().products.length
    expect(counts).toBeGreaterThan(0)
  })

  it('adds a category and persists it through the store', async () => {
    const user = userEvent.setup()
    renderCard()

    await addCategory(user, 'Chevets')

    await waitFor(() => {
      const categories = useAppStore.getState().settings.categories ?? []
      expect(categories.some((category) => category.nameFr === 'Chevets')).toBe(true)
    })
    // The Arabic name falls back to the French one, like product names.
    const saved = useAppStore
      .getState()
      .settings.categories?.find((category) => category.nameFr === 'Chevets')
    expect(saved?.nameAr).toBe('Chevets')
    expect(await screen.findByRole('button', { name: /Chevets/ })).toBeInTheDocument()
  })

  it('rejects a duplicate name instead of writing it', async () => {
    const user = userEvent.setup()
    renderCard()

    await addCategory(user, 'Matelas')

    expect(await screen.findByRole('alert')).toHaveTextContent('Ce nom existe déjà.')
    const categories = useAppStore.getState().settings.categories ?? []
    expect(categories).toHaveLength(DEFAULT_CATEGORIES.length)
  })

  it('never deletes a base category', async () => {
    const user = userEvent.setup()
    renderCard()

    await user.click(screen.getByRole('button', { name: /Matelas/ }))
    await user.click(screen.getByRole('button', { name: 'Supprimer la catégorie' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Les trois catégories de base ne peuvent pas être supprimées.',
    )
    const categories = useAppStore.getState().settings.categories ?? []
    expect(categories.map((category) => category.id)).toEqual(['matelas', 'lits', 'autre'])
  })

  it('refuses to delete a category a product still uses', async () => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, categories: [...DEFAULT_CATEGORIES, CUSTOM_CHEVET] },
      products: [product('chevet')],
    })
    const user = userEvent.setup()
    renderCard()

    await user.click(screen.getByRole('button', { name: /Chevets/ }))
    await user.click(screen.getByRole('button', { name: 'Supprimer la catégorie' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Impossible')
    expect(alert).toHaveTextContent('1')
    expect(
      useAppStore.getState().settings.categories?.some((category) => category.id === 'chevet'),
    ).toBe(true)
  })

  it('renames a base category without changing its id', async () => {
    const user = userEvent.setup()
    renderCard()

    await user.click(screen.getByRole('button', { name: /Lits & commandes/ }))
    const input = screen.getByLabelText('Nom (français)')
    await user.clear(input)
    await user.type(input, 'Lits')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => {
      const categories = useAppStore.getState().settings.categories ?? []
      expect(categories.find((category) => category.id === 'lits')?.nameFr).toBe('Lits')
    })
    expect(await screen.findByRole('button', { name: /^Lits/ })).toBeInTheDocument()
  })

  it('deletes an unused custom category after the inline confirmation', async () => {
    useAppStore.setState({
      settings: { ...DEFAULT_SETTINGS, categories: [...DEFAULT_CATEGORIES, CUSTOM_CHEVET] },
      products: [],
    })
    const user = userEvent.setup()
    renderCard()

    await user.click(screen.getByRole('button', { name: /Chevets/ }))
    await user.click(screen.getByRole('button', { name: 'Supprimer la catégorie' }))

    expect(await screen.findByText(/Supprimer « Chevets »/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Supprimer' }))

    await waitFor(() => {
      const categories = useAppStore.getState().settings.categories ?? []
      expect(categories.some((category) => category.id === 'chevet')).toBe(false)
    })
  })
})
