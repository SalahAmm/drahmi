/**
 * Vercel Edge function: verifies the 6-digit shop code, then returns a real
 * Supabase session for the single shop account.
 *
 * Env (server-side only, never VITE_*):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
 *   SHOP_EMAIL, SHOP_PASSWORD,
 *   ACCESS_CODE_HASH = pbkdf2$sha256$210000$<saltHex>$<hashHex>
 *
 * The hash is read from public.shop_credentials first (migration 004), which
 * /api/change-pin keeps up to date. ACCESS_CODE_HASH is only the bootstrap
 * value used while no credential row exists. If the credential store cannot
 * answer, the function fails closed with 503: it never falls back to the
 * environment hash after a database error.
 *
 * Rate limiting is durable when SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
 * ACCESS_CODE_HASH are set: the client IP is salted-hashed with SHA-256
 * (ACCESS_CODE_HASH is the secret salt) and only that digest is sent to the
 * public.pin_rate_failure / pin_rate_success RPCs of
 * supabase/migrations/002_security_hardening.sql. The raw IP and the PIN are
 * never stored, logged or forwarded. When those variables are missing, the
 * function falls back to a per-instance in-memory limiter (still keyed by the
 * hashed IP; it is simply not shared across Edge instances).
 *
 * Server-side primitives (hashing, IP hashing, rate limiting, body limits,
 * credential store) live in api/_lib/pin.ts. Vercel ignores underscore-prefixed
 * entries inside /api, so that module is never deployed or routed as a function
 * (see Vercel docs "Advanced Configuration" / adding utility files).
 *
 * Generate a hash with `node scripts/hash-pin.mjs 123456`.
 */
import {
  clientIp,
  clearFailures,
  consumeAttempt,
  hashIp,
  ipHashSecret,
  isJsonRequest,
  isRecord,
  isSixDigitPin,
  jsonResponse,
  PinStoreError,
  readLimitedText,
  resolvePinHash,
  verifyCode,
  type PinHashSource,
} from './_lib/pin'

export const config = { runtime: 'edge' }

// Re-exported for the unit tests (same public surface as before the refactor).
export { hashIp, verifyCode } from './_lib/pin'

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

  if (!isSixDigitPin(parsed.pin)) {
    return jsonResponse(401, { error: 'invalid_code' })
  }

  // Database row wins; ACCESS_CODE_HASH only bootstraps while no row exists.
  // A database failure must fail closed: never verify against the env hash.
  let verifier: PinHashSource | null
  try {
    verifier = await resolvePinHash(process.env.SHOP_EMAIL)
  } catch (error) {
    if (error instanceof PinStoreError) {
      return jsonResponse(503, { ok: false, error: 'service_unavailable' })
    }
    throw error
  }

  const valid = verifier ? await verifyCode(parsed.pin, verifier.hash) : false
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
