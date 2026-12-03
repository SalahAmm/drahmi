import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ErrorBoundary } from './ErrorBoundary'

function Boom(): never {
  throw new Error('test render failure')
}

describe('ErrorBoundary', () => {
  it('shows a recoverable fallback instead of a blank screen', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByText(/Quelque chose s’est mal passé/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Recharger/ })).toBeTruthy()
    consoleError.mockRestore()
  })
})
