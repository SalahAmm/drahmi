/**
 * Shared server-side primitives for the Drahmi PIN endpoints.
 *
 * Used by:
 *   - api/verify-pin.ts (unlock: verify the PIN, then return a Supabase session)
 *   - api/change-pin.ts (Settings: verify the current PIN, store a new one)
 *
 * Everything here runs on the Vercel Edge runtime with the service role key.
 * The module never logs anything: no PIN, no hash, no IP, no key.
 *
 * Hash format (same as the historical ACCESS_CODE_HASH value):
 *   pbkdf2$sha256$210000$<saltHex>$<hashHex>
 *
 * Credential precedence (single source of truth: `resolvePinHash`):
 *   1. the row in public.shop_credentials (migration 004) wins;
 *   2. ACCESS_CODE_HASH is only a bootstrap value when no row exists;
 *   3. a PostgREST failure throws PinStoreError and callers answer 503 — the
 *      environment hash is NEVER used as a fallback after a database error.
 *
 * Rate limiting reuses the durable public.pin_attempts RPCs of migration 002:
 * only a salted SHA-256 of the client IP is ever sent to Postgres.
 */

export const PIN_PATTERN = /^\d{6}$/
export const PIN_ITERATIONS = 210_000
export const MAX_BODY_BYTES = 1024
export const STORE_TIMEOUT_MS = 2_000
export const RPC_TIMEOUT_MS = 2_000

// Durable limiter rule: 6 failures / 60 s -> 60 s block; 10 in a 15-min
// streak -> 5 min (enforced inside the SQL functions of migration 002).
const MAX_ATTEMPTS = 6
const WINDOW_MS = 60_000
const COOLDOWN_MS = 60_000

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

// Easy-to-guess PINs refused by /api/change-pin: every digit identical, or a
// cyclic consecutive run (ascending or descending).
const SEQUENTIAL_PINS = new Set([
  '012345',
  '123456',
  '234567',
  '345678',
  '456789',
  '567890',
  '678901',
  '789012',
  '890123',
  '901234',
])

interface Attempt {
  count: number
  windowStart: number
  blockedUntil: number
}

export interface RateDecision {
  allowed: boolean
  retryAfter: number
}

export interface PinHashSource {
  hash: string
  source: 'database' | 'environment'
}

type RateRpcName = 'pin_rate_check' | 'pin_rate_failure' | 'pin_rate_success'

interface BodyTooLarge {
  reason: 'too_large'
}

export type JsonBodyResult =
  { ok: true; value: Record<string, unknown> } | { ok: false; reason: 'invalid' | 'too_large' }

interface ServiceConfig {
  url: string
  serviceKey: string
}

const attempts = new Map<string, Attempt>()
const encoder = new TextEncoder()

// Random per-instance salt used only when ACCESS_CODE_HASH is missing (the PIN
// cannot be verified from the environment in that state; this keeps raw IPs
// out of memory).
let fallbackIpSalt: string | null = null

// ---------------------------------------------------------------------------
// Encoding helpers
// ---------------------------------------------------------------------------
export function toHex(bytes: Uint8Array): string {
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return hex
}

function sha256Hex(value: string): Promise<string> {
  return crypto.subtle.digest('SHA-256', encoder.encode(value)).then((digest) => {
    return toHex(new Uint8Array(digest))
  })
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

// ---------------------------------------------------------------------------
// PIN format, hashing and constant-time verification
// ---------------------------------------------------------------------------

// `\d` is ASCII-only without the `u` flag; length is checked separately so
// "123456\n" (where `$` would match before the newline) never reaches PBKDF2.
export function isSixDigitPin(value: unknown): value is string {
  return typeof value === 'string' && value.length === 6 && PIN_PATTERN.test(value)
}

export function isWeakPin(pin: string): boolean {
  if (!isSixDigitPin(pin)) return true
  if (/^(\d)\1{5}$/.test(pin)) return true
  if (SEQUENTIAL_PINS.has(pin)) return true
  const reversed = pin.split('').reverse().join('')
  return SEQUENTIAL_PINS.has(reversed)
}

async function derivePinBits(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
}

/**
 * Hash a 6-digit PIN with a fresh random 16-byte salt. The output has the
 * exact `pbkdf2$sha256$210000$salt$hash` shape the verifier accepts.
 */
export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const bits = await derivePinBits(pin, salt, PIN_ITERATIONS)
  return `pbkdf2$sha256$${PIN_ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`
}

/**
 * Compare a 6-digit PIN with a stored `pbkdf2$sha256$iterations$salt$hash`
 * value in constant time. Malformed stored values return false instead of
 * throwing (a typo in the env or a corrupted row must not become a 500 or a
 * bypass).
 */
