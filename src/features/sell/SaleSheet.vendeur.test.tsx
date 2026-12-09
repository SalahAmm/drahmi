import 'fake-indexeddb/auto'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

const role = vi.hoisted(() => ({ vendeur: true }))

vi.mock('@/lib/role', () => ({
  appRole: () => (role.vendeur ? 'vendeur' : 'owner'),
  isVendeur: () => role.vendeur,
  isOwner: () => !role.vendeur,
}))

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

const fr = (key: Parameters<typeof translate>[1]): string => translate('fr', key)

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
  ])
  await tx.done
}

beforeEach(async () => {
  localStorage.clear()
  await clearDatabase()
  useAppStore.setState({
    ready: true,
    loadError: null,
    settings: { ...DEFAULT_SETTINGS },
    products: [],
    variants: [],
    sales: [],
    lines: [],
    payments: [],
    movements: [],
    closings: [],
    outboxPending: 0,
    lastSyncedAt: null,
    syncError: null,
    unlocked: true,
    lock: { attempts: 0, until: 0 },
    adminUntil: null,
    adapterKind: 'local',
    syncing: false,
  })
})

afterEach(() => {
  cleanup()
})

async function pressKey(user: ReturnType<typeof userEvent.setup>, key: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: key })).toHaveLength(1)
  })
  await user.click(screen.getByRole('button', { name: key }))
}

async function enterSalePrice(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await pressKey(user, '4')
  await pressKey(user, '000')
  await pressKey(user, '0')
}

describe('SaleSheet for the linked shop', () => {
  it('shows no purchase price and no Fayda panel', async () => {
    const user = userEvent.setup()
    render(<SaleSheet open productId={null} custom onClose={vi.fn()} lang="fr" />)

    await enterSalePrice(user)

    expect(screen.queryByText(fr('sheet.margin'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.cost'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('settings.costPrice'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.costPending'))).not.toBeInTheDocument()
    expect(screen.queryByText(fr('sheet.costLater'))).not.toBeInTheDocument()
    // No preset cost chips either — the whole cost field is gone.
    expect(screen.queryByRole('button', { name: /^20\s*000$/ })).not.toBeInTheDocument()
  })

  it('saves the sale with no cost at all', async () => {
    const user = userEvent.setup()
    render(<SaleSheet open productId={null} custom onClose={vi.fn()} lang="fr" />)

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(1)
    expect(snapshot.lines[0]?.costDa).toBeNull()
    expect(snapshot.lines[0]?.unitPriceDa).toBe(40_000)
  })
})
