/**
 * Vercel Edge function: verifies the 7-digit shop code, then returns a real
 * Supabase session for the single shop account.
 *
 * Env (server-side only, never VITE_*):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SHOP_EMAIL, SHOP_PASSWORD,
 *   ACCESS_CODE_HASH = pbkdf2$sha256$210000$<saltHex>$<hashHex>
 *
 * Generate the hash with `node scripts/hash-pin.mjs 1234567`.
 */
export const config = { runtime: 'edge' }

const PIN_PATTERN = /^\d{7}$/
const MAX_ATTEMPTS = 6
const WINDOW_MS = 60_000
const COOLDOWN_MS = 60_000

interface Attempt {
  count: number
  windowStart: number
  blockedUntil: number
}

const attempts = new Map<string, Attempt>()

function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'
}

function rateLimited(ip: string): boolean {
  const now = Date.now()
  const current = attempts.get(ip)
  if (!current) return false
  if (current.blockedUntil > now) return true
  if (now - current.windowStart > WINDOW_MS) {
    attempts.delete(ip)
    return false
  }
  return current.count >= MAX_ATTEMPTS
}

function registerFailure(ip: string): void {
  const now = Date.now()
  const current = attempts.get(ip)
  if (!current || now - current.windowStart > WINDOW_MS) {
    attempts.set(ip, { count: 1, windowStart: now, blockedUntil: 0 })
    return
  }
  current.count += 1
  if (current.count >= MAX_ATTEMPTS) current.blockedUntil = now + COOLDOWN_MS
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

async function verifyCode(pin: string, stored: string): Promise<boolean> {
  const [scheme, hashName, iterationsRaw, saltHex, expectedHex] = stored.split('$')
  if (scheme !== 'pbkdf2' || hashName !== 'sha256' || !iterationsRaw || !saltHex || !expectedHex) {
    return false
  }
  const iterations = Number.parseInt(iterationsRaw, 10)
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToBytes(saltHex),
      iterations,
    },
    key,
    256,
  )
  const actual = new Uint8Array(bits)
  const expected = hexToBytes(expectedHex)
  if (actual.length !== expected.length) return false
  let difference = 0
  for (let index = 0; index < actual.length; index += 1) {
    difference |= (actual[index] ?? 0) ^ (expected[index] ?? 0)
  }
  return difference === 0
}

async function signIn(): Promise<Response> {
  const supabaseUrl = process.env.SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY
  const email = process.env.SHOP_EMAIL
  const password = process.env.SHOP_PASSWORD
  if (!supabaseUrl || !anonKey || !email || !password) {
    return new Response(JSON.stringify({ error: 'server_not_configured' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    })
  }

  const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) {
    return new Response(JSON.stringify({ error: 'auth_failed' }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    })
  }

  const session = (await response.json()) as {
    access_token?: string
    refresh_token?: string
    expires_at?: number
    expires_in?: number
    user?: { id?: string }
  }
  if (!session.access_token) {
    return new Response(JSON.stringify({ error: 'auth_failed' }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    })
  }

  return new Response(
    JSON.stringify({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at:
        session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600),
      user: { id: session.user?.id },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { 'content-type': 'application/json' },
    })
  }

  const ip = clientIp(request)
  if (rateLimited(ip)) {
    return new Response(JSON.stringify({ error: 'rate_limited' }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '60' },
    })
  }

  let pin = ''
  try {
    const body = (await request.json()) as { pin?: unknown }
    pin = typeof body.pin === 'string' ? body.pin : ''
  } catch {
    pin = ''
  }

  if (!PIN_PATTERN.test(pin)) {
    registerFailure(ip)
    return new Response(JSON.stringify({ error: 'invalid_code' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }

  const stored = process.env.ACCESS_CODE_HASH ?? ''
  const valid = stored ? await verifyCode(pin, stored) : false
  if (!valid) {
    registerFailure(ip)
    return new Response(JSON.stringify({ error: 'invalid_code' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }

  attempts.delete(ip)
  const response = await signIn()
  const body = (await response.json()) as Record<string, unknown>
  if (!response.ok && typeof body === 'object') {
    return new Response(JSON.stringify({ ok: false, ...body }), {
      status: response.status,
      headers: { 'content-type': 'application/json' },
    })
  }
  return new Response(JSON.stringify({ ok: true, ...body }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}
