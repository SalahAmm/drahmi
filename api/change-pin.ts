/**
 * Vercel Edge function: changes the 6-digit login PIN from Settings.
 *
 * POST only, application/json, body <= 1 KB, no CORS, no-store.
 * Body: { "currentPin": "111996", "newPin": "482913" }
 *
 * Behaviour:
 *   - the current PIN is checked against public.shop_credentials (migration
 *     004); ACCESS_CODE_HASH is accepted only while no credential row exists
 *     (bootstrap). A database failure answers 503 and never falls back to the
 *     environment hash;
 *   - the new PIN must be exactly 6 ASCII digits and is rejected when it is
 *     the current PIN, all identical digits, or an obvious ascending/descending
 *     sequence;
 *   - the new hash is PBKDF2-SHA-256 (210 000 iterations, fresh random 16-byte
 *     salt, same format as ACCESS_CODE_HASH) and upserted on `shop_email`;
 *   - attempts use the same durable public.pin_attempts ledger as
 *     /api/verify-pin (6 failures / 60 s -> 429 + Retry-After); a success
 *     clears them.
 *
 * Security: only generic error bodies. The function never logs or returns the
 * PIN, the hash, the client IP or the service key; the only data sent to
 * Postgres is the salted SHA-256 of the IP and the PBKDF2 hash.
 *
 * Response contract:
 *   200 {ok:true}
 *   400 {ok:false,error:"invalid_request"|"invalid_new_code"|"unchanged"}
 *   401 {ok:false,error:"invalid_code"}          (wrong or malformed current PIN)
 *   405 {ok:false,error:"method_not_allowed"}    (+ Allow: POST)
 *   413 {ok:false,error:"invalid_request"}       (body > 1 KB)
 *   415 {ok:false,error:"unsupported_media_type"}
 *   429 {ok:false,error:"rate_limited"}          (+ Retry-After)
 *   503 {ok:false,error:"server_not_configured"|"service_unavailable"}
 *   500 {ok:false,error:"server_error"}
 * No response ever carries an Access-Control-Allow-Origin header.
 *
 * Environment (server-side only, never VITE_*):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SHOP_EMAIL,
 *   ACCESS_CODE_HASH (bootstrap only, plus the IP-hash secret).
 */
import {
  clearFailures,
  clientIp,
  consumeAttempt,
  hashIp,
  hashPin,
  ipHashSecret,
  isJsonRequest,
  isSixDigitPin,
  isWeakPin,
  jsonResponse,
  pinStoreConfigured,
  PinStoreError,
  readJsonBody,
  resolvePinHash,
  verifyCode,
  writePinCredential,
  type PinHashSource,
} from './_lib/pin'

export const config = { runtime: 'edge' }

function invalidRequest(reason: 'invalid' | 'too_large'): Response {
  return jsonResponse(reason === 'too_large' ? 413 : 400, {
    ok: false,
    error: 'invalid_request',
  })
}

async function handleRequest(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'method_not_allowed' }, { allow: 'POST' })
  }

  if (!isJsonRequest(request)) {
    return jsonResponse(415, { ok: false, error: 'unsupported_media_type' })
  }

  // Without a writable credential store the change can never be persisted:
  // fail closed before spending a rate-limit attempt or any PBKDF2 work.
  const email = (process.env.SHOP_EMAIL ?? '').trim()
  if (!email || !pinStoreConfigured()) {
    return jsonResponse(503, { ok: false, error: 'server_not_configured' })
  }

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return invalidRequest(parsed.reason)

  const currentPin = typeof parsed.value.currentPin === 'string' ? parsed.value.currentPin : ''
  const newPin = typeof parsed.value.newPin === 'string' ? parsed.value.newPin : ''

  // A malformed current PIN is just a wrong PIN (same generic body as a real
  // mismatch) so the endpoint never says which half failed.
  if (!isSixDigitPin(currentPin)) {
    return jsonResponse(401, { ok: false, error: 'invalid_code' })
  }

  // "new == current" is checked BEFORE the current PIN is verified: the
  // response therefore proves nothing about whether `currentPin` is correct.
  if (newPin === currentPin) {
    return jsonResponse(400, { ok: false, error: 'unchanged' })
  }

  if (!isSixDigitPin(newPin) || isWeakPin(newPin)) {
    return jsonResponse(400, { ok: false, error: 'invalid_new_code' })
  }

  // Count the attempt before any PBKDF2/database work, exactly like
  // /api/verify-pin: concurrent requests cannot multiply the guess budget.
  const ipHash = await hashIp(clientIp(request), ipHashSecret())
  const attempt = await consumeAttempt(ipHash)
  if (!attempt.allowed) {
    return jsonResponse(
      429,
      { ok: false, error: 'rate_limited' },
      { 'retry-after': String(Math.max(1, attempt.retryAfter)) },
    )
  }

  // Database row wins; ACCESS_CODE_HASH only bootstraps while no row exists.
  // A database failure fails closed (503), it never checks the env hash.
  let verifier: PinHashSource | null
  try {
    verifier = await resolvePinHash(email)
  } catch (error) {
    if (error instanceof PinStoreError) {
      return jsonResponse(503, { ok: false, error: 'service_unavailable' })
    }
    throw error
  }
  if (!verifier) {
    // No row and no bootstrap hash: the server cannot verify anything.
    return jsonResponse(503, { ok: false, error: 'server_not_configured' })
  }

  if (!(await verifyCode(currentPin, verifier.hash))) {
    return jsonResponse(401, { ok: false, error: 'invalid_code' })
  }

  let newHash: string
  try {
    newHash = await hashPin(newPin)
  } catch {
    return jsonResponse(500, { ok: false, error: 'server_error' })
  }

  try {
    await writePinCredential(email, newHash)
  } catch (error) {
    if (error instanceof PinStoreError) {
      return jsonResponse(503, { ok: false, error: 'service_unavailable' })
    }
    throw error
  }

  await clearFailures(ipHash)
  return jsonResponse(200, { ok: true })
}

export default async function handler(request: Request): Promise<Response> {
  try {
    return await handleRequest(request)
  } catch {
    // Generic body only: no stack traces, env values, IPs, hashes or PINs.
    return jsonResponse(500, { ok: false, error: 'server_error' })
  }
}
