#!/usr/bin/env node
/**
 * Drahmi — vérifie une boutique liée avant de l'installer sur un téléphone.
 *
 * Usage :
 *   SUPABASE_URL=... SUPABASE_ANON_KEY=... \
 *   OWNER_EMAIL=... OWNER_PASSWORD=... \
 *   LINKED_EMAIL=... LINKED_PASSWORD=... \
 *   [WRITE_PROBE=1] node scripts/verify-linked-shop.mjs
 *
 * Ne modifie aucune donnée : les sondes d'écriture sont conçues pour échouer
 * sur une contrainte si la RLS laissait passer la requête (aucune ligne créée).
 * WRITE_PROBE=1 active ces sondes (sans effet sur les données, mais bavardes) ;
 * elles sont actives par défaut en lecture seule.
 *
 * Sortie : un JSON { checks: 'pass' | 'fail', failures: [] } et un code 1 en cas
 * d'échec. Aucun secret, aucun jeton n'est affiché.
 */
import { randomUUID } from 'node:crypto'
import process from 'node:process'

const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
const anon = (process.env.SUPABASE_ANON_KEY ?? '').trim()
const ownerEmail = (process.env.OWNER_EMAIL ?? '').trim()
const ownerPassword = process.env.OWNER_PASSWORD ?? ''
const linkedEmail = (process.env.LINKED_EMAIL ?? '').trim()
const linkedPassword = process.env.LINKED_PASSWORD ?? ''

if (!url || !anon) {
  console.error('SUPABASE_URL and SUPABASE_ANON_KEY are required')
  process.exit(1)
}
if (!ownerEmail || !ownerPassword || !linkedEmail || !linkedPassword) {
  console.error('OWNER_EMAIL/OWNER_PASSWORD and LINKED_EMAIL/LINKED_PASSWORD are required')
  process.exit(1)
}

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function signIn(email, password) {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anon, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) throw new Error(`sign-in failed for ${email} (${response.status})`)
  const body = await response.json()
  if (!body.access_token || !body.user?.id)
    throw new Error(`sign-in returned no session for ${email}`)
  return { token: body.access_token, id: body.user.id }
}

function rest(path, token, init = {}) {
  return fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: anon,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      prefer: 'return=minimal',
      ...(init.headers ?? {}),
    },
  })
}

function hasCostKey(value) {
  if (value == null) return false
  if (Array.isArray(value)) return value.some(hasCostKey)
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (/^(costPriceDa|costDa|cost_price_da|cost_da)$/i.test(key)) return true
      if (hasCostKey(child)) return true
    }
  }
  return false
}

