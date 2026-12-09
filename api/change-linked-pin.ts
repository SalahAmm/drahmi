/**
 * Vercel Edge function: changes the 6-digit login PIN of the **linked shop**
 * ("Boutique 2"), triggered by the owner from Settings.
 *
 * POST only, application/json, body <= 1 KB, no CORS, no-store.
 * Body: { "currentPin": "111996", "newPin": "482913" }
 *
 * Behaviour:
 *   - `currentPin` is the OWNER's code: verified against
 *     public.shop_credentials through `resolvePinHash(SHOP_EMAIL)`.
 *     ACCESS_CODE_HASH is accepted only while no credential row exists
 *     (bootstrap); a database failure answers 503 and never falls back to the
 *     environment hash;
 *   - `newPin` becomes the EMPLOYEE's code. It must be exactly 6 ASCII digits
 *     and is rejected when it equals the owner's current code, is all identical
 *     digits, or an obvious ascending/descending sequence;
 *   - the target account is resolved server-side with the service role only:
 *     the owner account is found by email in the paginated admin users API,
 *     public.shop_links gives the linked account id, then the admin API gives
 *     that account's email. No link (or no matching owner account) answers
 *     409 no_linked_shop;
 *   - a new PIN already accepted by the employee's stored hash is refused with
 *     400 unchanged;
 *   - the new hash is PBKDF2-SHA-256 (210 000 iterations, fresh random 16-byte
 *     salt, same format as ACCESS_CODE_HASH) and upserted on the employee
 *     email;
 *   - attempts use the same durable public.pin_attempts ledger as
 *     /api/verify-pin (6 failures / 60 s -> 429 + Retry-After); a success
 *     clears them.
 *
 * Security: only generic error bodies. The function never logs or returns the
 * PINs, hashes, emails, the client IP or the service key; the only data sent to
 * Postgres is the salted SHA-256 of the IP, the target email and the PBKDF2
 * hash. Admin/REST calls are bounded by a 2 s AbortSignal timeout.
 *
 * Response contract:
 *   200 {ok:true}
 *   400 {ok:false,error:"invalid_request"|"invalid_new_code"|"unchanged"}
 *   401 {ok:false,error:"invalid_code"}          (wrong or malformed owner PIN)
 *   405 {ok:false,error:"method_not_allowed"}    (+ Allow: POST)
 *   409 {ok:false,error:"no_linked_shop"}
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
  isRecord,
  isSixDigitPin,
  isWeakPin,
  jsonResponse,
  pinStoreConfigured,
  PinStoreError,
  readJsonBody,
  readPinCredential,
  resolvePinHash,
  STORE_TIMEOUT_MS,
  verifyCode,
  writePinCredential,
  type PinHashSource,
} from './_lib/pin'

export const config = { runtime: 'edge' }

/** GoTrue's admin user listing honours page/per_page; 200 is the documented max. */
const USERS_PAGE_SIZE = 200
/** Safety net: a shop never has more accounts than this; stop paging instead. */
const MAX_USER_PAGES = 20

interface ServiceConfig {
  url: string
  serviceKey: string
}

/** Service-role credentials for the admin API and PostgREST only. */
function serviceConfig(): ServiceConfig | null {
  const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  if (!url || !serviceKey) return null
  return { url, serviceKey }
}

function serviceHeaders(config: ServiceConfig): Record<string, string> {
  return {
    apikey: config.serviceKey,
    authorization: `Bearer ${config.serviceKey}`,
    accept: 'application/json',
  }
}

/**
 * Bounded service-role read. Returns null when the request never produced an
 * HTTP answer (network failure, timeout, abort): callers fail closed with 503.
 */
async function serviceGet(url: string, config: ServiceConfig): Promise<Response | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), STORE_TIMEOUT_MS)
  try {
    return await fetch(url, {
      method: 'GET',
      headers: serviceHeaders(config),
      cache: 'no-store',
      signal: controller.signal,
    })
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new PinStoreError()
  }
}

function emailMatches(value: unknown, expected: string): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === expected.toLowerCase()
}

function accountId(user: unknown): string | null {
  if (!isRecord(user)) return null
  return typeof user.id === 'string' && user.id.length > 0 ? user.id : null
}

/**
 * Owner account id, looked up by email through the paginated admin users API
 * (GoTrue: `{ users: [{ id, email }] }`). Returns null when no page carries the
 * email; throws PinStoreError when the admin API cannot answer.
 */
