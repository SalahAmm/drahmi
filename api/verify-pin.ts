/**
 * Vercel Edge function: verifies the 7-digit shop code, then returns a real
 * Supabase session for the single shop account.
 *
 * Env (server-side only, never VITE_*):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
 *   SHOP_EMAIL, SHOP_PASSWORD,
 *   ACCESS_CODE_HASH = pbkdf2$sha256$210000$<saltHex>$<hashHex>
 *
 * Rate limiting is durable when SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
 * ACCESS_CODE_HASH are set: the client IP is salted-hashed with SHA-256
 * (ACCESS_CODE_HASH is the secret salt) and only that digest is sent to the
 * public.pin_rate_check / pin_rate_failure / pin_rate_success RPCs of
 * supabase/migrations/002_security_hardening.sql. The raw IP and the PIN are
 * never stored, logged or forwarded. When those variables are missing, the
 * function falls back to the previous per-instance in-memory limiter (still
 * keyed by the hashed IP; it is simply not shared across Edge instances).
 *
 * Generate the hash with `node scripts/hash-pin.mjs 1234567`.
 */
export const config = { runtime: 'edge' }

const PIN_PATTERN = /^\d{7}$/
const MAX_BODY_BYTES = 1024
const RPC_TIMEOUT_MS = 2_000
// Fallback limiter, used only when the durable RPCs are unavailable.
const MAX_ATTEMPTS = 6
const WINDOW_MS = 60_000
const COOLDOWN_MS = 60_000

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

interface Attempt {
  count: number
  windowStart: number
  blockedUntil: number
}

interface RateDecision {
  allowed: boolean
  retryAfter: number
}

type RateRpcName = 'pin_rate_check' | 'pin_rate_failure' | 'pin_rate_success'

interface BodyTooLarge {
  reason: 'too_large'
}

const attempts = new Map<string, Attempt>()
const encoder = new TextEncoder()

// Random per-instance salt used only when ACCESS_CODE_HASH is missing (the PIN
// cannot be verified in that state anyway; this keeps raw IPs out of memory).
let fallbackIpSalt: string | null = null

function toHex(bytes: Uint8Array): string {
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return hex
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return toHex(new Uint8Array(digest))
}

/**
 * One-way client-IP identifier. ACCESS_CODE_HASH acts as the secret salt, so
 * an attacker cannot precompute hashes for the IPv4 space without the server
 * secret. Never call this with the PIN; the PIN is PBKDF2-only.
 */
export async function hashIp(ip: string, secret: string): Promise<string> {
  return sha256Hex(`drahmi.verify-pin.ip.v1:${secret}:${ip}`)
}

function ipHashSecret(): string {
  const configured = process.env.ACCESS_CODE_HASH
  if (configured) return configured
  if (!fallbackIpSalt) fallbackIpSalt = toHex(crypto.getRandomValues(new Uint8Array(32)))
  return fallbackIpSalt
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  const first = forwarded?.split(',')[0]?.trim()
  if (first) return first
  return request.headers.get('x-real-ip')?.trim() || 'unknown'
}

