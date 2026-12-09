import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { I18nProvider, translate } from '@/i18n'
import { useAppStore } from '@/state/store'

import { LockScreen } from './LockScreen'

beforeEach(() => {
  localStorage.clear()
  useAppStore.setState({
    unlocked: false,
    lock: { attempts: 0, until: 0 },
    adapterKind: 'supabase',
    authNotice: null,
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState({ authNotice: null })
})

function renderLock() {
  render(
    <I18nProvider language="fr">
      <LockScreen />
    </I18nProvider>,
  )
}

describe('LockScreen auth notices', () => {
  it('explains a network refusal instead of blaming the code', () => {
    useAppStore.setState({ authNotice: 'network' })
    renderLock()

    expect(screen.getByText(translate('fr', 'auth.needNetwork'))).toBeInTheDocument()
    expect(screen.queryByText(translate('fr', 'auth.wrong'))).not.toBeInTheDocument()
  })

  it('tells the operator the code was rotated elsewhere', () => {
    useAppStore.setState({ authNotice: 'changed' })
    renderLock()

    expect(screen.getByText(translate('fr', 'auth.changed'))).toBeInTheDocument()
  })

  it('shows nothing extra when there is no notice', () => {
    renderLock()

    expect(screen.queryByText(translate('fr', 'auth.needNetwork'))).not.toBeInTheDocument()
    expect(screen.queryByText(translate('fr', 'auth.changed'))).not.toBeInTheDocument()
  })
})