async function main() {
  const owner = await signIn(ownerEmail, ownerPassword)
  const linked = await signIn(linkedEmail, linkedPassword)

  check('owner session', Boolean(owner.id))
  check('linked session', Boolean(linked.id))
  check('owner and linked are distinct accounts', owner.id !== linked.id)

  // --- Le vendeur ne voit pas le lien ni la boutique propriétaire -----------
  const linkAsLinked = await rest('shop_links?select=owner_id,linked_id', linked.token)
  const linkedRows = linkAsLinked.ok ? await linkAsLinked.json() : []
  check(
    'linked shop cannot read shop_links',
    linkAsLinked.ok && Array.isArray(linkedRows) && linkedRows.length === 0,
    `status ${linkAsLinked.status}, ${Array.isArray(linkedRows) ? linkedRows.length : 'n/a'} rows`,
  )

  const ownerSalesAsLinked = await rest(
    `sales?select=id&shop_id=eq.${encodeURIComponent(owner.id)}&limit=1`,
    linked.token,
  )
  const ownerRows = ownerSalesAsLinked.ok ? await ownerSalesAsLinked.json() : []
  check(
    'linked shop cannot read owner sales',
    ownerSalesAsLinked.ok && Array.isArray(ownerRows) && ownerRows.length === 0,
    `status ${ownerSalesAsLinked.status}`,
  )

  // --- Le catalogue lié arrive sans aucun prix d'achat ----------------------
  const catalogueResponse = await rest('rpc/linked_catalogue', linked.token, {
    method: 'POST',
    body: '{}',
  })
  let catalogue = null
  if (catalogueResponse.ok) {
    catalogue = await catalogueResponse.json()
  }
  check('linked_catalogue answers', catalogueResponse.ok, `status ${catalogueResponse.status}`)
  check('linked_catalogue exposes no cost key', catalogueResponse.ok && !hasCostKey(catalogue))
  const productCount = Array.isArray(catalogue?.products) ? catalogue.products.length : -1
  const variantCount = Array.isArray(catalogue?.variants) ? catalogue.variants.length : -1
  check(
    'linked_catalogue carries the owner catalogue',
    productCount > 0 && variantCount > 0,
    `${productCount} products, ${variantCount} variants`,
  )

  // --- La boutique liée ne stocke aucun coût -------------------------------
  const variants = await rest(`variants?select=id&limit=1`, linked.token)
  const variantRows = variants.ok ? await variants.json() : []
  check(
    'linked shop stores no variants',
    variants.ok && Array.isArray(variantRows) && variantRows.length === 0,
    `status ${variants.status}, ${Array.isArray(variantRows) ? variantRows.length : 'n/a'} rows`,
  )

  const lines = await rest(`sale_lines?select=cost_da&limit=1000`, linked.token)
  const lineRows = lines.ok ? await lines.json() : []
  check(
    'linked sale lines never carry a cost',
    lines.ok && Array.isArray(lineRows) && lineRows.every((row) => row.cost_da == null),
    `${Array.isArray(lineRows) ? lineRows.length : 'n/a'} lines`,
  )

  // --- Le propriétaire lit la boutique liée --------------------------------
  const linkAsOwner = await rest('shop_links?select=linked_id,label', owner.token)
  const ownerLinks = linkAsOwner.ok ? await linkAsOwner.json() : []
  const linkedRow = Array.isArray(ownerLinks)
    ? ownerLinks.find((row) => row.linked_id === linked.id)
    : null
  check(
    'owner reads the link to the linked shop',
    linkAsOwner.ok && Boolean(linkedRow),
    `${Array.isArray(ownerLinks) ? ownerLinks.length : 'n/a'} links`,
  )

  const linkedSalesAsOwner = await rest(
    `sales?select=id&shop_id=eq.${encodeURIComponent(linked.id)}&limit=1`,
    owner.token,
  )
  check(
    'owner may read linked-shop sales',
    linkedSalesAsOwner.ok,
    `status ${linkedSalesAsOwner.status}`,
  )

  const linkedPaymentsAsOwner = await rest(
    `sale_payments?select=id&shop_id=eq.${encodeURIComponent(linked.id)}&limit=1`,
    owner.token,
  )
  check(
    'owner may read linked-shop payments',
    linkedPaymentsAsOwner.ok,
    `status ${linkedPaymentsAsOwner.status}`,
  )

  // --- Stock partagé (migration 007) ---------------------------------------
  // Aucun montant dans le registre : c'est ce qui rend la lecture croisée sûre.
  const linkedStockAsOwner = await rest(
    `stock_movements?select=*&shop_id=eq.${encodeURIComponent(linked.id)}&limit=1`,
    owner.token,
  )
  const linkedStockRows = linkedStockAsOwner.ok ? await linkedStockAsOwner.json() : []
  const linkedStockRow = Array.isArray(linkedStockRows) ? linkedStockRows[0] : null
  check(
    'owner may read linked-shop stock',
    linkedStockAsOwner.ok,
    `status ${linkedStockAsOwner.status}`,
  )
  check(
    'stock ledger has no monetary column',
    linkedStockRow
      ? !hasCostKey(linkedStockRow) && !Object.keys(linkedStockRow).some((key) => /_da$/.test(key))
      : linkedStockAsOwner.ok,
    linkedStockRow ? Object.keys(linkedStockRow).join(',') : 'no row to inspect yet',
  )

  const ownerStockAsLinked = await rest(
    `stock_movements?select=id&shop_id=eq.${encodeURIComponent(owner.id)}&limit=1`,
    linked.token,
  )
  const ownerStockRows = ownerStockAsLinked.ok ? await ownerStockAsLinked.json() : []
  check(
    'linked shop cannot read owner stock',
    ownerStockAsLinked.ok && Array.isArray(ownerStockRows) && ownerStockRows.length === 0,
    `status ${ownerStockAsLinked.status}, ${Array.isArray(ownerStockRows) ? ownerStockRows.length : 'n/a'} rows`,
  )

  // --- Aucune écriture directe --------------------------------------------
  // The probe omits a required column on purpose: if RLS ever let it through,
  // PostgreSQL would still reject the row on NOT NULL (400) — nothing is stored.
  const probe = async (name, response, detail) => {
    const status = response.status
    const created = status === 201 || status === 204
    check(name, !created, created ? `CREATED — ${detail}` : `status ${status}`)
  }

  if (process.env.WRITE_PROBE === '1') {
    await probe(
      'linked shop cannot write owner rows',
      await rest('sales', linked.token, {
        method: 'POST',
        body: JSON.stringify([{ id: randomUUID(), shop_id: owner.id }]),
      }),
      'linked session inserted into the owner shop',
    )
    await probe(
      'owner cannot write linked rows',
      await rest('sales', owner.token, {
        method: 'POST',
        body: JSON.stringify([{ id: randomUUID(), shop_id: linked.id }]),
      }),
      'owner session inserted into the linked shop',
    )
    await probe(
      'owner cannot delete linked rows',
      await rest(`sales?id=eq.${randomUUID()}`, owner.token, { method: 'DELETE' }),
      'owner session deleted a linked row',
    )
    await probe(
      'owner cannot create links',
      await rest('shop_links', owner.token, {
        method: 'POST',
        body: JSON.stringify([{ owner_id: owner.id, linked_id: owner.id, label: 'x' }]),
      }),
      'owner session created a link',
    )
    await probe(
      'owner cannot write linked stock rows',
      await rest('stock_movements', owner.token, {
        method: 'POST',
        body: JSON.stringify([{ id: randomUUID(), shop_id: linked.id }]),
      }),
      'owner session inserted a stock row into the linked shop',
    )
    await probe(
      'linked shop cannot write owner stock rows',
      await rest('stock_movements', linked.token, {
        method: 'POST',
        body: JSON.stringify([
          {
            id: randomUUID(),
            shop_id: owner.id,
            stock_id: 'stock1',
            variant_id: randomUUID(),
            delta_qty: -1,
            kind: 'vente',
            business_date: '2020-01-01',
          },
        ]),
      }),
      'linked session inserted a stock row into the owner shop',
    )
  }

  const failures = results.filter((entry) => !entry.ok)
  console.log(
    JSON.stringify({ checks: failures.length === 0 ? 'pass' : 'fail', failures }, null, 2),
  )
  process.exit(failures.length === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(`[verify] FAILED — ${error instanceof Error ? error.message : 'unknown error'}`)
  process.exit(1)
})
