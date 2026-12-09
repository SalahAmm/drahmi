#!/usr/bin/env node
/**
 * Drahmi — provisionne une boutique liée (vendeur) dans le projet Supabase
 * existant, avec la clé service role.
 *
 * Usage (les secrets restent dans l'environnement, jamais dans l'historique) :
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   OWNER_EMAIL=shop@drahmi.dz \
 *   LINKED_EMAIL=vendeur@drahmi.dz LINKED_PASSWORD='...' \
 *   [LINKED_LABEL='Boutique 2'] [LINKED_PIN_HASH='pbkdf2$sha256$...'] \
 *   node scripts/provision-linked-shop.mjs
 *
 * Idempotent : relançable sans doublon. Ne crée AUCUN secret, ne l'affiche
 * jamais. Le hash du code d'accès se génère avec `node scripts/hash-pin.mjs`.
 *
 * Ce que le script fait :
 *   1. trouve (ou crée) le compte auth du vendeur ;
 *   2. insère/actualise la ligne `shop_links(owner_id, linked_id, label)` ;
 *   3. si LINKED_PIN_HASH est fourni, insère/actualise `shop_credentials`.
 *
 * Il ne déploie rien et ne touche à aucune donnée de vente.
 */
import process from 'node:process'

const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
const ownerEmail = (process.env.OWNER_EMAIL ?? '').trim()
const linkedEmail = (process.env.LINKED_EMAIL ?? '').trim()
const linkedPassword = process.env.LINKED_PASSWORD ?? ''
const linkedLabel = (process.env.LINKED_LABEL ?? 'Boutique 2').trim() || 'Boutique 2'
const linkedPinHash = (process.env.LINKED_PIN_HASH ?? '').trim()

if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required')
  process.exit(1)
}
if (!ownerEmail || !linkedEmail) {
  console.error('OWNER_EMAIL and LINKED_EMAIL are required')
  process.exit(1)
}
if (ownerEmail.toLowerCase() === linkedEmail.toLowerCase()) {
  console.error('OWNER_EMAIL and LINKED_EMAIL must differ')
  process.exit(1)
}
if (!/^https?:\/\//.test(url)) {
  console.error('SUPABASE_URL must be an http(s) URL')
  process.exit(1)
}

const headers = {
  apikey: key,
  authorization: `Bearer ${key}`,
  'content-type': 'application/json',
}

async function api(path, init = {}) {
  const response = await fetch(`${url}${path}`, {
    ...init,
    headers: { ...headers, ...init.headers },
  })
  return response
}

async function listUsers() {
  const users = []
  for (let page = 1; page <= 50; page += 1) {
    const response = await api(`/auth/v1/admin/users?page=${page}&per_page=200`)
    if (!response.ok) throw new Error(`admin/users responded ${response.status}`)
    const body = await response.json()
    const batch = Array.isArray(body) ? body : (body.users ?? [])
    users.push(...batch)
    if (batch.length < 200) return users
  }
  throw new Error('admin/users page limit reached')
}

async function findOrCreateUser(email) {
  const users = await listUsers()
  const existing = users.find(
    (user) => String(user.email ?? '').toLowerCase() === email.toLowerCase(),
  )
  if (existing) return { id: existing.id, created: false }

  if (!linkedPassword) {
    throw new Error(`no auth user for ${email} and LINKED_PASSWORD is not set`)
  }
  const response = await api('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email, password: linkedPassword, email_confirm: true }),
  })
  if (!response.ok) throw new Error(`admin/users create responded ${response.status}`)
  const body = await response.json()
  if (!body?.id) throw new Error('admin/users create returned no id')
  return { id: body.id, created: true }
}

async function upsert(table, conflict, row) {
  const response = await api(`/rest/v1/${table}?on_conflict=${conflict}`, {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([row]),
  })
  if (!response.ok) throw new Error(`${table} upsert responded ${response.status}`)
}

async function main() {
  console.log('[linked] resolving accounts')
  const owner = await findOrCreateUser(ownerEmail)
  const linked = await findOrCreateUser(linkedEmail)

  if (owner.id === linked.id) throw new Error('owner and linked shop resolved to the same account')

  console.log('[linked] linking shops')
  await upsert('shop_links', 'owner_id,linked_id', {
    owner_id: owner.id,
    linked_id: linked.id,
    label: linkedLabel,
  })

  let credentials = 'skipped (LINKED_PIN_HASH not set)'
  if (linkedPinHash) {
    if (!/^pbkdf2\$sha256\$\d+\$[0-9a-f]+\$[0-9a-f]+$/.test(linkedPinHash)) {
      throw new Error('LINKED_PIN_HASH is not a pbkdf2 hash (node scripts/hash-pin.mjs <6 digits>)')
    }
    await upsert('shop_credentials', 'shop_email', {
      shop_email: linkedEmail,
      pin_hash: linkedPinHash,
      updated_at: new Date().toISOString(),
    })
    credentials = 'written'
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        owner: { email: ownerEmail, id: owner.id, created: owner.created },
        linked: { email: linkedEmail, id: linked.id, created: linked.created, label: linkedLabel },
        pin_credentials: credentials,
        next: [
          'Create the Vercel project "drahmi-vendeur" from the same repository.',
          'Set VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_ROLE=vendeur.',
          'Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.',
          'Set SHOP_EMAIL / SHOP_PASSWORD / ACCESS_CODE_HASH for the linked shop only.',
          'Never copy the owner credentials into that project.',
          'Run scripts/verify-linked-shop.mjs before installing the app.',
        ],
      },
      null,
      2,
    ),
  )
}

main().catch((error) => {
  // Only internal, non-secret messages are surfaced.
  console.error(`[linked] FAILED — ${error instanceof Error ? error.message : 'unknown error'}`)
  process.exit(1)
})