export async function verifyCode(pin: string, stored: string): Promise<boolean> {
  if (!isSixDigitPin(pin)) return false

  const parts = stored.split('$')
  if (parts.length !== 5) return false
  const scheme = parts[0]
  const hashName = parts[1]
  const iterationsRaw = parts[2]
  const saltHex = parts[3]
  const expectedHex = parts[4]
  if (scheme !== 'pbkdf2' || hashName !== 'sha256' || !iterationsRaw || !saltHex || !expectedHex) {
    return false
  }

  const iterations = Number.parseInt(iterationsRaw, 10)
  // Bound the work factor so a malformed stored value cannot stall the function.
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10_000_000) return false

  const salt = hexToBytes(saltHex)
  const expected = hexToBytes(expectedHex)
  if (!salt || !expected || expected.length !== 32) return false

  try {
    const actual = new Uint8Array(await derivePinBits(pin, salt, iterations))
    if (actual.length !== expected.length) return false
    let difference = 0
    for (let index = 0; index < actual.length; index += 1) {
      difference |= (actual[index] ?? 0) ^ (expected[index] ?? 0)
    }
    return difference === 0
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Client IP: one-way salted identifier, never the raw address
// ---------------------------------------------------------------------------

/**
 * One-way client-IP identifier. ACCESS_CODE_HASH acts as the secret salt, so
 * an attacker cannot precompute hashes for the IPv4 space without the server
 * secret. Never call this with the PIN; the PIN is PBKDF2-only.
 */
export function hashIp(ip: string, secret: string): Promise<string> {
  return sha256Hex(`drahmi.verify-pin.ip.v1:${secret}:${ip}`)
}

export function ipHashSecret(): string {
  const configured = process.env.ACCESS_CODE_HASH
  if (configured) return configured
  if (!fallbackIpSalt) fallbackIpSalt = toHex(crypto.getRandomValues(new Uint8Array(32)))
  return fallbackIpSalt
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  const first = forwarded?.split(',')[0]?.trim()
  if (first) return first
  return request.headers.get('x-real-ip')?.trim() || 'unknown'
}

// ---------------------------------------------------------------------------
// Durable rate limiter (PostgREST + service role, migration 002)
// ---------------------------------------------------------------------------
function serviceConfig(): ServiceConfig | null {
  const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  if (!url || !serviceKey) return null
  return { url, serviceKey }
}

function rateLimitConfig(): ServiceConfig | null {
  const config = serviceConfig()
  // Without a stable ACCESS_CODE_HASH the salted IP hash would change on every
  // cold start, so the durable ledger cannot work: use the memory fallback.
  if (!config || !process.env.ACCESS_CODE_HASH) return null
  return config
}

export function pinStoreConfigured(): boolean {
  return serviceConfig() !== null
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRateDecision(value: unknown): RateDecision | null {
  if (!isRecord(value) || typeof value.allowed !== 'boolean') return null
  const raw = value.retry_after
  const retryAfter =
    typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.ceil(raw)) : 0
  return { allowed: value.allowed, retryAfter }
}

async function callRateRpc(name: RateRpcName, ipHash: string): Promise<RateDecision | null> {
  const config = rateLimitConfig()
  if (!config) return null

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS)
  try {
    const response = await fetch(`${config.url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: config.serviceKey,
        authorization: `Bearer ${config.serviceKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ p_ip_hash: ipHash }),
      signal: controller.signal,
    })
    if (!response.ok) return null
    return parseRateDecision(await response.json())
  } catch {
    // Never let a rate-limit outage block the single operator out.
    return null
  } finally {
    clearTimeout(timeout)
  }
}

// ---------------------------------------------------------------------------
// In-memory fallback (same rule as the durable RPCs: 6 failures / 60 s)
// ---------------------------------------------------------------------------
function memoryRateLimited(key: string): boolean {
  const now = Date.now()
  const current = attempts.get(key)
  if (!current) return false
  if (current.blockedUntil > now) return true
  if (now - current.windowStart > WINDOW_MS) {
    attempts.delete(key)
    return false
  }
  return current.count >= MAX_ATTEMPTS
}

function memoryRetryAfter(key: string): number {
  const current = attempts.get(key)
  const remaining = current ? current.blockedUntil - Date.now() : 0
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0
}

function memoryRegisterFailure(key: string): void {
  const now = Date.now()
  const current = attempts.get(key)
  if (!current || now - current.windowStart > WINDOW_MS) {
    attempts.set(key, { count: 1, windowStart: now, blockedUntil: 0 })
    return
  }
  current.count += 1
  if (current.count >= MAX_ATTEMPTS) current.blockedUntil = now + COOLDOWN_MS
}

function memoryClear(key: string): void {
  attempts.delete(key)
}

/**
 * Atomically counts the attempt BEFORE the expensive PBKDF2 work. Concurrent
 * requests therefore serialize on the Postgres row: at most six guesses get a
 * PBKDF2 call per window, not six per request that reached the check.
 * The returned decision says whether this request may proceed; success clears
 * the counter through `clearFailures`.
 */
export async function consumeAttempt(ipHash: string): Promise<RateDecision> {
  const durable = await callRateRpc('pin_rate_failure', ipHash)
  if (durable) return durable
  memoryRegisterFailure(ipHash)
  if (memoryRateLimited(ipHash)) {
    return { allowed: false, retryAfter: Math.max(1, memoryRetryAfter(ipHash)) }
  }
  return { allowed: true, retryAfter: 0 }
}

