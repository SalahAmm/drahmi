import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import handler, { config } from '../../api/change-linked-pin'
import { hashIp, hashPin, verifyCode } from '../../api/_lib/pin'

// Generated with scripts/hash-pin.mjs style output: PIN 123456, fixed salt.
const OWNER_PIN = '123456'
const OWNER_SALT = '00112233445566778899aabbccddeeff'
const OWNER_HASH =
  'pbkdf2$sha256$210000$00112233445566778899aabbccddeeff$53e4107d602dab1f28023566252fa14d98a72a96a547da4bc64a80b32e087164'
const NEW_PIN = '482913'
const OWNER_EMAIL = 'shop@drahmi.local'
const EMPLOYEE_EMAIL = 'vendeur@drahmi.local'
const OWNER_UID = '11111111-1111-4111-8111-111111111111'
const EMPLOYEE_UID = '22222222-2222-4222-8222-222222222222'
const SERVICE_KEY = 'service-role-key'
const BASE_URL = 'https://project.supabase.co'
const ENDPOINT = 'https://drahmi.test/api/change-linked-pin'
const DEFAULT_IP = '203.0.113.7'
const USERS_PAGE_SIZE = 200

type EnvKey = 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SHOP_EMAIL' | 'ACCESS_CODE_HASH'

function stubEnv(overrides: Partial<Record<EnvKey, string>> = {}): void {
  const values: Record<EnvKey, string> = {
    SUPABASE_URL: BASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    SHOP_EMAIL: OWNER_EMAIL,
    ACCESS_CODE_HASH: OWNER_HASH,
    ...overrides,
  }
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
}

interface LoggedCall {
  url: string
  init: RequestInit
}

interface FetchScenario {
  /** Owner credential row; the default is the bootstrap hash for OWNER_PIN. */
  ownerCredential?: { pin_hash: string } | null
  /** Employee credential row; the default is "no row yet". */
  employeeCredential?: { pin_hash: string } | null
  credentialUnavailable?: boolean
  employeeReadUnavailable?: boolean
  noLink?: boolean
  linkUnavailable?: boolean
  usersUnavailable?: boolean
  linkedUserUnavailable?: boolean
  /** Full admin-user pages returned before the page holding the owner. */
  usersBeforeOwner?: number
  writeStatus?: number
  failure?: unknown
  success?: unknown
}

