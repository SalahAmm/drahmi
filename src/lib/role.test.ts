import { afterEach, describe, expect, it, vi } from 'vitest'

import { appRole, isOwner, isVendeur } from './role'

describe('appRole', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defaults to the owner application', () => {
    expect(appRole()).toBe('owner')
    expect(isOwner()).toBe(true)
    expect(isVendeur()).toBe(false)
  })

  it('builds the vendeur application only for the exact value', () => {
    vi.stubEnv('VITE_ROLE', 'vendeur')
    expect(appRole()).toBe('vendeur')
    expect(isVendeur()).toBe(true)
    expect(isOwner()).toBe(false)
  })

  it('treats an unknown value as the owner: a typo never locks the shop', () => {
    vi.stubEnv('VITE_ROLE', 'employee')
    expect(appRole()).toBe('owner')
    vi.stubEnv('VITE_ROLE', 'Vendeur')
    expect(appRole()).toBe('owner')
  })
})
