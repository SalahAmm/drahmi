#!/usr/bin/env node
/**
 * Backfills public.shop_credentials from an existing ACCESS_CODE_HASH.
 * Run once after migration 004, per shop email.
 *
 * Usage:
 *   SHOP_EMAIL=boutique@drahmi.dz \
 *   ACCESS_CODE_HASH='pbkdf2$...' \
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/backfill-pin-credential.mjs
 */
const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const email = (process.env.SHOP_EMAIL || '').trim()
const pinHash = process.env.ACCESS_CODE_HASH || ''

if (!url || !serviceKey || !email || !pinHash) {
  console.error(
    'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SHOP_EMAIL and ACCESS_CODE_HASH are required',
  )
  process.exit(1)
}
if (!/^pbkdf2\$sha256\$\d+\$[0-9a-f]+\$[0-9a-f]+$/.test(pinHash)) {
  console.error('ACCESS_CODE_HASH format looks invalid')
  process.exit(1)
}

const response = await fetch(`${url}/rest/v1/shop_credentials?on_conflict=shop_email`, {
  method: 'POST',
  headers: {
    apikey: serviceKey,
    authorization: `Bearer ${serviceKey}`,
    'content-type': 'application/json',
    prefer: 'resolution=merge-duplicates,return=minimal',
  },
  body: JSON.stringify({
    shop_email: email,
    pin_hash: pinHash,
    updated_at: new Date().toISOString(),
  }),
})
if (!response.ok) {
  console.error('backfill failed:', response.status)
  process.exit(1)
}

const check = await fetch(
  `${url}/rest/v1/shop_credentials?select=shop_email,updated_at&shop_email=eq.${encodeURIComponent(email)}`,
  { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } },
)
if (!check.ok) {
  console.error('verification failed:', check.status)
  process.exit(1)
}
const rows = await check.json()
if (rows[0]?.shop_email !== email) {
  console.error('credential row missing after backfill')
  process.exit(1)
}
console.log(`credential backfilled for ${email}`)
