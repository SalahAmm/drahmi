import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import handler, { hashIp, verifyCode } from '../../api/verify-pin'
import { hashPin } from '../../api/_lib/pin'

// Generated with scripts/hash-pin.mjs style output: PIN 123456, fixed salt.
const CORRECT_PIN = '123456'
const CORRECT_HASH =
  'pbkdf2$sha256$210000$00112233445566778899aabbccddeeff$53e4107d602dab1f28023566252fa14d98a72a96a547da4bc64a80b32e087164'
const BASE_URL = 'https://project.supabase.co'
const ENDPOINT = 'https://drahmi.test/api/verify-pin'
const DEFAULT_IP = '203.0.113.7'
const SIGN_IN_BODY = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  expires_at: 1_893_456_000,
  user: { id: 'user-1' },
}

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
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    SHOP_EMAIL: 'shop@drahmi.local',
    SHOP_PASSWORD: 'shop-password',
    ACCESS_CODE_HASH: CORRECT_HASH,
    ...overrides,
  }
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
}

interface LoggedCall {
  url: string
  init: RequestInit
}

interface FetchScenario {
  check?: unknown
  failure?: unknown
  success?: unknown
  credential?: { pin_hash: string } | null
  credentialUnavailable?: boolean
  credentialStatus?: number
  signIn?: { status: number; body: unknown }
  rateUnavailable?: boolean
  authUnavailable?: boolean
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
      if (scenario.credentialStatus !== undefined) {
        return new Response(JSON.stringify({ message: 'unavailable' }), {
          status: scenario.credentialStatus,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (method === 'GET') return reply(scenario.credential ? [scenario.credential] : [])
      return reply({})
    }
    if (url.endsWith('/rest/v1/rpc/pin_rate_check')) {
      if (scenario.rateUnavailable) throw new Error('rate service unavailable')
      return reply(scenario.check ?? { allowed: true, retry_after: 0 })
    }
    if (url.endsWith('/rest/v1/rpc/pin_rate_failure')) {
      if (scenario.rateUnavailable) throw new Error('rate service unavailable')
      return reply(scenario.failure ?? { allowed: true, retry_after: 0 })
    }
    if (url.endsWith('/rest/v1/rpc/pin_rate_success')) {
      if (scenario.rateUnavailable) throw new Error('rate service unavailable')
      return reply(scenario.success ?? { allowed: true, retry_after: 0 })
    }
    if (url.includes('/auth/v1/token?grant_type=password')) {
      if (scenario.authUnavailable) throw new Error('auth service unavailable')
      const signIn = scenario.signIn ?? { status: 200, body: SIGN_IN_BODY }
      return new Response(JSON.stringify(signIn.body), {
        status: signIn.status,
        headers: { 'content-type': 'application/json' },
      })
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

beforeEach(() => {
  stubEnv()
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('verifyCode', () => {
  it('accepts the correct PIN for a well-formed stored hash', async () => {
    await expect(verifyCode(CORRECT_PIN, CORRECT_HASH)).resolves.toBe(true)
  })

  it('rejects a wrong PIN', async () => {
    await expect(verifyCode('7654321', CORRECT_HASH)).resolves.toBe(false)
    await expect(verifyCode('0000000', CORRECT_HASH)).resolves.toBe(false)
  })

  it('rejects malformed stored hashes without throwing', async () => {
    const malformed = [
      '',
      'not-a-hash',
      'pbkdf2$sha256$210000$00112233445566778899aabbccddeeff',
      'pbkdf2$sha512$210000$00112233445566778899aabbccddeeff$2e352747a644d9e4918e4888c132c7263e20a89ea077d2ffade567d19bb4050e',
      'pbkdf2$sha256$not-a-number$00112233445566778899aabbccddeeff$2e352747a644d9e4918e4888c132c7263e20a89ea077d2ffade567d19bb4050e',
      'pbkdf2$sha256$210000$zz$2e352747a644d9e4918e4888c132c7263e20a89ea077d2ffade567d19bb4050e',
      'pbkdf2$sha256$210000$00112233445566778899aabbccddeeff$00',
      'pbkdf2$sha256$99999999$00112233445566778899aabbccddeeff$2e352747a644d9e4918e4888c132c7263e20a89ea077d2ffade567d19bb4050e',
    ]
    for (const stored of malformed) {
      await expect(verifyCode(CORRECT_PIN, stored)).resolves.toBe(false)
    }
  })

  it('rejects PINs that are not exactly six digits', async () => {
    await expect(verifyCode('12345', CORRECT_HASH)).resolves.toBe(false)
    await expect(verifyCode('1234567', CORRECT_HASH)).resolves.toBe(false)
    await expect(verifyCode('12345a', CORRECT_HASH)).resolves.toBe(false)
    await expect(verifyCode('123456\n', CORRECT_HASH)).resolves.toBe(false)
  })
})

describe('hashIp', () => {
  it('returns a stable opaque SHA-256 digest salted by the secret', async () => {
    const digest = await hashIp(DEFAULT_IP, CORRECT_HASH)
    expect(digest).toMatch(/^[0-9a-f]{64}$/)
    expect(digest).not.toContain(DEFAULT_IP)
    expect(await hashIp(DEFAULT_IP, CORRECT_HASH)).toBe(digest)
    expect(await hashIp(DEFAULT_IP, 'another-secret')).not.toBe(digest)
    expect(await hashIp('198.51.100.9', CORRECT_HASH)).not.toBe(digest)
  })
})

describe('POST /api/verify-pin', () => {
  it('returns the Supabase session for the correct PIN, using only hashed IPs', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
    ]
    const { calls } = installFetch()
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true, ...SIGN_IN_BODY })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()

    const rpcNames = calls
      .filter((call) => call.url.includes('/rest/v1/rpc/'))
      .map((call) => call.url.split('/').pop())
    expect(rpcNames).toEqual(['pin_rate_failure', 'pin_rate_success'])
    expect(calls.some((call) => call.url.includes('/auth/v1/token?grant_type=password'))).toBe(true)

    const expectedHash = await hashIp(DEFAULT_IP, CORRECT_HASH)
    for (const call of calls.filter((entry) => entry.url.includes('/rest/v1/rpc/'))) {
      expect(JSON.parse(serializedBody(call))).toEqual({ p_ip_hash: expectedHash })
      const headers = new Headers(call.init.headers)
      expect(headers.get('apikey')).toBe('service-role-key')
      expect(headers.get('authorization')).toBe('Bearer service-role-key')
    }
    const signInCall = calls.find((call) => call.url.includes('/auth/v1/token'))
    expect(new Headers(signInCall?.init.headers).get('apikey')).toBe('anon-key')
    for (const call of calls) {
      expect(call.url).not.toContain(DEFAULT_IP)
      expect(serializedBody(call)).not.toContain(DEFAULT_IP)
      expect(serializedBody(call)).not.toContain(CORRECT_PIN)
    }

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
  })

  it('records one failure for a wrong PIN and never signs in', async () => {
    const { calls } = installFetch()
    const response = await post({ pin: '0000000' })

    expect(response.status).toBe(401)
    expect(await readJson(response)).toEqual({ error: 'invalid_code' })
    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
    expect(calls.some((call) => call.url.endsWith('/pin_rate_success'))).toBe(false)

    const failure = calls.find((call) => call.url.endsWith('/pin_rate_failure'))
    expect(failure).toBeDefined()
    expect(JSON.parse(serializedBody(failure as LoggedCall))).toEqual({
      p_ip_hash: await hashIp(DEFAULT_IP, CORRECT_HASH),
    })
    for (const call of calls) {
      expect(serializedBody(call)).not.toContain(DEFAULT_IP)
    }
  })

  it('counts an invalid payload as a failure but keeps the error body generic', async () => {
    const { calls } = installFetch()
    const response = await post(undefined, { body: '{"pin":' })

    expect(response.status).toBe(400)
    expect(await readJson(response)).toEqual({ error: 'invalid_request' })
    expect(calls.some((call) => call.url.endsWith('/pin_rate_failure'))).toBe(true)
    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
  })

  it('returns 429 with retry-after when the durable check blocks', async () => {
    const { calls } = installFetch({ failure: { allowed: false, retry_after: 42 } })
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('42')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await readJson(response)).toEqual({ error: 'rate_limited' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toContain('/pin_rate_failure')
  })

  it('falls back to the in-memory limiter when the rate RPC is unavailable', async () => {
    const { calls } = installFetch({ rateUnavailable: true })
    const ip = '198.51.100.23'

    for (let index = 0; index < 5; index += 1) {
      const response = await post({ pin: '0000000' }, { ip })
      expect(response.status).toBe(401)
    }
    const blocked = await post({ pin: '0000000' }, { ip })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
    for (const call of calls) expect(serializedBody(call)).not.toContain(ip)
  })

  it('uses the in-memory limiter when the service role is not configured', async () => {
    stubEnv({ SUPABASE_SERVICE_ROLE_KEY: '' })
    const { calls } = installFetch()
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(200)
    expect(calls.some((call) => call.url.includes('/rest/v1/rpc/'))).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toContain('/auth/v1/token')
  })

  it('keeps 503 server_not_configured when the sign-in env is missing', async () => {
    stubEnv({ SUPABASE_URL: '', SUPABASE_ANON_KEY: '', SHOP_EMAIL: '', SHOP_PASSWORD: '' })
    const { calls } = installFetch()
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'server_not_configured' })
    expect(calls).toHaveLength(0)
  })

  it('fails closed when ACCESS_CODE_HASH is missing', async () => {
    stubEnv({ ACCESS_CODE_HASH: '' })
    const { calls } = installFetch()
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(401)
    expect(await readJson(response)).toEqual({ error: 'invalid_code' })
    // The bootstrap hash is missing and there is no credential row, so the
    // function must not be able to verify anything: it never signs in.
    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
  })

  it('returns a generic auth_failed body without leaking session details', async () => {
    const { calls } = installFetch({
      signIn: { status: 401, body: { code: 'invalid_credentials', msg: 'leaky detail' } },
    })
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(502)
    const body = await readJson(response)
    expect(body).toEqual({ ok: false, error: 'auth_failed' })
    expect(JSON.stringify(body)).not.toContain('leaky detail')
    expect(calls.some((call) => call.url.endsWith('/pin_rate_success'))).toBe(true)
  })

  it('requires application/json', async () => {
    const { calls } = installFetch()

    const text = await post({ pin: CORRECT_PIN }, { contentType: 'text/plain' })
    expect(text.status).toBe(415)
    expect(await readJson(text)).toEqual({ error: 'unsupported_media_type' })

    const missing = await post({ pin: CORRECT_PIN }, { contentType: null })
    expect(missing.status).toBe(415)

    expect(calls).toHaveLength(0)
  })

  it('rejects bodies larger than 1 KB without verifying or signing in', async () => {
    const { calls } = installFetch()
    const body = `{"pin":"123456","padding":"${'x'.repeat(2048)}"}`
    const response = await post(undefined, { body })

    expect(response.status).toBe(413)
    expect(await readJson(response)).toEqual({ error: 'invalid_request' })
    expect(calls.some((call) => call.url.endsWith('/pin_rate_failure'))).toBe(true)
    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
  })

  it('is POST-only and does not advertise CORS', async () => {
    installFetch()
    const response = await handler(new Request(ENDPOINT, { method: 'GET' }))

    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('POST')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(await readJson(response)).toEqual({ error: 'method_not_allowed' })
  })

  it('verifies against the shop_credentials row and ignores ACCESS_CODE_HASH', async () => {
    const envHash = await hashPin('999999')
    stubEnv({ ACCESS_CODE_HASH: envHash })
    installFetch({ credential: { pin_hash: CORRECT_HASH } })

    const response = await post({ pin: CORRECT_PIN })
    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true, ...SIGN_IN_BODY })

    // Even though the environment hash is a valid hash for another PIN, the
    // database row wins: "999999" is rejected.
    const rejected = await post({ pin: '999999' })
    expect(rejected.status).toBe(401)
    expect(await readJson(rejected)).toEqual({ error: 'invalid_code' })
  })

