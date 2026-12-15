#!/usr/bin/env node
/**
 * Drahmi — backup/restore drill (local build, PIN 123456).
 *
 * Proves the disaster path end-to-end through the real UI:
 *   1. guided first count (7) on the Stock home;
 *   2. Réglages → Exporter une copie (real download, JSON parsed and checked);
 *   3. the whole local database is destroyed (IndexedDB deleted, storage cleared);
 *   4. fresh unlock + onboarding on the empty device;
 *   5. Réglages → Importer le fichier → confirmation;
 *   6. the counted quantity (7) is read back on the Stock sheet.
 *
 * Usage: node scripts/qa-restore-drill.mjs   (or npm run qa:restore)
 * Exit 0 = restored quantity verified. Artifacts in .qa-screenshots/.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

import { chromium } from '@playwright/test'

const PORT = 4182
const BASE = `http://localhost:${PORT}`
const OUT = path.join(process.cwd(), '.qa-screenshots')
const failures = []
const check = (condition, label) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) failures.push(label)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function buildLocal() {
  const child = spawnSync('npm', ['run', 'build'], {
    shell: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_ANON_KEY: '',
      VITE_ALLOW_LOCAL: '1',
      VITE_ROLE: '',
    },
  })
  if (child.status !== 0) throw new Error(`local build failed (${child.status})`)
}

function startPreview() {
  const viteBin = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js')
  return spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'],
    {
      stdio: 'ignore',
      env: process.env,
    },
  )
}

async function waitForServer() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      const r = await fetch(BASE, { cache: 'no-store' })
      if (r.ok) return
    } catch {
      /* not ready */
    }
    await wait(400)
  }
  throw new Error('preview server did not start')
}

async function tapPin(page, pin) {
  for (const digit of pin) {
    await page
      .getByRole('button', { name: digit, exact: true })
      .filter({ visible: true })
      .first()
      .click()
    await wait(60)
  }
}

async function unlockAndOnboard(page) {
  await page.getByText('Entrez votre code').waitFor({ timeout: 20_000 })
  await tapPin(page, '123456')
  await page.waitForTimeout(900)
  const start = page.getByRole('button', { name: /^Commencer$/ })
  if (await start.isVisible().catch(() => false)) {
    await page
      .getByRole('button', { name: /Français/ })
      .first()
      .click()
      .catch(() => undefined)
    await start.click()
    await page.getByRole('button', { name: /^Suivant$/ }).click()
    await page.getByRole('button', { name: /^Suivant$/ }).click()
    await page.getByRole('button', { name: /Commencer à vendre/ }).click()
  }
  await page.getByRole('navigation', { name: 'Navigation principale' }).waitFor({ timeout: 15_000 })
}

async function openSettings(page) {
  await page
    .getByRole('button', { name: /Réglages/ })
    .first()
    .click()
  await page.waitForTimeout(800)
  const gateVisible = await page
    .getByText('Entrez votre code')
    .isVisible()
    .catch(() => false)
  if (gateVisible) {
    await tapPin(page, '123456')
    await page.waitForTimeout(1_200)
  }
}

