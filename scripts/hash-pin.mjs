/**
 * Generate the ACCESS_CODE_HASH value for /api/verify-pin.
 * Usage: node scripts/hash-pin.mjs 123456
 */
import { pbkdf2Sync, randomBytes } from 'node:crypto'

const pin = process.argv[2]

if (!pin || !/^\d{6}$/.test(pin)) {
  console.error('Usage: node scripts/hash-pin.mjs <6 digits>')
  process.exit(1)
}

const iterations = 210_000
const salt = randomBytes(16)
const hash = pbkdf2Sync(pin, salt, iterations, 32, 'sha256')

console.log(`pbkdf2$sha256$${iterations}$${salt.toString('hex')}$${hash.toString('hex')}`)