function reply(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function installFetch(scenario: FetchScenario = {}): { calls: LoggedCall[] } {
  const calls: LoggedCall[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, init })
    const method = (init.method ?? 'GET').toUpperCase()
    const parsed = new URL(url)

    if (parsed.pathname.endsWith('/rest/v1/rpc/pin_rate_failure')) {
      return reply(scenario.failure ?? { allowed: true, retry_after: 0 })
    }
    if (parsed.pathname.endsWith('/rest/v1/rpc/pin_rate_success')) {
      return reply(scenario.success ?? { allowed: true, retry_after: 0 })
    }

    if (parsed.pathname === '/rest/v1/shop_credentials') {
      if (scenario.credentialUnavailable) throw new Error('credential store unavailable')
      if (method === 'POST') {
        if (scenario.writeStatus !== undefined) {
          return new Response(JSON.stringify({ message: 'unavailable' }), {
            status: scenario.writeStatus,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(null, { status: 201 })
      }
      const scoped = (parsed.searchParams.get('shop_email') ?? '').replace(/^eq\./, '')
      if (scoped === EMPLOYEE_EMAIL) {
        if (scenario.employeeReadUnavailable) throw new Error('employee credential unavailable')
        return reply(scenario.employeeCredential ? [scenario.employeeCredential] : [])
      }
      return reply(scenario.ownerCredential ? [scenario.ownerCredential] : [])
    }

    if (parsed.pathname === '/rest/v1/shop_links') {
      if (scenario.linkUnavailable) throw new Error('shop_links unavailable')
      return reply(scenario.noLink ? [] : [{ linked_id: EMPLOYEE_UID }])
    }

    if (parsed.pathname === '/auth/v1/admin/users') {
      if (scenario.usersUnavailable) throw new Error('admin users unavailable')
      const page = Number(parsed.searchParams.get('page') ?? '1')
      if (page <= (scenario.usersBeforeOwner ?? 0)) {
        return reply({
          users: Array.from({ length: USERS_PAGE_SIZE }, (_, index) => ({
            id: `filler-${page}-${index}`,
            email: `filler-${page}-${index}@drahmi.local`,
          })),
        })
      }
      // Mixed case on purpose: the email lookup must normalise it.
      return reply({ users: [{ id: OWNER_UID, email: OWNER_EMAIL.toUpperCase() }] })
    }

    if (parsed.pathname.startsWith('/auth/v1/admin/users/')) {
      if (scenario.linkedUserUnavailable) throw new Error('admin user unavailable')
      return reply({ id: EMPLOYEE_UID, email: EMPLOYEE_EMAIL })
    }

    throw new Error(`unexpected fetch call: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls }
}

interface PostOptions {
  ip?: string
  contentType?: string | null
  body?: BodyInit
}

async function post(payload: unknown, options: PostOptions = {}): Promise<Response> {
  const headers = new Headers()
  if (options.contentType !== null) {
    headers.set('content-type', options.contentType ?? 'application/json')
  }
  headers.set('x-forwarded-for', options.ip ?? DEFAULT_IP)
  const body = 'body' in options ? options.body : JSON.stringify(payload)
  return handler(new Request(ENDPOINT, { method: 'POST', headers, body }))
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>
}

function serializedBody(call: LoggedCall): string {
  return typeof call.init.body === 'string' ? call.init.body : ''
}

function credentialWrites(calls: LoggedCall[]): LoggedCall[] {
  return calls.filter(
    (call) => call.url.includes('/rest/v1/shop_credentials') && call.init.method === 'POST',
  )
}

function upsertedRow(call: LoggedCall): Record<string, unknown> {
  const parsed: unknown = JSON.parse(serializedBody(call))
  if (!Array.isArray(parsed)) throw new Error('upsert body must be an array')
  const row: unknown = parsed[0]
  if (typeof row !== 'object' || row === null) throw new Error('upsert body must contain a row')
  return row as Record<string, unknown>
}

function rpcNames(calls: LoggedCall[]): (string | undefined)[] {
  return calls
    .filter((call) => call.url.includes('/rest/v1/rpc/'))
    .map((call) => call.url.split('/').pop())
}

beforeEach(() => {
  stubEnv()
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/change-linked-pin', () => {
  it('is an Edge function', () => {
    expect(config).toEqual({ runtime: 'edge' })
  })

  it('changes the employee PIN, stores a fresh PBKDF2 hash and clears attempts', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
    ]
    const { calls } = installFetch()
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()

    // The owner's code is verified against the owner credential row...
    const ownerRead = calls.find(
      (call) =>
        call.url.includes('/rest/v1/shop_credentials') &&
        call.url.includes(`shop_email=eq.${encodeURIComponent(OWNER_EMAIL)}`),
    )
    expect(ownerRead).toBeDefined()
    // ...then the target account is discovered server-side, with the service key.
    const usersCall = calls.find((call) => call.url.includes('/auth/v1/admin/users?'))
    expect(usersCall?.url).toContain('page=1')
    expect(usersCall?.url).toContain(`per_page=${USERS_PAGE_SIZE}`)

    const linkCall = calls.find((call) => call.url.includes('/rest/v1/shop_links'))
    expect(linkCall?.url).toContain('select=linked_id')
    expect(linkCall?.url).toContain(`owner_id=eq.${encodeURIComponent(OWNER_UID)}`)
    expect(linkCall?.url).toContain('limit=1')

    const linkedAccountCall = calls.find((call) =>
      call.url.endsWith(`/auth/v1/admin/users/${EMPLOYEE_UID}`),
    )
    expect(linkedAccountCall).toBeDefined()

    for (const call of [usersCall, linkCall, linkedAccountCall]) {
      const headers = new Headers(call?.init.headers)
      expect(headers.get('apikey')).toBe(SERVICE_KEY)
      expect(headers.get('authorization')).toBe(`Bearer ${SERVICE_KEY}`)
    }

    // Only the employee row is rewritten: the owner's code must not move.
    const writes = credentialWrites(calls)
    expect(writes).toHaveLength(1)
    const write = writes[0]
    if (!write) throw new Error('expected an upsert call')
    expect(write.url).toContain('on_conflict=shop_email')
    const writeHeaders = new Headers(write.init.headers)
    expect(writeHeaders.get('apikey')).toBe(SERVICE_KEY)
    expect(writeHeaders.get('prefer')).toContain('resolution=merge-duplicates')

    const row = upsertedRow(write)
    expect(row.shop_email).toBe(EMPLOYEE_EMAIL)
    expect(row.shop_email).not.toBe(OWNER_EMAIL)
    expect(typeof row.updated_at).toBe('string')
    const storedHash = typeof row.pin_hash === 'string' ? row.pin_hash : ''
    expect(storedHash).toMatch(/^pbkdf2\$sha256\$210000\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
    const salt = storedHash.split('$')[3]
    expect(salt).toHaveLength(32)
    expect(salt).not.toBe(OWNER_SALT)
    expect(await verifyCode(NEW_PIN, storedHash)).toBe(true)
    expect(await verifyCode(OWNER_PIN, storedHash)).toBe(false)

    // The employee credential is read before the write (to refuse a no-op).
    const employeeRead = calls.find(
      (call) =>
        call.url.includes('/rest/v1/shop_credentials') &&
        call.url.includes(`shop_email=eq.${encodeURIComponent(EMPLOYEE_EMAIL)}`) &&
        (call.init.method ?? 'GET').toUpperCase() === 'GET',
    )
    expect(employeeRead).toBeDefined()

    expect(rpcNames(calls)).toEqual(['pin_rate_failure', 'pin_rate_success'])
    const expectedHash = await hashIp(DEFAULT_IP, OWNER_HASH)
    for (const call of calls.filter((entry) => entry.url.includes('/rest/v1/rpc/'))) {
      expect(JSON.parse(serializedBody(call))).toEqual({ p_ip_hash: expectedHash })
    }

    // Nothing sensitive leaves in a body or URL, and nothing is logged.
    for (const call of calls) {
      expect(call.url).not.toContain(DEFAULT_IP)
      expect(serializedBody(call)).not.toContain(DEFAULT_IP)
      for (const pin of [OWNER_PIN, NEW_PIN]) {
        expect(serializedBody(call)).not.toContain(pin)
        expect(call.url).not.toContain(pin)
      }
      expect(serializedBody(call)).not.toContain(SERVICE_KEY)
    }
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
  })

  it('paginates the admin user listing until the owner account is found', async () => {
    const { calls } = installFetch({ usersBeforeOwner: 1 })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true })

    const pages = calls
      .filter((call) => call.url.includes('/auth/v1/admin/users?'))
      .map((call) => new URL(call.url).searchParams.get('page'))
    expect(pages).toEqual(['1', '2'])
    expect(credentialWrites(calls)).toHaveLength(1)
  })

  it('verifies the current PIN against the owner credential row, not the environment', async () => {
    const envHash = await hashPin('999999')
    stubEnv({ ACCESS_CODE_HASH: envHash })
    installFetch({ ownerCredential: { pin_hash: OWNER_HASH } })

    const accepted = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })
    expect(accepted.status).toBe(200)

    // The environment holds a valid hash for another PIN; the row still wins.
    const rejected = await post({ currentPin: '999999', newPin: NEW_PIN })
    expect(rejected.status).toBe(401)
    expect(await readJson(rejected)).toEqual({ ok: false, error: 'invalid_code' })
  })

  it('rejects a wrong owner PIN with 401 before resolving the target', async () => {
    const { calls } = installFetch()
    const response = await post({ currentPin: '000000', newPin: NEW_PIN })

    expect(response.status).toBe(401)
    expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_code' })
    expect(credentialWrites(calls)).toHaveLength(0)
    expect(calls.some((call) => call.url.includes('/auth/v1/admin/users'))).toBe(false)
    expect(calls.some((call) => call.url.includes('/rest/v1/shop_links'))).toBe(false)
    // A failure is counted, never cleared.
    expect(rpcNames(calls)).toEqual(['pin_rate_failure'])
  })

  it('rejects a new PIN equal to the owner code without touching the network', async () => {
    const { calls } = installFetch()
    const response = await post({ currentPin: OWNER_PIN, newPin: OWNER_PIN })

    expect(response.status).toBe(400)
    expect(await readJson(response)).toEqual({ ok: false, error: 'unchanged' })
    expect(calls).toHaveLength(0)
  })

  it('rejects weak or non six-digit new PINs without touching the network', async () => {
    const { calls } = installFetch()
    for (const weak of ['111111', '000000', '234567']) {
      const response = await post({ currentPin: OWNER_PIN, newPin: weak })
      expect(response.status).toBe(400)
      expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_new_code' })
    }
    for (const candidate of ['12345', '1234567', '12345a', '', '12 456']) {
      const response = await post({ currentPin: OWNER_PIN, newPin: candidate })
      expect(response.status).toBe(400)
      expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_new_code' })
    }
    expect(calls).toHaveLength(0)
  })

  it('treats a malformed current PIN as a wrong PIN', async () => {
    const { calls } = installFetch()
    for (const candidate of ['12345', '1234567', '12345a', '']) {
      const response = await post({ currentPin: candidate, newPin: NEW_PIN })
      expect(response.status).toBe(401)
      expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_code' })
    }
    expect(calls).toHaveLength(0)
  })

  it('refuses a new PIN the employee already uses, without writing', async () => {
    // The employee already changed his code to NEW_PIN: same hash format.
    const employeeHash = await hashPin(NEW_PIN)
    const { calls } = installFetch({ employeeCredential: { pin_hash: employeeHash } })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(400)
    expect(await readJson(response)).toEqual({ ok: false, error: 'unchanged' })
    expect(credentialWrites(calls)).toHaveLength(0)
    expect(rpcNames(calls)).toEqual(['pin_rate_failure'])
  })

  it('answers 409 when the owner has no linked shop', async () => {
    const { calls } = installFetch({ noLink: true })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(409)
    expect(await readJson(response)).toEqual({ ok: false, error: 'no_linked_shop' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(credentialWrites(calls)).toHaveLength(0)
    expect(rpcNames(calls)).toEqual(['pin_rate_failure'])
  })

  it('returns 429 with retry-after before any PIN or database work', async () => {
    const { calls } = installFetch({ failure: { allowed: false, retry_after: 42 } })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('42')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await readJson(response)).toEqual({ ok: false, error: 'rate_limited' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toContain('/pin_rate_failure')
    expect(calls.some((call) => call.url.includes('/rest/v1/shop_credentials'))).toBe(false)
    expect(calls.some((call) => call.url.includes('/auth/v1/admin/users'))).toBe(false)
  })

  it('returns 503 when the credential store fails, without writing', async () => {
    const { calls } = installFetch({ credentialUnavailable: true })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(credentialWrites(calls)).toHaveLength(0)
  })

  it('returns 503 when the employee credential cannot be read', async () => {
    const { calls } = installFetch({ employeeReadUnavailable: true })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(credentialWrites(calls)).toHaveLength(0)
  })

  it('returns 503 when the admin user listing is unreachable', async () => {
    const { calls } = installFetch({ usersUnavailable: true })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(credentialWrites(calls)).toHaveLength(0)
    expect(rpcNames(calls)).toEqual(['pin_rate_failure'])
  })

  it('returns 503 when the linked account cannot be read', async () => {
    const { calls } = installFetch({ linkedUserUnavailable: true })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(credentialWrites(calls)).toHaveLength(0)
  })

  it('returns 503 when the new hash cannot be persisted', async () => {
    const { calls } = installFetch({ writeStatus: 500 })
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(credentialWrites(calls)).toHaveLength(1)
    // Attempts are only cleared after a confirmed write.
    expect(calls.some((call) => call.url.endsWith('/pin_rate_success'))).toBe(false)
  })

  it('returns 503 before parsing when the server is not configured', async () => {
    stubEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SHOP_EMAIL: '' })
    const { calls } = installFetch()
    const response = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'server_not_configured' })
    expect(calls).toHaveLength(0)
  })

  it('requires application/json', async () => {
    const { calls } = installFetch()

    const text = await post(
      { currentPin: OWNER_PIN, newPin: NEW_PIN },
      { contentType: 'text/plain' },
    )
    expect(text.status).toBe(415)
    expect(await readJson(text)).toEqual({ ok: false, error: 'unsupported_media_type' })

    const missing = await post({ currentPin: OWNER_PIN, newPin: NEW_PIN }, { contentType: null })
    expect(missing.status).toBe(415)
    expect(calls).toHaveLength(0)
  })

  it('rejects bodies larger than 1 KB', async () => {
    const { calls } = installFetch()
    const body = `{"currentPin":"${OWNER_PIN}","newPin":"${NEW_PIN}","padding":"${'x'.repeat(2048)}"}`
    const response = await post(undefined, { body })

    expect(response.status).toBe(413)
    expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_request' })
    expect(calls).toHaveLength(0)
  })

  it('rejects malformed JSON and non-object bodies generically', async () => {
    const { calls } = installFetch()
    for (const body of ['{"currentPin":', '[]', 'null']) {
      const response = await post(undefined, { body })
      expect(response.status).toBe(400)
      expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_request' })
    }
    expect(calls).toHaveLength(0)
  })

  it('is POST-only and does not advertise CORS', async () => {
    installFetch()
    const response = await handler(new Request(ENDPOINT, { method: 'GET' }))

    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('POST')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(await readJson(response)).toEqual({ ok: false, error: 'method_not_allowed' })
  })
})
