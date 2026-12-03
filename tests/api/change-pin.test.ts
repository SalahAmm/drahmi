import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import handler, { config } from '../../api/change-pin'
import { hashIp, hashPin, verifyCode } from '../../api/_lib/pin'

// Generated with scripts/hash-pin.mjs style output: PIN 123456, fixed salt.
const CURRENT_PIN = '123456'
const CURRENT_SALT = '00112233445566778899aabbccddeeff'
const CURRENT_HASH =
  'pbkdf2$sha256$210000$00112233445566778899aabbccddeeff$53e4107d602dab1f28023566252fa14d98a72a96a547da4bc64a80b32e087164'
const NEW_PIN = '482913'
const SHOP_EMAIL = 'shop@drahmi.local'
const SERVICE_KEY = 'service-role-key'
const BASE_URL = 'https://project.supabase.co'
const ENDPOINT = 'https://drahmi.test/api/change-pin'
const DEFAULT_IP = '203.0.113.7'

type EnvKey =
  | 'SUPABASE_URL'
  | 'SUPABASE_ANON_KEY'
  | 'SUPABASE_SERVICE_ROLE_KEY'
  | 'SHOP_EMAIL'
  | 'SHOP_PASSWORD'
  | 'ACCESS_CODE_HASH'

function stubEnv(overrides: Partial<Record<EnvKey, string>> = {}): void {
  const values: Record<EnvKey, string> = {
    SUPABASE_URL: BASE_URL,
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    SHOP_EMAIL,
    SHOP_PASSWORD: 'shop-password',
    ACCESS_CODE_HASH: CURRENT_HASH,
    ...overrides,
  }
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
}

interface LoggedCall {
  url: string
  init: RequestInit
}

interface FetchScenario {
  credential?: { pin_hash: string } | null
  credentialUnavailable?: boolean
  writeStatus?: number
  failure?: unknown
  success?: unknown
  rateUnavailable?: boolean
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

