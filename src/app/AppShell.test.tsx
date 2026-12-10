import 'fake-indexeddb/auto'

import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { I18nProvider, translate } from '@/i18n'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { AppShell } from './AppShell'

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

const role = vi.hoisted(() => ({ vendeur: false }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

// Base UI's drawer relies on a real layout engine; the shell only needs it to
// be inert (the sale sheet is closed in these tests).
vi.mock('@/components/ui/drawer', () => {
  const PassThrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return {
    Drawer: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DrawerClose: PassThrough,
    DrawerFooter: PassThrough,
    DrawerHeader: PassThrough,
    DrawerPanel: PassThrough,
    DrawerPopup: PassThrough,
    DrawerTitle: PassThrough,
  }
})

async function clearDatabase(): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(
    ['products', 'variants', 'sales', 'lines', 'outbox', 'stockMovements', 'linkedStock'],
    'readwrite',
  )
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('stockMovements').clear(),
    tx.objectStore('linkedStock').clear(),
  ])
  await tx.done
}

beforeEach(async () => {
  role.vendeur = false
  useLinkedShopStore.setState({ link: null, snapshot: null, discovered: false })
  useAppStore.setState({
    ready: true,
    settings: { ...DEFAULT_SETTINGS },
    products: [],
    variants: [],
    sales: [],
    lines: [],
    payments: [],
    movements: [],
    closings: [],
    outboxPending: 0,
    unlocked: true,
    adapterKind: 'local',
    syncing: false,
  })
  await clearDatabase()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderShell() {
  render(
    <I18nProvider language="fr">
      <AppShell />
    </I18nProvider>,
  )
}

describe('AppShell roles', () => {
  /** The dock's tabs, in the order the operator reads them. */
  function dockLabels(): string[] {
    const nav = screen.getByRole('navigation', { name: fr('nav.label') })
    return within(nav)
      .getAllByRole('button')
      .map((button) => (button.textContent ?? '').trim())
  }

  it('keeps the historical tabs, adds Stock, and the settings gear for the owner', () => {
    renderShell()

    expect(screen.getByRole('button', { name: /Vendre/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Journal/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bilans/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Stock/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Réglages' })).toBeInTheDocument()
  })

  it('orders the owner dock Vendre, Journal, Bilans, Stock', () => {
    renderShell()

    // « Boutique 2 » only exists when a link exists, so Stock is last here.
    expect(dockLabels()).toEqual(['Vendre', 'Journal', 'Bilans', 'Stock'])
  })

  it('adds « Boutique 2 » after Stock only when a link exists', () => {
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: 'Magasin 2' },
      discovered: true,
    })
    renderShell()

    expect(screen.getByRole('button', { name: /Boutique 2/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bilans/ })).toBeInTheDocument()
    expect(dockLabels()).toEqual(['Vendre', 'Journal', 'Bilans', 'Stock', 'Boutique 2'])
  })

  it('gives the vendeur his two tabs and no settings, no stock', () => {
    role.vendeur = true
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      discovered: true,
    })
    renderShell()

    expect(screen.getByRole('button', { name: /Vendre/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Mes ventes/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bilans/ })).not.toBeInTheDocument()
    // The shared stock belongs to the owner: the employee never gets the tab.
    expect(screen.queryByRole('button', { name: /Stock/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Boutique 2/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Réglages' })).not.toBeInTheDocument()
    expect(dockLabels()).toEqual(['Vendre', 'Mes ventes'])
  })
})
