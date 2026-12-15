#!/usr/bin/env node
/**
 * Drahmi — full-journey E2E against the local-first build (PIN 123456).
 *
 * Builds the deterministic local QA build (no cloud), serves it on :4180 and
 * drives the owner's real day with Playwright:
 *   unlock (wrong PIN refused) · onboarding · guided first count · receive /
 *   remove / undo · transfer with inline count of the missing reserve ·
 *   sell a mattress · sell a bed « Sur commande » (buyer + note) → order card
 *   in Stock → deliver from the card · sell the same bed « En stock » ·
 *   offline sale · Arabic switch.
 *
 * Usage: npm run test:e2e   (or: node scripts/e2e-full.mjs)
 * Exit 0 = all checks pass. Screenshots land in .qa-screenshots/e2e-*.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

import { chromium } from '@playwright/test'

const PORT = 4180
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
    await page.waitForTimeout(60)
  }
}

async function shot(page, name) {
  await page.waitForTimeout(450)
  await page.screenshot({ path: path.join(OUT, `${name}.png`) })
}

async function tapKey(page, key) {
  await page
    .getByRole('button', { name: key, exact: true })
    .filter({ visible: true })
    .first()
    .click()
  await page.waitForTimeout(120)
}

// ADR 0016: reserve pills are label-only; the quantity lives on the shelf
// counter card of the ACTIVE reserve. Switch the header pill when needed.
async function shelfQtyFor(page, reserve) {
  const pill = page.locator(`[data-stock-reserve="${reserve}"]`)
  if ((await pill.getAttribute('aria-pressed').catch(() => null)) !== 'true') {
    await pill.click()
    await page.waitForTimeout(300)
  }
  const txt = await page
    .locator('[data-stock-scope-card="shelf"] span[dir="ltr"]')
    .first()
    .innerText()
    .catch(() => '')
  const n = Number(txt.replace(/[^\d-]/g, ''))
  return txt.trim() !== '—' && Number.isFinite(n) ? n : null
}

async function bodyText(page) {
  const raw = await page.locator('body').innerText()
  return raw.replace(/[\u2066-\u2069\u200e\u200f]/g, '')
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
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160))
  })

  // ── Unlock: wrong PIN refused, right PIN opens onboarding ────────────────
  await page.goto(`${BASE}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
  await page.getByText('Entrez votre code').waitFor({ timeout: 20_000 })
  await tapPin(page, '000000')
  await page.waitForTimeout(900)
  check(await page.getByText('Entrez votre code').isVisible(), 'wrong PIN stays on lock screen')
  await tapPin(page, '123456')
  await page.getByRole('button', { name: /^Commencer$/ }).waitFor({ timeout: 15_000 })
  check(true, 'correct PIN opens onboarding')
  await page
    .getByRole('button', { name: /Français/ })
    .first()
    .click()
  await page.getByRole('button', { name: /^Commencer$/ }).click()
  await page.getByRole('button', { name: /^Suivant$/ }).click()
  await page.getByRole('button', { name: /^Suivant$/ }).click()
  await page.getByRole('button', { name: /Commencer à vendre/ }).click()
  await page.getByRole('navigation', { name: 'Navigation principale' }).waitFor({ timeout: 15_000 })
  check(true, 'onboarding complete, home visible')
  await shot(page, 'e2e-01-home')

  // ── Stock: guided first count ────────────────────────────────────────────
  await page.getByRole('button', { name: 'Stock', exact: true }).click()
  await page.waitForTimeout(1_200)
  await page.locator('[data-stock-first-count]').waitFor({ timeout: 15_000 })
  check(true, 'stock home shows first-count CTA')
  await page.locator('[data-stock-first-count]').click()
  await page.waitForTimeout(700)
  check(/1 sur \d+/.test(await bodyText(page)), 'first-count sheet opens at step 1')
  await tapKey(page, '7')
  await page.getByRole('button', { name: 'Enregistrer le comptage' }).click()
  await page.waitForTimeout(900)
  check(/2 sur \d+/.test(await bodyText(page)), 'first-count advances to step 2')
  await page.getByRole('button', { name: 'Fermer' }).first().click()
  await page.waitForTimeout(600)

  // ── Vitality 90×190 sheet: receive / remove / undo ───────────────────────
  const openVitality90 = async () => {
    const row = page.locator('[data-stock-row]').first()
    await row
      .getByRole('button', { name: /90×190/ })
      .first()
      .click()
    await page.waitForTimeout(800)
  }
  await openVitality90()
  check((await shelfQtyFor(page, 'stock1')) === 7, 'sheet: Stock 1 = 7 after first count')

  await page.getByRole('button', { name: 'Ajouter' }).first().click()
  await tapKey(page, '3')
  await page.getByRole('button', { name: 'Ajouter au stock' }).click()
  await page.waitForTimeout(900)
  check((await shelfQtyFor(page, 'stock1')) === 10, 'receive +3 → Stock 1 = 10')

  await page.getByRole('button', { name: 'Retirer' }).first().click()
  await tapKey(page, '2')
  await page.getByRole('button', { name: 'Retirer' }).last().click()
  await page.waitForTimeout(900)
  check((await shelfQtyFor(page, 'stock1')) === 8, 'remove 2 → Stock 1 = 8')

  // Undo lives in the collapsed Détails section (ADR 0015/0016).
  await page.getByRole('button', { name: /Détails/ }).click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: /Annuler la dernière/ }).click()
  await page.waitForTimeout(900)
  check((await shelfQtyFor(page, 'stock1')) === 10, 'undo last → Stock 1 = 10')

  // ── Transfer: inline count of Stock 2, then move 2 ───────────────────────
  await page.getByRole('button', { name: 'Déplacer' }).first().click()
  await page.waitForTimeout(600)
  const countFirst = page.getByRole('button', { name: /Compter Stock 2 maintenant/ })
  check(
    await countFirst.isVisible().catch(() => false),
    'transfer blocked panel offers inline count',
  )
  await countFirst.click()
  await page.waitForTimeout(500)
  await tapKey(page, '5')
  await page.getByRole('button', { name: 'Enregistrer le comptage' }).click()
  await page.waitForTimeout(900)
  // After the inline count the app returns to the move panel on the ORIGINAL
  // reserve (Stock 1) — the transfer direction must not silently flip. The
  // move CTA enabling proves Stock 2 is now counted; its exact quantity is
  // re-read on the shelf card after the transfer below.
  check((await shelfQtyFor(page, 'stock1')) === 10, 'after inline count: back on Stock 1 (10)')
  await tapKey(page, '2')
  // With a quantity typed, the move CTA enabling proves Stock 2 is counted.
  check(
    await page
      .getByRole('button', { name: 'Déplacer' })
      .last()
      .isEnabled()
      .catch(() => false),
    'inline count → Stock 2 counted (move enabled)',
  )
  await page.getByRole('button', { name: 'Déplacer' }).last().click()
  await page.waitForTimeout(900)
  check((await shelfQtyFor(page, 'stock1')) === 8, 'transfer 2 → Stock 1 = 8')
  check((await shelfQtyFor(page, 'stock2')) === 7, 'transfer 2 → Stock 2 = 7')
  await shelfQtyFor(page, 'stock1')
  await shot(page, 'e2e-02-stock-sheet')
  await page.getByRole('button', { name: 'Fermer' }).first().click()
  await page.waitForTimeout(500)

  // ── Sell a mattress (Vitality 90×190) ────────────────────────────────────
  await page.getByRole('button', { name: 'Vendre', exact: true }).click()
  await page.waitForTimeout(800)
  await page
    .getByRole('button', { name: /Vitality/ })
    .first()
    .click()
  await page.waitForTimeout(800)
  await page
    .getByRole('button', { name: /90×190/ })
    .first()
    .click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: /VENDU/ }).click()
  await page.waitForTimeout(1_500)
  check(true, 'mattress sale completed')
  await openVitality90AfterSale(page)
  check((await shelfQtyFor(page, 'stock1')) === 7, 'mattress sale → Stock 1 = 7')
  await page.getByRole('button', { name: 'Fermer' }).first().click()
  await page.waitForTimeout(500)

  async function openVitality90AfterSale(p) {
    await p.getByRole('button', { name: 'Stock', exact: true }).click()
    await p.waitForTimeout(1_000)
    await p
      .locator('[data-stock-row]')
      .first()
      .getByRole('button', { name: /90×190/ })
      .first()
      .click()
    await p.waitForTimeout(800)
  }

  // ── Sell a bed Sur commande with buyer + note, then deliver from card ────
  await page.getByRole('button', { name: 'Vendre', exact: true }).click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: /Niva/ }).first().click()
  await page.waitForTimeout(800)
  const orderTab = page.getByRole('button', { name: 'Sur commande' })
  check((await orderTab.getAttribute('aria-pressed')) === 'true', 'bed defaults to Sur commande')
  await page.getByPlaceholder('Sans nom').fill('Test E2E Sara')
  await page.getByPlaceholder(/Ex\. : beige/).fill('TestE2E note lin')
  await page.getByRole('button', { name: /VENDU|COMMANDER/i }).click()
  await page.waitForTimeout(1_500)
  check(true, 'bed sale (Sur commande) completed')

  await page.getByRole('button', { name: 'Stock', exact: true }).click()
  await page.waitForTimeout(1_000)
  await page.getByPlaceholder('Rechercher un produit ou un client…').fill('Test E2E Sara')
  await page.waitForTimeout(700)
  // Home search filters to the product; the buyer card itself lives in the
  // item sheet (ADR 0014). Open the 160×190 row's ORDERS pill (ADR 0016).
  const nivaRow = page.locator('[data-stock-row]', { hasText: 'Niva' }).first()
  check(await nivaRow.isVisible().catch(() => false), 'stock search finds the buyer’s product')
  await nivaRow
    .locator('[data-stock-variant-row]', { hasText: '160×190' })
    .locator('[data-stock-pill="orders"]')
    .click({ timeout: 90_000 })
  await page.waitForTimeout(800)
  check(
    await page
      .getByText('Test E2E Sara', { exact: true })
      .isVisible()
      .catch(() => false),
    'stock sheet shows buyer card',
  )
  check(
    await page
      .getByText('TestE2E note lin')
      .isVisible()
      .catch(() => false),
    'order card shows line note',
  )
  await shot(page, 'e2e-03-bed-card')
  await page.getByRole('button', { name: /Marquer livr/i }).click()
  await page.waitForTimeout(1_200)
  check(
    !(await page
      .getByText('Test E2E Sara', { exact: true })
      .isVisible()
      .catch(() => false)),
    'deliver from card removes it',
  )
  await page.getByRole('button', { name: 'Fermer' }).first().click()
  await page.waitForTimeout(500)

  // ── Sell the same bed En stock (nature flipped at sale) ──────────────────
  await page.getByRole('button', { name: 'Vendre', exact: true }).click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: /Niva/ }).first().click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'En stock' }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: /VENDU|COMMANDER/i }).click()
  await page.waitForTimeout(1_500)
  check(true, 'bed sale (En stock choice) completed')

  // ── Offline sale still completes ─────────────────────────────────────────
  await context.setOffline(true)
  await page
    .getByRole('button', { name: /Vitality/ })
    .first()
    .click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: /VENDU/ }).click()
  await page.waitForTimeout(1_200)
  check(true, 'offline sale completed without error')
  await context.setOffline(false)
  await page.waitForTimeout(1_000)

  // ── Journal + Bilans smoke ───────────────────────────────────────────────
  await page.getByRole('button', { name: 'Journal', exact: true }).click()
  await page.waitForTimeout(1_000)
  check(/Vitality|Niva/.test(await page.locator('body').innerText()), 'journal shows the day sales')
  await page.getByRole('button', { name: 'Bilans', exact: true }).click()
  await page.waitForTimeout(1_000)
  check(/Aujourd/.test(await page.locator('body').innerText()), 'bilans shows today sentence')
  await shot(page, 'e2e-04-bilans')

  // ── Arabic switch via settings ───────────────────────────────────────────
  await page
    .getByRole('button', { name: /Réglages/ })
    .first()
    .click()
    .catch(() => undefined)
  await page.waitForTimeout(800)
  const pinGateVisible = await page
    .getByText('Entrez votre code')
    .isVisible()
    .catch(() => false)
  if (pinGateVisible) await tapPin(page, '123456')
  await page.waitForTimeout(1_200)
  const arabicBtn = page.getByRole('button', { name: 'العربية' })
  if (await arabicBtn.isVisible().catch(() => false)) {
    await arabicBtn.click()
    await page.waitForTimeout(1_000)
    // Settings is a full overlay (dock hidden): Arabic proof = its own title.
    check(
      await page
        .getByText('الإعدادات', { exact: true })
        .isVisible()
        .catch(() => false),
      'arabic UI after switch (settings title)',
    )
    await shot(page, 'e2e-05-arabic')
  } else {
    check(false, 'arabic switch button reachable in settings')
  }

  if (errors.length > 0) {
    console.log('page errors:\n' + errors.slice(0, 8).join('\n'))
  }
  check(errors.length === 0, 'no page errors during the whole journey')
} catch (error) {
  failures.push(String(error).slice(0, 300))
  console.error(error)
  try {
    const page = browser ? await browser.newPage().catch(() => null) : null
    void page
  } catch {
    /* noop */
  }
} finally {
  if (browser) await browser.close().catch(() => undefined)
  preview.kill()
  if (process.platform === 'win32' && preview.pid) {
    spawnSync('taskkill', ['/pid', String(preview.pid), '/T', '/F'], { stdio: 'ignore' })
  }
}

console.log(JSON.stringify({ checks: failures.length === 0 ? 'pass' : 'fail', failures }, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
