/**
 * Local PIN verifier — the only way to unlock the app while the cloud is
 * unreachable.
 *
 * After a successful ONLINE unlock, `storePinVerifier` derives a salted
 * PBKDF2-SHA256 hash of the 6-digit shop code (210 000 iterations, the same
 * work factor as the server's ACCESS_CODE_HASH) and keeps it in localStorage.
 * When the network fails, `verifyPinLocally` compares the entered code against
 * that hash in constant time.
 *
 * Threat model: the verifier must never make a wrong PIN work, must not store
 * the PIN itself, and must fail closed — no record, malformed record, or
 * missing Web Crypto means "wrong PIN". The store is responsible for creating
 * the record only after the cloud confirmed the code, and for applying the
 * usual lockout on every failed local attempt.
 */

const STORAGE_KEY = 'drahmi.pin.verifier.v1'
const VERIFIER_VERSION = 1
const ALGORITHM = 'PBKDF2-SHA256'
const SALT_BYTES = 16
const HASH_BYTES = 32
const PIN_PATTERN = /^\d{6}$/

/** Work factor shared with `api/verify-pin.ts` (pbkdf2$sha256$210000$…). */
export const PIN_ITERATIONS = 210_000

export interface PinVerifierRecord {
  version: 1
  algorithm: 'PBKDF2-SHA256'
  iterations: number
  /** Base64-encoded random salt. */
  salt: string
  /** Base64-encoded PBKDF2-SHA256 output. */
  hash: string
  createdAt: string
}

export class PinCryptoUnavailableError extends Error {
  constructor() {
    super('Web Crypto PBKDF2 indisponible sur cet appareil')
    this.name = 'PinCryptoUnavailableError'
  }
}

function subtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new PinCryptoUnavailableError()
  return subtle
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  } catch {
    return null
  }
}

function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return difference === 0
}

async function derivePinHash(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = subtleCrypto()
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    HASH_BYTES * 8,
  )
  return new Uint8Array(bits)
}

/**
 * Reads and validates the stored verifier. Any unexpected version, algorithm,
 * iteration count or truncated material is treated as "no verifier" so a
 * tampered localStorage entry can never weaken the offline check.
 */
export function readPinVerifier(): PinVerifierRecord | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PinVerifierRecord>
    if (parsed.version !== VERIFIER_VERSION) return null
    if (parsed.algorithm !== ALGORITHM) return null
    if (parsed.iterations !== PIN_ITERATIONS) return null
    if (typeof parsed.salt !== 'string' || typeof parsed.hash !== 'string') return null
    const salt = base64ToBytes(parsed.salt)
    const hash = base64ToBytes(parsed.hash)
    if (!salt || salt.length !== SALT_BYTES) return null
    if (!hash || hash.length !== HASH_BYTES) return null
    return {
      version: VERIFIER_VERSION,
      algorithm: ALGORITHM,
      iterations: PIN_ITERATIONS,
      salt: parsed.salt,
      hash: parsed.hash,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
    }
  } catch {
    return null
  }
}

export function hasPinVerifier(): boolean {
  return readPinVerifier() !== null
}

/**
 * Creates (or replaces) the verifier with a fresh salt. Call only after the
 * cloud accepted the PIN: this is what makes offline unlock possible, and it
 * must never be fed an unverified code.
 *
 * Returns false when the PIN has the wrong shape, Web Crypto is unavailable or
 * localStorage is locked down.
 */
export async function storePinVerifier(pin: string): Promise<boolean> {
  if (!PIN_PATTERN.test(pin)) return false
  try {
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES))
    const hash = await derivePinHash(pin, salt, PIN_ITERATIONS)
    const record: PinVerifierRecord = {
      version: VERIFIER_VERSION,
      algorithm: ALGORITHM,
      iterations: PIN_ITERATIONS,
      salt: bytesToBase64(salt),
      hash: bytesToBase64(hash),
      createdAt: new Date().toISOString(),
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record))
    return true
  } catch {
    return false
  }
}

/** Constant-time check of an entered PIN against the stored verifier. */
export async function verifyPinLocally(pin: string): Promise<boolean> {
  if (!PIN_PATTERN.test(pin)) return false
  const record = readPinVerifier()
  if (!record) return false
  const salt = base64ToBytes(record.salt)
  const expected = base64ToBytes(record.hash)
  if (!salt || !expected) return false
  try {
    const actual = await derivePinHash(pin, salt, record.iterations)
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/** Drops the offline verifier: the next unlock must succeed online. */
export function clearPinVerifier(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage unavailable: nothing to clear.
  }
}
