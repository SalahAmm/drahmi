/**
 * Generates supabase/seed.sql from the canonical catalogue JSON.
 * Run: node scripts/generate-seed-sql.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const catalogue = JSON.parse(await readFile(path.join(root, 'src/data/catalogue.json'), 'utf8'))

const uuid = (suffix) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`
const familyOf = (model) => model.family ?? 'matelas'

const productRows = catalogue.models
  .map((model, index) => {
    const id = uuid(101 + index)
    return `    (${sqlString(id)}::uuid, ${sqlString(model.fr)}, ${sqlString(model.ar)}, ${sqlString(familyOf(model))}, ${sqlString(model.emblem)}, false, ${index})`
  })
  .join(',\n')

const variantRows = []
let variantIndex = 0
for (const [modelIndex, model] of catalogue.models.entries()) {
  const productId = uuid(101 + modelIndex)
  const availability = model.availability ?? 'stock'
  for (const [sizeIndex, size] of catalogue.sizes.entries()) {
    // A blank size means the model is not offered in it: no row, no guess.
    const price = model.prices[sizeIndex]
    if (price == null) continue
    const id = uuid(201 + variantIndex)
    variantRows.push(
      `    (${sqlString(id)}::uuid, ${sqlString(productId)}::uuid, ${sqlString(size)}, ${price}::bigint, null::bigint, ${sqlString(availability)}, ${sizeIndex === catalogue.defaultSizeIndex}, ${sizeIndex})`,
    )
    variantIndex += 1
  }
}

const mattressCount = catalogue.models.filter((model) => familyOf(model) === 'matelas').length
const bedCount = catalogue.models.filter((model) => familyOf(model) === 'lits').length

const seed = `-- Drahmi — starter catalogue: My Life Mattress ${mattressCount} matelas + ${bedCount} lits
-- ${catalogue.models.length} modèles, ${variantRows.length} tailles (catalogue.json v${catalogue.version}).
-- Requires the single shop user to exist (Supabase Auth → Users → Add user).
-- Idempotent by id. An existing production catalogue is completed on the device
-- by mergeCatalogue() and pushed through the outbox, not by this file.
--
-- All purchase costs are intentionally NULL ("Coût à définir"): only the shop
-- owner knows them. Fayda stays pending until he enters his costs in Réglages.

do $$
begin
  if not exists (select 1 from auth.users) then
    raise exception 'Create the shop user in Supabase Auth before running seed.sql';
  end if;
end;
$$;

insert into public.shop_settings (shop_id, shop_name, language, theme, currency, day_start_hour, float_da, onboarded)
select id, 'Literie & Lits', 'fr', 'system', 'da', 0, 0, false
from auth.users
order by created_at
limit 1
on conflict (shop_id) do nothing;

insert into public.products (id, shop_id, name_fr, name_ar, family, emblem, pinned, sort_order)
select
  seed.id,
  (select id from auth.users order by created_at limit 1),
  seed.name_fr,
  seed.name_ar,
  seed.family,
  seed.emblem,
  seed.pinned,
  seed.sort_order
from (
  values
${productRows}
) as seed (id, name_fr, name_ar, family, emblem, pinned, sort_order)
on conflict (id) do nothing;

insert into public.variants (
  id, shop_id, product_id, size_label, sell_price_da, cost_price_da, availability, is_default, sort_order
)
select
  seed.id,
  (select id from auth.users order by created_at limit 1),
  seed.product_id,
  seed.size_label,
  seed.sell_price_da,
  seed.cost_price_da,
  seed.availability,
  seed.is_default,
  seed.sort_order
from (
  values
${variantRows.join(',\n')}
) as seed (id, product_id, size_label, sell_price_da, cost_price_da, availability, is_default, sort_order)
on conflict (id) do nothing;
`

await writeFile(path.join(root, 'supabase/seed.sql'), seed, 'utf8')
console.log(
  `seed.sql written: ${catalogue.models.length} products (${mattressCount} matelas, ${bedCount} lits), ${variantRows.length} variants`,
)