function jsonResponse(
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

function isJsonRequest(request: Request): boolean {
  const contentType = request.headers.get('content-type')
  if (!contentType) return false
  return contentType.split(';')[0]?.trim().toLowerCase() === 'application/json'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ---------------------------------------------------------------------------
// In-memory fallback (same rule as before: 6 failures / 60 s -> 60 s block)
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

// ---------------------------------------------------------------------------
// Durable limiter via PostgREST + service role (security-definer RPCs)
// ---------------------------------------------------------------------------
interface RateLimitConfig {
  url: string
  serviceKey: string
}

function rateLimitConfig(): RateLimitConfig | null {
  const url = process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  // Without a stable ACCESS_CODE_HASH the salted IP hash would change on every
  // cold start, so the durable ledger cannot work: use the fallback instead.
  if (!url || !serviceKey || !process.env.ACCESS_CODE_HASH) return null
  return { url: url.replace(/\/+$/, ''), serviceKey }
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

/**
 * Atomically counts the attempt BEFORE the expensive PBKDF2 work. Concurrent
 * requests therefore serialize on the Postgres row: at most six guesses get a
 * PBKDF2 call per window, not six per request that reached the check.
 * Success clears the counter. Returns false when the attempt is blocked.
 */
async function consumeAttempt(ipHash: string): Promise<RateDecision> {
  const durable = await callRateRpc('pin_rate_failure', ipHash)
  if (durable) return durable
  memoryRegisterFailure(ipHash)
  if (memoryRateLimited(ipHash)) {
    return { allowed: false, retryAfter: Math.max(1, memoryRetryAfter(ipHash)) }
  }
  return { allowed: true, retryAfter: 0 }
}

async function clearFailures(ipHash: string): Promise<void> {
  await callRateRpc('pin_rate_success', ipHash)
  memoryClear(ipHash)
}

// ---------------------------------------------------------------------------
// Request parsing (POST only, application/json, <= 1 KB)
// ---------------------------------------------------------------------------
async function readLimitedText(request: Request): Promise<{ text: string } | BodyTooLarge> {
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

type ParsedPin = { ok: true; pin: string } | { ok: false; reason: 'invalid' | 'too_large' }

async function readPin(request: Request): Promise<ParsedPin> {
  const limited = await readLimitedText(request)
  if ('reason' in limited) return { ok: false, reason: limited.reason }

  let payload: unknown
  try {
    payload = JSON.parse(limited.text)
  } catch {
    return { ok: false, reason: 'invalid' }
  }

  const pin = isRecord(payload) && typeof payload.pin === 'string' ? payload.pin : ''
  return { ok: true, pin }
}

// ---------------------------------------------------------------------------
// PIN verification (PBKDF2), exported for unit tests
// ---------------------------------------------------------------------------
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

/**
 * Compare a 7-digit PIN with a stored `pbkdf2$sha256$iterations$salt$hash`
 * value in constant time. Malformed stored values return false instead of
 * throwing (the hash comes from the environment, but a typo must not become a
 * 500 or a bypass).
 */
export async function verifyCode(pin: string, stored: string): Promise<boolean> {
  // pin.length guards against JS treating a trailing newline as end-of-input
  // for `$`, which would let "1234567\n" reach the (useless) PBKDF2 call.
  if (pin.length !== 7 || !PIN_PATTERN.test(pin)) return false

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
  // Bound the work factor so a malformed env value cannot stall the function.
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10_000_000) return false

  const salt = hexToBytes(saltHex)
  const expected = hexToBytes(expectedHex)
  if (!salt || !expected || expected.length !== 32) return false

  try {
    const key = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, [
      'deriveBits',
    ])
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      key,
      256,
    )
    const actual = new Uint8Array(bits)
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
// Supabase sign-in
// ---------------------------------------------------------------------------
async function signIn(): Promise<Response> {
  const supabaseUrl = process.env.SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY
  const email = process.env.SHOP_EMAIL
  const password = process.env.SHOP_PASSWORD
  if (!supabaseUrl || !anonKey || !email || !password) {
    return jsonResponse(503, { ok: false, error: 'server_not_configured' })
  }

  let response: Response
  try {
    response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ email, password }),
      cache: 'no-store',
    })
  } catch {
    return jsonResponse(502, { ok: false, error: 'auth_failed' })
  }

  if (!response.ok) {
    return jsonResponse(502, { ok: false, error: 'auth_failed' })
  }

  let session: {
    access_token?: string
    refresh_token?: string
    expires_at?: number
    expires_in?: number
    user?: { id?: string }
  }
  try {
    session = (await response.json()) as {
      access_token?: string
      refresh_token?: string
      expires_at?: number
      expires_in?: number
      user?: { id?: string }
    }
  } catch {
    return jsonResponse(502, { ok: false, error: 'auth_failed' })
  }

  if (!session.access_token) {
    return jsonResponse(502, { ok: false, error: 'auth_failed' })
  }

  return jsonResponse(200, {
    ok: true,
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600),
    user: { id: session.user?.id },
  })
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------
async function handleRequest(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'method_not_allowed' }, { allow: 'POST' })
  }

  if (!isJsonRequest(request)) {
    return jsonResponse(415, { error: 'unsupported_media_type' })
  }

  // The raw IP only exists in this scope; everything downstream uses ipHash.
  const ipHash = await hashIp(clientIp(request), ipHashSecret())

  // Count before parsing/PBKDF2 so every request costs one atomic attempt and
  // concurrent requests cannot multiply the guess budget.
  const attempt = await consumeAttempt(ipHash)
  if (!attempt.allowed) {
    return jsonResponse(
      429,
      { error: 'rate_limited' },
      { 'retry-after': String(Math.max(1, attempt.retryAfter)) },
    )
  }

  const parsed = await readPin(request)
  if (!parsed.ok) {
    return jsonResponse(parsed.reason === 'too_large' ? 413 : 400, { error: 'invalid_request' })
  }

  if (parsed.pin.length !== 7 || !PIN_PATTERN.test(parsed.pin)) {
    return jsonResponse(401, { error: 'invalid_code' })
  }

  // Count before PBKDF2 so concurrent requests cannot multiply the guess
  // budget. The RPC row lock serializes the increment across Edge instances.
  const stored = process.env.ACCESS_CODE_HASH ?? ''
  const valid = stored ? await verifyCode(parsed.pin, stored) : false
  if (!valid) return jsonResponse(401, { error: 'invalid_code' })

  await clearFailures(ipHash)
  return signIn()
}

export default async function handler(request: Request): Promise<Response> {
  try {
    return await handleRequest(request)
  } catch {
    // Generic body only: no stack traces, env values, IPs or PINs.
    return jsonResponse(500, { error: 'server_error' })
  }
}
