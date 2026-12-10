import 'fake-indexeddb/auto'

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { seedCatalog } from '@/data/seed-runner'
import type { Product } from '@/domain/types'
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

function renderEditor(product: Product | null = null) {
  const onClose = vi.fn()
  render(
    <I18nProvider language="fr">
      <ProductEditor open product={product} onClose={onClose} />
    </I18nProvider>,
  )
  return onClose
}

function savedProduct(nameFr: string): Product | undefined {
  return useAppStore.getState().products.find((product) => product.nameFr === nameFr)
}

async function saveNewProduct(user: ReturnType<typeof userEvent.setup>, nameFr: string) {
  await user.type(screen.getByLabelText('Nom (français)'), nameFr)
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await waitFor(() => {
    expect(savedProduct(nameFr)).toBeDefined()
  })
  return savedProduct(nameFr)
}

describe('ProductEditor categories', () => {
  it('saves a new product in the chosen category', async () => {
    const user = userEvent.setup()
    renderEditor()

    await user.click(screen.getByRole('button', { name: 'Autres' }))
    const saved = await saveNewProduct(user, 'Matelas test')

    expect(saved?.family).toBe('autre')
    expect(saved?.emblem).toBe('surMesure')
  })

  it('keeps the chosen category when the store refreshes its variants', async () => {
    const user = userEvent.setup()
    renderEditor()

    await user.click(screen.getByRole('button', { name: 'Autres' }))
    expect(screen.getByRole('button', { name: 'Autres' })).toHaveAttribute('aria-pressed', 'true')

    // A catalogue sync/pull replaces the variants array: the old effect used to
    // re-run and silently put the editor back on the first category.
    await act(async () => {
      await useAppStore.getState().refresh()
    })

    expect(screen.getByRole('button', { name: 'Autres' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Nom (français)')).toHaveValue('')
  })

  it('follows the category with a default emblem until the operator picks one', async () => {
    const user = userEvent.setup()
    renderEditor()

    await user.click(screen.getByRole('button', { name: 'Autres' }))
    expect(screen.getByRole('button', { name: 'Sur mesure' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('keeps a manually picked emblem when the category changes', async () => {
    const user = userEvent.setup()
    renderEditor()

    await user.click(screen.getByRole('button', { name: 'Lit' }))
    await user.click(screen.getByRole('button', { name: 'Autres' }))
    const saved = await saveNewProduct(user, 'Lit test')

    expect(saved?.family).toBe('autre')
    expect(saved?.emblem).toBe('lit')
  })

  it('opens an existing product on its stored category and name', async () => {
    const seeded = useAppStore.getState().products.find((product) => product.family === 'lits')
    if (!seeded) throw new Error('catalogue de test incomplet')
    renderEditor(seeded)

    expect(screen.getByRole('button', { name: 'Lits & commandes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByLabelText('Nom (français)')).toHaveValue(seeded.nameFr)
  })
})
