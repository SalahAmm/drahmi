import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Numpad } from './controls'

describe('Numpad', () => {
  it('sends digits, thousands shortcut and backspace', async () => {
    const user = userEvent.setup()
    const onDigit = vi.fn()
    const onBackspace = vi.fn()

    render(<Numpad onDigit={onDigit} onBackspace={onBackspace} />)

    await user.click(screen.getByRole('button', { name: '3' }))
    await user.click(screen.getByRole('button', { name: '000' }))
    await user.click(screen.getByRole('button', { name: 'Effacer' }))

    expect(onDigit).toHaveBeenNthCalledWith(1, '3')
    expect(onDigit).toHaveBeenNthCalledWith(2, '000')
    expect(onBackspace).toHaveBeenCalledTimes(1)
  })
})
