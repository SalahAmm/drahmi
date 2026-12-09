import 'fake-indexeddb/auto'

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getDb } from '@/data/db'
import { loadSnapshot } from '@/data/repo'
import { DEFAULT_SETTINGS } from '@/data/seed'
import { formatDa } from '@/domain/money'
import { translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { SaleSheet } from './SaleSheet'

// The toast is the undo entry point: capture it instead of rendering it.
const toastAdd = vi.hoisted(() => vi.fn())
vi.mock('@/components/ui/toast', () => ({
  toastManager: { add: toastAdd },
}))

interface CapturedToast {
  title?: string
  type?: string
  actionProps?: { children?: unknown; onClick?: () => void }
}

/** The last toast shown, so a test can press its undo action. */
function lastToast(): CapturedToast {
  const calls = toastAdd.mock.calls
  return (calls[calls.length - 1]?.[0] ?? {}) as CapturedToast
}

// Base UI's drawer relies on a real layout engine. The free-sale sheet logic is
// what this suite covers, so the drawer becomes a pass-through container.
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

/**
 * Amount readouts are formatted with non-breaking spaces; Testing Library's
 * default normalizer collapses those to a plain space on the DOM side only, so
 * compare normalized strings instead of passing a raw string matcher.
 */
function exactDa(amountDa: number): (text: string) => boolean {
  const target = formatDa(amountDa).replace(/\s+/g, ' ')
  return (text) => text === target
}

type User = ReturnType<typeof userEvent.setup>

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

function resetStore(): void {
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
}

beforeEach(async () => {
  localStorage.clear()
  toastAdd.mockClear()
  await clearDatabase()
  resetStore()
})

afterEach(() => {
  cleanup()
})

function renderFreeSale() {
  const onClose = vi.fn()
  render(<SaleSheet open productId={null} custom onClose={onClose} lang="fr" />)
  return { onClose }
}

/**
 * Presses a numpad key, waiting for any other pad to finish its exit animation
 * so a key is never matched twice.
 */
async function pressKey(user: User, key: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: key })).toHaveLength(1)
  })
  await user.click(screen.getByRole('button', { name: key }))
}

/** Enters the 40 000 DA sale price on the pad that opens with the free sale. */
async function enterSalePrice(user: User): Promise<void> {
  await pressKey(user, '4')
  await pressKey(user, '000')
  await pressKey(user, '0')
}

async function confirmSale(user: User): Promise<void> {
  await user.click(screen.getByRole('button', { name: /VENDU/ }))
  await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))
}

describe('SaleSheet free sale', () => {
  it('saves a typed purchase price and the autre category snapshot', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFreeSale()

    await enterSalePrice(user)

    await user.click(screen.getByRole('button', { name: fr('sheet.otherAmount') }))
    await pressKey(user, '2')
    await pressKey(user, '7')
    await pressKey(user, '000')

    // The readout above the chips and the Fayda panel both follow the typed cost.
    expect(screen.getByText(exactDa(27_000))).toBeInTheDocument()
    expect(screen.getByText(/13\s*000/)).toBeInTheDocument()

    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines).toHaveLength(1)
    expect(snapshot.lines[0]?.costDa).toBe(27_000)
    expect(snapshot.lines[0]?.categoryId).toBe('autre')
    expect(snapshot.lines[0]?.unitPriceDa).toBe(40_000)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('saves a preset purchase price', async () => {
    const user = userEvent.setup()
    renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^20\s*000$/ }))

    expect(screen.getByText(exactDa(20_000))).toBeInTheDocument()

    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines[0]?.costDa).toBe(20_000)
    expect(snapshot.lines[0]?.categoryId).toBe('autre')
  })

  it('leaves the purchase price unknown with « Définir plus tard »', async () => {
    const user = userEvent.setup()
    renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^30\s*000$/ }))
    expect(screen.getByText(exactDa(30_000))).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: fr('sheet.costLater') }))

    // Once cleared, the readout says "À définir" and the Fayda panel keeps the
    // full pending-cost sentence.
    expect(screen.getByText(fr('settings.costToDefine'))).toBeInTheDocument()
    expect(screen.getAllByText(fr('sheet.costPending'))).toHaveLength(1)

    await confirmSale(user)

    const snapshot = await loadSnapshot()
    expect(snapshot.lines[0]?.costDa).toBeNull()
    expect(snapshot.lines[0]?.categoryId).toBe('autre')
  })
})

describe('SaleSheet undo after a sale', () => {
  it('voids a normal sale as a mistake, with no cash movement', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFreeSale()

    await enterSalePrice(user)
    await user.click(screen.getByRole('button', { name: /^20\s*000$/ }))
    await confirmSale(user)
    expect(onClose).toHaveBeenCalledTimes(1)

    const undo = lastToast().actionProps
    expect(undo).toBeDefined()
    await act(async () => {
      undo?.onClick?.()
    })

    await waitFor(async () => {
      const snapshot = await loadSnapshot()
      expect(snapshot.sales[0]?.cancelKind).toBe('mistake')
      // A data-entry correction, not a refund: the drawer keeps no movement.
      expect(snapshot.movements).toHaveLength(0)
    })
  })
})

describe('SaleSheet loss confirmation', () => {
  it('offers an explicit loss confirmation and ignores a simple CTA click', async () => {
    const user = userEvent.setup()
    const { onClose } = renderFreeSale()

    await enterSalePrice(user)
    // 40 000 DA sold for a 50 000 DA purchase price: a loss.
    await user.click(screen.getByRole('button', { name: /^50\s*000$/ }))

    // First tap arms the loss and opens the motif panel.
    await user.click(screen.getByRole('button', { name: /VENDU/ }))
    expect(await screen.findByText(fr('sheet.motif'))).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: fr('motif.destockage') }))

    const lossConfirm = document.querySelector('[data-loss-confirm]')
    expect(lossConfirm).not.toBeNull()
    expect((lossConfirm as HTMLButtonElement).disabled).toBe(false)

    // The pointer CTA still requires the 700 ms hold: a simple click does not
    // validate the sale.
    await user.click(screen.getByRole('button', { name: fr('sheet.holdToConfirm') }))
    expect(onClose).not.toHaveBeenCalled()
    expect(useAppStore.getState().sales).toHaveLength(0)

    // The explicit button is the keyboard/screen-reader path.
    await user.click(lossConfirm as Element)
    await waitFor(() => expect(useAppStore.getState().sales).toHaveLength(1))

    const snapshot = await loadSnapshot()
    expect(snapshot.sales[0]?.note).toBe('destockage')
    // A loss cannot be deleted: no undo action is offered, and no fake refund
    // movement is ever written.
    expect(lastToast().actionProps).toBeUndefined()
  })
})