  it('bootstraps from ACCESS_CODE_HASH while no credential row exists', async () => {
    const { calls } = installFetch({ credential: null })
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(200)
    const credentialRead = calls.find((call) => call.url.includes('/rest/v1/shop_credentials'))
    expect(credentialRead).toBeDefined()
    const headers = new Headers(credentialRead?.init.headers)
    expect(headers.get('apikey')).toBe('service-role-key')
    expect(headers.get('authorization')).toBe('Bearer service-role-key')
  })

  it('uses the credential row even when ACCESS_CODE_HASH is absent', async () => {
    stubEnv({ ACCESS_CODE_HASH: '' })
    installFetch({ credential: { pin_hash: CORRECT_HASH } })

    const response = await post({ pin: CORRECT_PIN })
    expect(response.status).toBe(200)
    expect(await readJson(response)).toEqual({ ok: true, ...SIGN_IN_BODY })
  })

  it('returns 503 and never falls back to ACCESS_CODE_HASH when the credential store fails', async () => {
    const { calls } = installFetch({ credentialUnavailable: true })
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(calls.some((call) => call.url.includes('/auth/v1/token'))).toBe(false)
    expect(calls.some((call) => call.url.endsWith('/pin_rate_success'))).toBe(false)
  })

  it('returns 503 when the credential row is unreadable', async () => {
    installFetch({ credential: { pin_hash: '' } })
    const response = await post({ pin: CORRECT_PIN })

    expect(response.status).toBe(503)
    expect(await readJson(response)).toEqual({ ok: false, error: 'service_unavailable' })
  })
})
