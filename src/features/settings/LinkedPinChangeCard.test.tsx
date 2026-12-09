import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toastManager } from '@/components/ui/toast'
import { I18nProvider } from '@/i18n'
import { useLinkedShopStore } from '@/state/linked-shop'

const adapterMocks = vi.hoisted(() => ({
  changeLinkedPin:
    vi.fn<(currentPin: string, newPin: string) => Promise<{ ok: boolean; reason?: string }>>(),
}))

vi.mock('@/data/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/adapter')>()
  return {
    ...actual,
    adapter: {
      kind: 'supabase' as const,
      label: 'Supabase',
      verifyPin: vi.fn(),
      pushOutbox: vi.fn(),
      fetchAll: vi.fn(),
      changePin: vi.fn(),
      changeLinkedPin: adapterMocks.changeLinkedPin,
    },
  }
})

// Imported after the mock so the card's store action binds to the fake cloud.
import { LinkedPinChangeCard } from './SettingsScreen'

const TITLE = 'Code d’accès — Boutique 2'
const HINT = 'Changez le code de l’employé. Il se connecte une fois en ligne avec le nouveau code.'
const CURRENT_LABEL = 'Votre code actuel'
const NEW_LABEL = 'Nouveau code de l’employé'
const CONFIRM_LABEL = 'Confirmer le code employé'
const SAVE_LABEL = 'Enregistrer'
const ALREADY_EMPLOYEE = 'Ce code est déjà celui de l’employé.'
const MISMATCH = 'Les deux nouveaux codes ne correspondent pas.'

function renderCard() {
  return render(
    <I18nProvider language="fr">
      <LinkedPinChangeCard index={0} />
    </I18nProvider>,
  )
}

async function fillPins(values: { current: string; next: string; confirm: string }) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText(CURRENT_LABEL), values.current)
  await user.type(screen.getByLabelText(NEW_LABEL), values.next)
  await user.type(screen.getByLabelText(CONFIRM_LABEL), values.confirm)
  return user
}

beforeEach(() => {
  adapterMocks.changeLinkedPin.mockReset()
  adapterMocks.changeLinkedPin.mockResolvedValue({ ok: true })
  useLinkedShopStore.setState({
    link: { id: '22222222-2222-4222-8222-222222222222', label: '', shopName: null },
  })
})

afterEach(() => {
  cleanup()
  useLinkedShopStore.setState({ link: null, snapshot: null, discovered: false })
})

describe('LinkedPinChangeCard', () => {
  it('stays hidden when no shop is linked', () => {
    useLinkedShopStore.setState({ link: null })
    renderCard()

    expect(screen.queryByText(TITLE)).toBeNull()
  })

  it('renders the hint and three 6-digit fields once a shop is linked', async () => {
    renderCard()

    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(screen.getByText(HINT)).toBeInTheDocument()
    for (const label of [CURRENT_LABEL, NEW_LABEL, CONFIRM_LABEL]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument()
    }

    const save = screen.getByRole('button', { name: SAVE_LABEL })
    // Comfortable touch target and initially disabled.
    expect(save).toHaveClass('h-11')
    expect(save).toBeDisabled()

    await fillPins({ current: '123456', next: '654321', confirm: '654321' })
    expect(save).toBeEnabled()
  })

  it('refuses a confirmation that differs, without calling the cloud', async () => {
    renderCard()
    const user = await fillPins({ current: '123456', next: '654321', confirm: '111111' })

    await user.click(screen.getByRole('button', { name: SAVE_LABEL }))

    expect(await screen.findByRole('alert')).toHaveTextContent(MISMATCH)
    expect(adapterMocks.changeLinkedPin).not.toHaveBeenCalled()
  })

  it('refuses the owner code as the employee code locally', async () => {
    renderCard()
    const user = await fillPins({ current: '123456', next: '123456', confirm: '123456' })

    await user.click(screen.getByRole('button', { name: SAVE_LABEL }))

    expect(await screen.findByRole('alert')).toHaveTextContent(ALREADY_EMPLOYEE)
    expect(adapterMocks.changeLinkedPin).not.toHaveBeenCalled()
  })

  it('toasts and clears the fields when the server accepts the change', async () => {
    const add = vi.spyOn(toastManager, 'add')
    renderCard()
    const user = await fillPins({ current: '123456', next: '654321', confirm: '654321' })

    await user.click(screen.getByRole('button', { name: SAVE_LABEL }))

    await waitFor(() => {
      expect(add).toHaveBeenCalledWith({ title: 'Code de la boutique 2 changé.', type: 'success' })
    })
    expect(adapterMocks.changeLinkedPin).toHaveBeenCalledWith('123456', '654321')
    expect(screen.getByLabelText(CURRENT_LABEL)).toHaveValue('')
    expect(screen.getByLabelText(NEW_LABEL)).toHaveValue('')
    expect(screen.getByLabelText(CONFIRM_LABEL)).toHaveValue('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('maps every server refusal to its message', async () => {
    const cases: [string, string][] = [
      ['invalid_code', 'Code actuel incorrect.'],
      ['invalid_new_code', 'Choisissez un code moins simple.'],
      ['unchanged', ALREADY_EMPLOYEE],
      ['rate_limited', 'Trop d’essais. Patientez une minute.'],
      ['offline', 'Connexion requise pour changer le code.'],
      ['no_linked_shop', 'Aucune boutique liée à ce compte.'],
      ['server_error', 'Impossible de changer le code.'],
      ['cloud_required', 'Impossible de changer le code.'],
    ]
    renderCard()
    const user = await fillPins({ current: '123456', next: '654321', confirm: '654321' })
    const save = screen.getByRole('button', { name: SAVE_LABEL })

    for (const [reason, message] of cases) {
      adapterMocks.changeLinkedPin.mockResolvedValueOnce({ ok: false, reason })
      await user.click(save)
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(message)
      })
    }
    expect(adapterMocks.changeLinkedPin).toHaveBeenCalledTimes(cases.length)
  })
})
