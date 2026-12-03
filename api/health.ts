/**
 * Vercel Edge function: liveness + configuration probe for Drahmi.
 *
 * Answers 200 only when every secret the app needs at runtime is configured,
 * 503 otherwise. It never reads or echoes a value, never calls Supabase, and
 * keeps the failure body generic: the endpoint is public and must stay silent
 * about which variable is missing.
 *
 * Env (server-side only, never VITE_*):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SHOP_EMAIL, SHOP_PASSWORD,
 *   ACCESS_CODE_HASH
 */
export const config = { runtime: 'edge' }

const SERVICE = 'drahmi'
const REQUIRED_ENV = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SHOP_EMAIL',
  'SHOP_PASSWORD',
  'ACCESS_CODE_HASH',
] as const

function isConfigured(): boolean {
  return REQUIRED_ENV.every((name) => (process.env[name] ?? '').trim().length > 0)
}

function json(body: Record<string, unknown>, status: number, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
      ...extra,
    },
  })
}

export default function handler(request: Request): Response {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') {
    return json({ ok: false, service: SERVICE, status: 'method_not_allowed' }, 405, {
      allow: 'GET, HEAD',
    })
  }

  const ts = new Date().toISOString()
  const configured = isConfigured()
  const body = configured
    ? { ok: true, service: SERVICE, ts }
    : { ok: false, service: SERVICE, status: 'unavailable', ts }
  const response = json(body, configured ? 200 : 503)

  // HEAD stays supported so uptime monitors can probe without a body.
  if (method === 'HEAD') {
    return new Response(null, { status: response.status, headers: response.headers })
  }
  return response
}