export async function clearFailures(ipHash: string): Promise<void> {
  await callRateRpc('pin_rate_success', ipHash)
  memoryClear(ipHash)
}

// ---------------------------------------------------------------------------
// Credential store: public.shop_credentials (migration 004), service role only
// ---------------------------------------------------------------------------

/** Thrown when the credential store cannot answer. Callers must answer 503. */
export class PinStoreError extends Error {
  constructor() {
    super('pin_store_unavailable')
    this.name = 'PinStoreError'
  }
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), STORE_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

function serviceHeaders(config: ServiceConfig): Record<string, string> {
  return {
    apikey: config.serviceKey,
    authorization: `Bearer ${config.serviceKey}`,
    accept: 'application/json',
  }
}

/**
 * Read the stored hash for a shop email. Returns null when no credential row
 * exists yet (bootstrap state) and throws PinStoreError when the database
 * cannot be reached or answers garbage — never a silent fallback.
 */
export async function readPinCredential(shopEmail: string): Promise<string | null> {
  const config = serviceConfig()
  const email = (shopEmail ?? '').trim()
  if (!config || !email) throw new PinStoreError()

  const url =
    `${config.url}/rest/v1/shop_credentials` +
    `?select=pin_hash&shop_email=eq.${encodeURIComponent(email)}&limit=1`
  const response = await fetchWithTimeout(url, {
    method: 'GET',
    headers: serviceHeaders(config),
    cache: 'no-store',
  })
  if (!response || !response.ok) throw new PinStoreError()

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new PinStoreError()
  }
  if (!Array.isArray(payload)) throw new PinStoreError()
  if (payload.length === 0) return null

  const row: unknown = payload[0]
  const hash = isRecord(row) ? row.pin_hash : undefined
  if (typeof hash !== 'string' || hash.length === 0) throw new PinStoreError()
  return hash
}

/**
 * Upsert the hash for a shop email with the service role. PostgREST's
 * `resolution=merge-duplicates` makes this an insert-or-update on the primary
 * key (`shop_email`), and `updated_at` records the change time.
 */
export async function writePinCredential(shopEmail: string, pinHash: string): Promise<void> {
  const config = serviceConfig()
  const email = (shopEmail ?? '').trim()
  if (!config || !email) throw new PinStoreError()

  const response = await fetchWithTimeout(
    `${config.url}/rest/v1/shop_credentials?on_conflict=shop_email`,
    {
      method: 'POST',
      headers: {
        ...serviceHeaders(config),
        'content-type': 'application/json',
        prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([
        { shop_email: email, pin_hash: pinHash, updated_at: new Date().toISOString() },
      ]),
    },
  )
  if (!response || !response.ok) throw new PinStoreError()
}

/**
 * Resolve the hash to verify a PIN against: the database row wins, the
 * environment hash is only a bootstrap value when no row exists. Returns null
 * when neither is configured. Throws PinStoreError on a database failure.
 */
export async function resolvePinHash(
  shopEmail: string | null | undefined,
): Promise<PinHashSource | null> {
  const envHash = (process.env.ACCESS_CODE_HASH ?? '').trim()
  const email = (shopEmail ?? '').trim()

  if (pinStoreConfigured() && email) {
    const stored = await readPinCredential(email)
    if (stored) return { hash: stored, source: 'database' }
  }

  return envHash ? { hash: envHash, source: 'environment' } : null
}

// ---------------------------------------------------------------------------
// HTTP helpers shared by both endpoints
// ---------------------------------------------------------------------------
export function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  })
}

export function isJsonRequest(request: Request): boolean {
  const contentType = request.headers.get('content-type')
  if (!contentType) return false
  return contentType.split(';')[0]?.trim().toLowerCase() === 'application/json'
}

/**
 * Read the request body while enforcing the 1 KB limit: the declared
 * content-length is checked first, then the actual streamed bytes. The raw
 * text is decoded only after the size is known to be acceptable.
 */
export async function readLimitedText(request: Request): Promise<{ text: string } | BodyTooLarge> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const length = Number.parseInt(declaredLength, 10)
    if (Number.isInteger(length) && length > MAX_BODY_BYTES) return { reason: 'too_large' }
  }

  const stream = request.body
  if (!stream) {
    const text = await request.text()
    return encoder.encode(text).byteLength > MAX_BODY_BYTES ? { reason: 'too_large' } : { text }
  }

  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    const value = chunk.value
    if (!value) continue
    total += value.byteLength
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined)
      return { reason: 'too_large' }
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { text: new TextDecoder().decode(bytes) }
}

export async function readJsonBody(request: Request): Promise<JsonBodyResult> {
  const limited = await readLimitedText(request)
  if ('reason' in limited) return { ok: false, reason: limited.reason }

  try {
    const value: unknown = JSON.parse(limited.text)
    if (!isRecord(value)) return { ok: false, reason: 'invalid' }
    return { ok: true, value }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}
