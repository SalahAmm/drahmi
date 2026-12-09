import 'fake-indexeddb/auto'

import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { I18nProvider } from '@/i18n'
import { useLinkedShopStore } from '@/state/linked-shop'
import { useAppStore } from '@/state/store'

import { AppShell } from './AppShell'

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
  const tx = db.transaction(['products', 'variants', 'sales', 'lines', 'outbox'], 'readwrite')
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('variants').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('lines').clear(),
    tx.objectStore('outbox').clear(),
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
  it('keeps the three historical tabs and the settings gear for the owner', () => {
    renderShell()

    expect(screen.getByRole('button', { name: /Vendre/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Journal/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bilans/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Réglages' })).toBeInTheDocument()
  })

  it('adds « Boutique 2 » only when a link exists', () => {
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: 'Magasin 2' },
      discovered: true,
    })
    renderShell()

    expect(screen.getByRole('button', { name: /Boutique 2/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bilans/ })).toBeInTheDocument()
  })

  it('gives the vendeur his two tabs and no settings', () => {
    role.vendeur = true
    useLinkedShopStore.setState({
      link: { id: 'linked-shop', label: 'Boutique 2', shopName: null },
      discovered: true,
    })
    renderShell()

    expect(screen.getByRole('button', { name: /Vendre/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Mes ventes/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bilans/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Boutique 2/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Réglages' })).not.toBeInTheDocument()
  })
})