await mkdir(OUT, { recursive: true })
buildLocal()
const preview = startPreview()
let browser
try {
  await waitForServer()
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    timezoneId: 'Africa/Algiers',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)))

  // ── 1. Count 7 pieces via the guided first count ──────────────────────────
  await page.goto(`${BASE}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
  await unlockAndOnboard(page)
  await page.getByRole('button', { name: 'Stock', exact: true }).click()
  await wait(1_200)
  await page.locator('[data-stock-first-count]').click()
  await wait(700)
  await page
    .getByRole('button', { name: '7', exact: true })
    .filter({ visible: true })
    .first()
    .click()
  await page.getByRole('button', { name: 'Enregistrer le comptage' }).click()
  await wait(900)
  await page.getByRole('button', { name: 'Fermer' }).first().click()
  await wait(500)
  check(true, 'first count of 7 recorded')

  // ── 2. Export a real backup file ──────────────────────────────────────────
  await openSettings(page)
  const exportBtn = page.getByRole('button', { name: /Exporter une copie/ })
  await exportBtn.scrollIntoViewIfNeeded()
  const downloadPromise = page.waitForEvent('download', { timeout: 20_000 })
  await exportBtn.click()
  const download = await downloadPromise
  const backupPath = path.join(OUT, 'restore-drill-backup.json')
  await download.saveAs(backupPath)
  const parsed = JSON.parse(await readFile(backupPath, 'utf8'))
  const counted = (parsed.stockMovements ?? []).filter(
    (m) => m.kind === 'inventaire' && m.deltaQty === 7,
  )
  check(parsed.app === 'drahmi', 'backup file is a Drahmi export')
  check(counted.length >= 1, 'backup contains the counted inventory (7)')

  // ── 3. Destroy the local database entirely ────────────────────────────────
  await page.evaluate(async () => {
    localStorage.clear()
    sessionStorage.clear()
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase('drahmi')
      req.onsuccess = resolve
      req.onerror = () => reject(req.error)
      req.onblocked = resolve
    })
  })
  await page.reload({ waitUntil: 'networkidle', timeout: 60_000 })
  await unlockAndOnboard(page)
  check(true, 'fresh device unlocked and onboarded after wipe')

  // ── 4. Import the backup back ─────────────────────────────────────────────
  await openSettings(page)
  const fileInput = page.locator('input[type="file"][accept="application/json"]')
  await fileInput.scrollIntoViewIfNeeded()
  await fileInput.setInputFiles(backupPath)
  await page.getByText(/Importer ce fichier/).waitFor({ timeout: 15_000 })
  check(true, 'import confirmation shown')
  await page.getByRole('button', { name: 'Importer', exact: true }).click()
  await page.waitForTimeout(1_500)
  check(
    await page
      .getByText('Sauvegarde importée')
      .isVisible()
      .catch(() => false),
    'import toast confirmed',
  )

  // ── 5. The counted quantity is back on the shelf ──────────────────────────
  await page.reload({ waitUntil: 'networkidle', timeout: 60_000 })
  await page.waitForTimeout(1_200)
  if (
    await page
      .getByText('Entrez votre code')
      .isVisible()
      .catch(() => false)
  ) {
    await tapPin(page, '123456')
    await page.waitForTimeout(1_200)
  }
  await page.getByRole('button', { name: 'Stock', exact: true }).click()
  await wait(1_200)
  await page
    .locator('[data-stock-row]')
    .first()
    .locator('[data-stock-variant-row]', { hasText: '90×190' })
    .locator('[data-stock-pill="shelf"]')
    .click({ timeout: 30_000 })
  await wait(900)
  const shelfText = await page
    .locator('[data-stock-scope-card="shelf"] span[dir="ltr"]')
    .first()
    .innerText()
    .catch(() => '')
  check(
    shelfText.replace(/[^\d-]/g, '') === '7',
    `restored shelf quantity reads 7 (got “${shelfText}”)`,
  )
  await page.screenshot({ path: path.join(OUT, 'restore-drill-after-import.png') })
  check(errors.length === 0, 'no page errors during the drill')
  if (errors.length > 0) console.log('page errors:\n' + errors.slice(0, 8).join('\n'))
} catch (error) {
  failures.push(String(error).slice(0, 300))
  console.error(error)
} finally {
  if (browser) await browser.close().catch(() => undefined)
  preview.kill()
  if (process.platform === 'win32' && preview.pid) {
    spawnSync('taskkill', ['/pid', String(preview.pid), '/T', '/F'], { stdio: 'ignore' })
  }
}

console.log(JSON.stringify({ checks: failures.length === 0 ? 'pass' : 'fail', failures }, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