async function findUserIdByEmail(email: string): Promise<string | null> {
  const config = serviceConfig()
  if (!config) throw new PinStoreError()

  for (let page = 1; page <= MAX_USER_PAGES; page += 1) {
    const response = await serviceGet(
      `${config.url}/auth/v1/admin/users?page=${page}&per_page=${USERS_PAGE_SIZE}`,
      config,
    )
    if (!response || !response.ok) throw new PinStoreError()

    const payload = await readJson(response)
    if (!isRecord(payload) || !Array.isArray(payload.users)) throw new PinStoreError()

    const users: unknown[] = payload.users
    for (const user of users) {
      if (emailMatches(isRecord(user) ? user.email : undefined, email)) {
        const id = accountId(user)
        if (id) return id
      }
    }
    // A short page is the last page: the email does not exist in this project.
    if (users.length < USERS_PAGE_SIZE) return null
  }
  return null
}

/**
 * The linked account id for an owner. The service role bypasses RLS, but the
 * owner filter is explicit: a stale session or a bad deployment must never
 * target someone else's shop.
 */
async function findLinkedId(ownerId: string): Promise<string | null> {
  const config = serviceConfig()
  if (!config) throw new PinStoreError()

  const response = await serviceGet(
    `${config.url}/rest/v1/shop_links` +
      `?select=linked_id&owner_id=eq.${encodeURIComponent(ownerId)}&limit=1`,
    config,
  )
  if (!response || !response.ok) throw new PinStoreError()

  const payload = await readJson(response)
  if (!Array.isArray(payload)) throw new PinStoreError()

  const row: unknown = payload[0]
  if (row === undefined) return null
  if (!isRecord(row)) throw new PinStoreError()
  const linkedId = row.linked_id
  if (typeof linkedId !== 'string' || linkedId.length === 0) throw new PinStoreError()
  return linkedId
}

/** Email of the linked account, or null when the account carries none. */
async function findUserEmail(userId: string): Promise<string | null> {
  const config = serviceConfig()
  if (!config) throw new PinStoreError()

  const response = await serviceGet(
    `${config.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
    config,
  )
  if (!response || !response.ok) throw new PinStoreError()

  const payload = await readJson(response)
  if (!isRecord(payload)) throw new PinStoreError()
  const email = payload.email
  return typeof email === 'string' && email.trim() ? email.trim() : null
}

function invalidRequest(reason: 'invalid' | 'too_large'): Response {
  return jsonResponse(reason === 'too_large' ? 413 : 400, {
    ok: false,
    error: 'invalid_request',
  })
}

/** Maps a store outage to the only generic answer callers may see. */
function storeUnavailable(error: unknown): Response {
  if (error instanceof PinStoreError) {
    return jsonResponse(503, { ok: false, error: 'service_unavailable' })
  }
  throw error
}

async function handleRequest(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'method_not_allowed' }, { allow: 'POST' })
  }

  if (!isJsonRequest(request)) {
    return jsonResponse(415, { ok: false, error: 'unsupported_media_type' })
  }

  // Without a writable credential store and a target identity the change can
  // never be persisted: fail closed before spending a rate-limit attempt or any
  // PBKDF2 work.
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

  // "new === owner's current" is checked BEFORE the owner PIN is verified: the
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
    return storeUnavailable(error)
  }
  if (!verifier) {
    // No row and no bootstrap hash: the server cannot verify anything.
    return jsonResponse(503, { ok: false, error: 'server_not_configured' })
  }

  if (!(await verifyCode(currentPin, verifier.hash))) {
    return jsonResponse(401, { ok: false, error: 'invalid_code' })
  }

  // The target is resolved with the service role only. The client never sends
  // an email, an account id or a shop id: a tampered request cannot choose
  // whose PIN gets rewritten.
  let linkedEmail: string
  try {
    const ownerId = await findUserIdByEmail(email)
    if (!ownerId) return jsonResponse(409, { ok: false, error: 'no_linked_shop' })

    const linkedId = await findLinkedId(ownerId)
    if (!linkedId) return jsonResponse(409, { ok: false, error: 'no_linked_shop' })

    const target = await findUserEmail(linkedId)
    // An account without an email cannot own a credential row: this is a
    // provisioning failure, not a wrong code.
    if (!target) return jsonResponse(503, { ok: false, error: 'service_unavailable' })
    linkedEmail = target
  } catch (error) {
    return storeUnavailable(error)
  }

  // The employee already uses this code: refuse before hashing/writing so no
  // credential row is touched for a no-op.
  let employeeHash: string | null
  try {
    employeeHash = await readPinCredential(linkedEmail)
  } catch (error) {
    return storeUnavailable(error)
  }
  if (employeeHash && (await verifyCode(newPin, employeeHash))) {
    return jsonResponse(400, { ok: false, error: 'unchanged' })
  }

  let newHash: string
  try {
    newHash = await hashPin(newPin)
  } catch {
    return jsonResponse(500, { ok: false, error: 'server_error' })
  }

  try {
    await writePinCredential(linkedEmail, newHash)
  } catch (error) {
    return storeUnavailable(error)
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
