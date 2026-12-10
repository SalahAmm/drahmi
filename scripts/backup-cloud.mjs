#!/usr/bin/env node
/**
 * Drahmi — cloud backup (PostgREST export).
 *
 * Reads every public table the app writes, one page at a time, and writes a
 * dated JSON snapshot. The Supabase service role key comes from the
 * environment, stays server-side, and is never logged or written to disk.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backup-cloud.mjs
 *
 * Output: .backups/backup-<timestamp>.json (override the folder with BACKUP_DIR).
 * Missing secrets are not an error: the script exits 0 so forks and local runs
 * stay green. Any HTTP, network or parse failure exits 1 and leaves no partial
 * file behind.
 */
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const PAGE_SIZE = 1000
const MAX_PAGES_PER_TABLE = 10_000
const REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_BACKUP_DIR = '.backups'

/**
 * Public tables, parents first. `shop_settings` is the table behind the app's
 * "settings" entity.
 */
const TABLES = [
  { table: 'shop_settings', order: 'shop_id' },
  { table: 'products', order: 'id' },
  { table: 'variants', order: 'id' },
  // The stock ledger carries quantities only (no monetary column), but a
  // backup that skipped it would silently lose every inventory count.
  { table: 'stock_movements', order: 'id' },
  { table: 'sales', order: 'id' },
  { table: 'sale_lines', order: 'id' },
  { table: 'sale_payments', order: 'id' },
  { table: 'cash_movements', order: 'id' },
  { table: 'day_closings', order: 'id' },
]

const baseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()

if (!baseUrl || !serviceRoleKey) {
  console.log(
    'Skipping cloud backup: SUPABASE_URL and/or SUPABASE_SERVICE_ROLE_KEY is not set. ' +
      'This is expected outside CI; exiting 0.',
  )
  process.exit(0)
}

function fail(message) {
  console.error(`[backup] FAILED — ${message}`)
  process.exit(1)
}

let base
try {
  base = new URL(baseUrl)
} catch {
  fail('SUPABASE_URL is not a valid URL')
}
if (base.protocol !== 'https:' && base.protocol !== 'http:') {
  fail('SUPABASE_URL must be an http(s) URL')
}

/**
 * One PostgREST page. `Range: <start>-<end>` is the documented pagination
 * contract: Supabase answers 200/206 for a page and 416 once the range starts
 * past the last row, which is the natural end of a table.
 */
async function fetchPage(table, order, start) {
  const url = `${baseUrl}/rest/v1/${table}?select=*&order=${order}.asc`
  let response
  try {
    response = await fetch(url, {
      headers: {
        apikey: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        accept: 'application/json',
        'range-unit': 'items',
        range: `${start}-${start + PAGE_SIZE - 1}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new Error(`${table}: network error while paging`)
  }

  if (response.status === 416) return { rows: [], done: true }
  if (!response.ok) throw new Error(`${table}: PostgREST responded ${response.status}`)

  const rows = await response.json()
  if (!Array.isArray(rows)) throw new Error(`${table}: unexpected response (not a JSON array)`)
  return { rows, done: rows.length < PAGE_SIZE }
}

async function fetchTable(table, order) {
  const rows = []
  for (let page = 0; page < MAX_PAGES_PER_TABLE; page += 1) {
    const { rows: batch, done } = await fetchPage(table, order, page * PAGE_SIZE)
    rows.push(...batch)
    if (done) return rows
  }
  throw new Error(`${table}: page limit reached (${MAX_PAGES_PER_TABLE} pages)`)
}

async function main() {
  console.log(`[backup] Drahmi cloud backup started (${TABLES.length} tables)`)

  const tables = {}
  const counts = {}
  for (const { table, order } of TABLES) {
    const rows = await fetchTable(table, order)
    tables[table] = rows
    counts[table] = rows.length
    console.log(`[backup] ${table}: ${rows.length} row${rows.length === 1 ? '' : 's'}`)
  }

  const generatedAt = new Date().toISOString()
  const snapshot = { generatedAt, counts, tables }
  const fileName = `backup-${generatedAt.replace(/[:.]/g, '-')}.json`
  const backupDir = path.resolve(
    process.cwd(),
    process.env.BACKUP_DIR?.trim() || DEFAULT_BACKUP_DIR,
  )
  const target = path.join(backupDir, fileName)
  const temporary = `${target}.tmp`

  await mkdir(backupDir, { recursive: true })
  await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
  await rename(temporary, target)

  const totalRows = Object.values(counts).reduce((sum, count) => sum + count, 0)
  console.log(`[backup] Wrote ${path.relative(process.cwd(), target)} (${totalRows} rows)`)
}

main().catch((error) => {
  // Only internal, table-scoped messages are surfaced: never a key or a row.
  fail(error instanceof Error ? error.message : 'unknown error')
})
