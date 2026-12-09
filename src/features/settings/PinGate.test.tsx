import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Numpad } from '@/components/controls'
import { clearPinVerifier, storePinVerifier } from '@/data/pin-verifier'
import { LockScreen } from '@/features/auth/LockScreen'
import { I18nProvider } from '@/i18n'
import { useAppStore } from '@/state/store'

import { PinGate } from './PinGate'

const PIN = '123456'
const WRONG_PIN = '654321'

function renderGate() {
  const onSuccess = vi.fn()
  const onClose = vi.fn()
  render(
    <I18nProvider language="fr">
      <PinGate onSuccess={onSuccess} onClose={onClose} />
    </I18nProvider>,
  )
  return { onSuccess, onClose }
}

/** Types the code on the rendered keypad, exactly like the operator does. */
function enterPin(pin: string) {
  for (const digit of pin) {
    fireEvent.click(screen.getByRole('button', { name: digit }))
  }
}

beforeEach(async () => {
  localStorage.clear()
  clearPinVerifier()
  // The admin gate is local-first: a device that already proved its code has
  // a verifier, so the store checks offline without any network.
  expect(await storePinVerifier(PIN)).toBe(true)
  useAppStore.setState({
    unlocked: false,
    adminUntil: null,
    lock: { attempts: 0, until: 0 },
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.documentElement.dir = 'ltr'
  clearPinVerifier()
})

describe('PinGate shared lockout', () => {
  it('uses the store lockout: pad disabled and countdown shown, then the right code opens the gate', async () => {
    vi.useFakeTimers()
    const until = Date.now() + 30_000
    useAppStore.setState({ lock: { attempts: 5, until } })

    const { onSuccess } = renderGate()

    // The keypad is locked by the shared lock, not by a local counter, and the
    // gate must not pretend the code was checked.
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Trop d’essais. Attendez 30 s.')
    expect(screen.queryByText('Code incorrect. Réessayez.')).not.toBeInTheDocument()

    // A tap on the locked pad is not an attempt: the store keeps its count and
    // nothing is sent to `unlockAdmin`.
    fireEvent.click(screen.getByRole('button', { name: '1' }))
    expect(useAppStore.getState().lock.attempts).toBe(5)

    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByRole('button', { name: '1' })).toBeEnabled()

    enterPin(PIN)
    await act(async () => {
      // The local verifier runs a real PBKDF2 derivation; wait for it while the
      // fake clock keeps the countdown from restarting anything.
      await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1), { timeout: 5_000 })
    })

    expect(useAppStore.getState().isAdmin()).toBe(true)
    expect(useAppStore.getState().lock).toEqual({ attempts: 0, until: 0 })
  })

  it('still shows the wrong-code message when the code is simply wrong', async () => {
    const { onSuccess } = renderGate()

    enterPin(WRONG_PIN)

    expect(await screen.findByText('Code incorrect. Réessayez.')).toBeInTheDocument()
    expect(onSuccess).not.toHaveBeenCalled()
    // The failure is counted once, by the store.
    expect(useAppStore.getState().lock.attempts).toBe(1)
    expect(useAppStore.getState().isAdmin()).toBe(false)
  })
})

describe('numeric keypad direction', () => {
  it('keeps the lock-screen keypad left-to-right inside the Arabic RTL screen', () => {
    document.documentElement.dir = 'rtl'

    render(
      <I18nProvider language="ar">
        <LockScreen />
      </I18nProvider>,
    )

    const one = screen.getByRole('button', { name: '1' })
    const three = screen.getByRole('button', { name: '3' })
    const grid = one.closest('[dir="ltr"]')

    expect(grid).not.toBeNull()
    expect(grid).toContainElement(three)
  })

  it('also isolates the amount numpad grid', () => {
    document.documentElement.dir = 'rtl'

    render(
      <I18nProvider language="ar">
        <Numpad onDigit={vi.fn()} onBackspace={vi.fn()} />
      </I18nProvider>,
    )

    expect(screen.getByRole('button', { name: '1' }).closest('[dir="ltr"]')).not.toBeNull()
  })
})
