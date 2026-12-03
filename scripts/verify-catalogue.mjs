#!/usr/bin/env node
/**
 * Verifies the production catalogue against src/data/catalogue.json.
 * Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 * Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/verify-catalogue.mjs
 */
import { readFile } from 'node:fs/promises'

const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '')
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required')
  process.exit(1)
}
const catalogue = JSON.parse(
  await readFile(new URL('../src/data/catalogue.json', import.meta.url), 'utf8'),
)
const headers = { apikey: key, authorization: `Bearer ${key}` }

const settings = await (
  await fetch(`${url}/rest/v1/shop_settings?select=shop_id,shop_name&limit=5`, { headers })
).json()
const shop = settings.find((row) => row.shop_name === 'Literie & Lits')
if (!shop) throw new Error('Shop not found')

const products = await (
  await fetch(`${url}/rest/v1/products?select=id,name_fr&shop_id=eq.${shop.shop_id}`, { headers })
).json()
const variants = await (
  await fetch(
    `${url}/rest/v1/variants?select=product_id,size_label,sell_price_da,cost_price_da&shop_id=eq.${shop.shop_id}`,
    { headers },
  )
).json()

const failures = []
if (products.length !== catalogue.models.length) {
  failures.push(`products: ${products.length} != ${catalogue.models.length}`)
}
if (variants.length !== catalogue.models.length * catalogue.sizes.length) {
  failures.push(
    `variants: ${variants.length} != ${catalogue.models.length * catalogue.sizes.length}`,
  )
}

const byProduct = new Map(products.map((product) => [product.id, product.name_fr]))
const actual = new Map()
for (const variant of variants) {
  const name = byProduct.get(variant.product_id)
  actual.set(`${name}|${variant.size_label}`, variant)
  if (variant.cost_price_da !== null) {
    failures.push(`${name} ${variant.size_label} has an invented cost`)
  }
}

for (const model of catalogue.models) {
  for (const [index, size] of catalogue.sizes.entries()) {
    const variant = actual.get(`${model.fr}|${size}`)
    if (!variant) {
      failures.push(`missing ${model.fr} ${size}`)
      continue
    }
    if (variant.sell_price_da !== model.prices[index]) {
      failures.push(`${model.fr} ${size}: ${variant.sell_price_da} != ${model.prices[index]}`)
    }
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(
  `catalogue OK: ${products.length} models, ${variants.length} variants, all costs null, prices match`,
)
