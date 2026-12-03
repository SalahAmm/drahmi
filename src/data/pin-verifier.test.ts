import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearPinVerifier,
  hasPinVerifier,
  PIN_ITERATIONS,
  readPinVerifier,
  storePinVerifier,
  verifyPinLocally,
} from './pin-verifier'

const STORAGE_KEY = 'drahmi.pin.verifier.v1'
const PIN = '1234567'
const OTHER_PIN = '7654321'

describe('local PIN verifier', () => {
  beforeEach(() => {
    localStorage.clear()
    clearPinVerifier()
  })

  it('stores a versioned, salted PBKDF2 record and never the PIN itself', async () => {
    expect(await storePinVerifier(PIN)).toBe(true)
    expect(hasPinVerifier()).toBe(true)

    const record = readPinVerifier()
    expect(record?.version).toBe(1)
    expect(record?.algorithm).toBe('PBKDF2-SHA256')
    expect(record?.iterations).toBe(PIN_ITERATIONS)
    expect(record?.salt).toBeTruthy()
    expect(record?.hash).toHaveLength(44)
    expect(record?.salt).not.toBe(record?.hash)

    const stored = localStorage.getItem(STORAGE_KEY) ?? ''
    expect(stored).not.toContain(PIN)
    expect(stored).not.toContain(OTHER_PIN)
  })

  it('accepts the verified PIN and rejects any other code', async () => {
    await storePinVerifier(PIN)

    await expect(verifyPinLocally(PIN)).resolves.toBe(true)
    await expect(verifyPinLocally(OTHER_PIN)).resolves.toBe(false)
    await expect(verifyPinLocally('123456')).resolves.toBe(false)
    await expect(verifyPinLocally('abcdefg')).resolves.toBe(false)
    await expect(verifyPinLocally('')).resolves.toBe(false)
  })

  it('fails closed when no verifier was ever created', async () => {
    expect(hasPinVerifier()).toBe(false)
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)
  })

  it('rotates the salt and replaces the previous code', async () => {
    await storePinVerifier(PIN)
    const first = readPinVerifier()
    await storePinVerifier(OTHER_PIN)
    const second = readPinVerifier()

    expect(second?.salt).not.toBe(first?.salt)
    expect(second?.hash).not.toBe(first?.hash)
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)
    await expect(verifyPinLocally(OTHER_PIN)).resolves.toBe(true)
  })

  it('rejects tampered or malformed records', async () => {
    await storePinVerifier(PIN)
    const record = readPinVerifier()
    if (!record) throw new Error('verifier missing')
    const tamper = (patch: Record<string, unknown>) => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...record, ...patch }))
    }

    localStorage.setItem(STORAGE_KEY, '{not json')
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)

    tamper({ version: 2 })
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)

    tamper({ algorithm: 'SHA-1' })
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)

    // A downgraded iteration count would make brute force cheaper.
    tamper({ iterations: 1000 })
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)

    tamper({ hash: 'AAAA' })
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)

    tamper({ salt: 'AAAA' })
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)
  })

  it('never stores a verifier for a malformed code', async () => {
    expect(await storePinVerifier('123456')).toBe(false)
    expect(await storePinVerifier('abcdefg')).toBe(false)
    expect(hasPinVerifier()).toBe(false)
  })

  it('clears the verifier on demand', async () => {
    await storePinVerifier(PIN)
    expect(hasPinVerifier()).toBe(true)

    clearPinVerifier()

    expect(hasPinVerifier()).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    await expect(verifyPinLocally(PIN)).resolves.toBe(false)
  })
})