    if (url.includes('/rest/v1/shop_credentials')) {
      if (scenario.credentialUnavailable) throw new Error('credential store unavailable')
      if (method === 'GET') {
        return reply(scenario.credential ? [scenario.credential] : [])
      }
      if (scenario.writeStatus !== undefined) {
        return new Response(JSON.stringify({ message: 'unavailable' }), {
          status: scenario.writeStatus,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(null, { status: 201 })
    }
    if (url.endsWith('/rest/v1/rpc/pin_rate_failure')) {
      if (scenario.rateUnavailable) throw new Error('rate service unavailable')
      return reply(scenario.failure ?? { allowed: true, retry_after: 0 })
    }
    if (url.endsWith('/rest/v1/rpc/pin_rate_success')) {
      if (scenario.rateUnavailable) throw new Error('rate service unavailable')
      return reply(scenario.success ?? { allowed: true, retry_after: 0 })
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

beforeEach(() => {
  stubEnv()
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/change-pin', () => {
  it('is an Edge function', () => {
    expect(config).toEqual({ runtime: 'edge' })
  })

  it('changes the PIN, stores a fresh PBKDF2 hash and clears attempts', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
    ]
    const { calls } = installFetch()
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()

    // The bootstrap hash is read before the new one is written.
    const credentialRead = calls.find(
      (call) =>
        call.url.includes('/rest/v1/shop_credentials') &&
        (call.init.method ?? 'GET').toUpperCase() === 'GET',
    )
    expect(credentialRead?.url).toContain(`shop_email=eq.${encodeURIComponent(SHOP_EMAIL)}`)

    const writes = credentialWrites(calls)
    expect(writes).toHaveLength(1)
    const write = writes[0]
    if (!write) throw new Error('expected an upsert call')
    expect(write.url).toContain('on_conflict=shop_email')
    const writeHeaders = new Headers(write.init.headers)
    expect(writeHeaders.get('apikey')).toBe(SERVICE_KEY)
    expect(writeHeaders.get('authorization')).toBe(`Bearer ${SERVICE_KEY}`)
    expect(writeHeaders.get('prefer')).toContain('resolution=merge-duplicates')

    const row = upsertedRow(write)
    expect(row.shop_email).toBe(SHOP_EMAIL)
    expect(typeof row.updated_at).toBe('string')
    const storedHash = typeof row.pin_hash === 'string' ? row.pin_hash : ''
    expect(storedHash).toMatch(/^pbkdf2\$sha256\$210000\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
    // A fresh 16-byte salt is generated for every change, so the stored hash
    // is not the bootstrap one even when the PIN would be the same.
    const salt = storedHash.split('$')[3]
    expect(salt).toHaveLength(32)
    expect(salt).not.toBe(CURRENT_SALT)
    expect(await verifyCode(NEW_PIN, storedHash)).toBe(true)
    expect(await verifyCode(CURRENT_PIN, storedHash)).toBe(false)

    const rpcNames = calls
      .filter((call) => call.url.includes('/rest/v1/rpc/'))
      .map((call) => call.url.split('/').pop())
    expect(rpcNames).toEqual(['pin_rate_failure', 'pin_rate_success'])
    const expectedHash = await hashIp(DEFAULT_IP, CURRENT_HASH)
    for (const call of calls.filter((entry) => entry.url.includes('/rest/v1/rpc/'))) {
      expect(JSON.parse(serializedBody(call))).toEqual({ p_ip_hash: expectedHash })
    }

    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
    for (const call of calls) {
      expect(call.url).not.toContain(DEFAULT_IP)
      expect(serializedBody(call)).not.toContain(DEFAULT_IP)
      expect(serializedBody(call)).not.toContain(CURRENT_PIN)
      expect(serializedBody(call)).not.toContain(NEW_PIN)
      expect(serializedBody(call)).not.toContain(SERVICE_KEY)
    }
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
  })

  it('validates the current PIN against the credential row, not the environment', async () => {
    const envHash = await hashPin('999999')
    stubEnv({ ACCESS_CODE_HASH: envHash })
    installFetch({ credential: { pin_hash: CURRENT_HASH } })

    const accepted = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })
    expect(accepted.status).toBe(200)
    expect(await readJson(accepted)).toEqual({ ok: true })

    // The environment still holds a valid hash for another PIN; the row wins.
    const rejected = await post({ currentPin: '999999', newPin: NEW_PIN })
    expect(rejected.status).toBe(401)
    expect(await readJson(rejected)).toEqual({ ok: false, error: 'invalid_code' })
  })

  it('bootstraps from ACCESS_CODE_HASH while no credential row exists', async () => {
    const { calls } = installFetch({ credential: null })
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true })
    expect(credentialWrites(calls)).toHaveLength(1)
  })

  it('rejects a wrong current PIN with 401 and writes nothing', async () => {
    const { calls } = installFetch()
    const response = await post({ currentPin: '000000', newPin: NEW_PIN })

    expect(response.status).toBe(401)
    expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_code' })
    expect(credentialWrites(calls)).toHaveLength(0)
    expect(calls.some((call) => call.url.endsWith('/pin_rate_success'))).toBe(false)
    expect(calls.some((call) => call.url.endsWith('/pin_rate_failure'))).toBe(true)
  })

  it('rejects a new PIN equal to the current one without touching the database', async () => {
    const { calls } = installFetch()
    const response = await post({ currentPin: CURRENT_PIN, newPin: CURRENT_PIN })

    expect(response.status).toBe(400)
    expect(await readJson(response)).toEqual({ ok: false, error: 'unchanged' })
    expect(calls).toHaveLength(0)
  })

  it('rejects weak new PINs without touching the database', async () => {
    const { calls } = installFetch()
    for (const weak of ['111111', '000000', '234567']) {
      const response = await post({ currentPin: CURRENT_PIN, newPin: weak })
      expect(response.status).toBe(400)
      expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_new_code' })
    }

    for (const sequential of ['123456', '654321', '012345', '987654']) {
      const response = await post({ currentPin: '482913', newPin: sequential })
      expect(response.status).toBe(400)
      expect(await readJson(response)).toEqual({ ok: false, error: 'invalid_new_code' })
    }
    expect(calls).toHaveLength(0)
  })

  it('rejects new PINs that are not exactly six digits', async () => {
    const { calls } = installFetch()
    for (const candidate of ['12345', '1234567', '12345a', '', '12 456']) {
      const response = await post({ currentPin: CURRENT_PIN, newPin: candidate })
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

  it('returns 429 with retry-after before touching the database', async () => {
    const { calls } = installFetch({ failure: { allowed: false, retry_after: 42 } })
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('42')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await readJson(response)).toEqual({ ok: false, error: 'rate_limited' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toContain('/pin_rate_failure')
    expect(calls.some((call) => call.url.includes('/rest/v1/shop_credentials'))).toBe(false)
  })

  it('returns 503 when the credential store fails, without writing', async () => {
    const { calls } = installFetch({ credentialUnavailable: true })
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(credentialWrites(calls)).toHaveLength(0)
  })

  it('returns 503 when the credential row is unreadable', async () => {
    const { calls } = installFetch({ credential: { pin_hash: '' } })
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(credentialWrites(calls)).toHaveLength(0)
  })

  it('returns 503 when the new hash cannot be persisted', async () => {
    const { calls } = installFetch({ writeStatus: 500 })
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(credentialWrites(calls)).toHaveLength(1)
    // Attempts are only cleared after a confirmed write.
    expect(calls.some((call) => call.url.endsWith('/pin_rate_success'))).toBe(false)
  })

  it('returns 503 when neither a row nor ACCESS_CODE_HASH can verify the PIN', async () => {
    stubEnv({ ACCESS_CODE_HASH: '' })
    const { calls } = installFetch({ credential: null })
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'server_not_configured' })
    expect(credentialWrites(calls)).toHaveLength(0)
  })

  it('returns 503 before parsing when the server is not configured', async () => {
    stubEnv({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SHOP_EMAIL: '' })
    const { calls } = installFetch()
    const response = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'server_not_configured' })
    expect(calls).toHaveLength(0)
  })

  it('requires application/json', async () => {
    const { calls } = installFetch()

    const text = await post(
      { currentPin: CURRENT_PIN, newPin: NEW_PIN },
      { contentType: 'text/plain' },
    )
    expect(text.status).toBe(415)
    expect(await readJson(text)).toEqual({ ok: false, error: 'unsupported_media_type' })

    const missing = await post({ currentPin: CURRENT_PIN, newPin: NEW_PIN }, { contentType: null })
    expect(missing.status).toBe(415)
    expect(calls).toHaveLength(0)
  })

  it('rejects bodies larger than 1 KB', async () => {
    const { calls } = installFetch()
    const body = `{"currentPin":"${CURRENT_PIN}","newPin":"${NEW_PIN}","padding":"${'x'.repeat(2048)}"}`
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
