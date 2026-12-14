#!/usr/bin/env node
/**
 * Visual + policy QA for the vendeur build.
 *
 * Builds `dist/` with VITE_ROLE=vendeur in local-first mode, serves it on
 * :4174, unlocks with the local test PIN, and asserts that the linked-shop
 * application exposes the catalogue only:
 *   - one tab (Vendre), no Journal, no Bilans, no settings gear;
 *   - no "Fayda", "Prix d'achat", "Caisse", "Bilans" or "Journal" anywhere;
 *   - the catalogue-pending state instead of a blank grid;
 *   - no horizontal overflow, primary controls ≥ 44 px;
 *   - screenshots in light and dark at 390 × 844.
 *
 * Usage: npm run qa:vendeur
 */
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { chromium } from '@playwright/test'

const PORT = 4174
const BASE = `http://localhost:${PORT}`
const OUT = path.join(process.cwd(), '.qa-screenshots')
const PIN = '123456'
// Word boundaries matter: « À encaisser » contains « caisse » and is a legitimate label.
const FORBIDDEN = /\bFayda\b|Prix d[’']achat|\bCaisse\b|\bBilans\b|\bJournal\b|Bénéfice|Ras El Mal/i

function buildVendeur() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/build-vendeur.mjs'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_ANON_KEY: '',
        VITE_ALLOW_LOCAL: '1',
      },
    })
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Vendeur build failed with exit code ${code}`))
    })
  })
}

function startPreview() {
  // Vite directly: the tracked pid must be the server itself, otherwise Windows
  // keeps it alive after QA and the next run hits `--strictPort`.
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

function stopPreview(child) {
  child.kill()
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  }
}

async function waitForServer() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BASE, { cache: 'no-store' })
      if (response.ok) return
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  throw new Error('Preview server did not start')
}

async function tapPin(page) {
  for (const digit of PIN) {
    const button = page.getByRole('button', { name: digit, exact: true }).filter({ visible: true })
    await button.first().click({ timeout: 10_000 })
    await page.waitForTimeout(60)
  }
}

async function screenshot(page, name) {
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(OUT, `${name}.png`) })
}

const failures = []
function check(condition, label) {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) failures.push(label)
}

await mkdir(OUT, { recursive: true })
console.log('[vendeur-qa] building')
await buildVendeur()
const server = startPreview()

const browser = await chromium.launch()
try {
  await waitForServer()

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    timezoneId: 'Africa/Algiers',
  })
  const page = await context.newPage()

  await page.goto(`${BASE}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
  await page.getByText('Entrez votre code').waitFor({ timeout: 20_000 })
  await screenshot(page, 'vendeur-00-lock')
  await tapPin(page)
  await page.waitForTimeout(1_200)

  const nav = page.getByRole('navigation', { name: 'Navigation principale' })
  await nav.waitFor({ timeout: 15_000 })

  check(await page.getByRole('button', { name: /Vendre/ }).isVisible(), 'Vendre tab')
  check(await page.getByRole('button', { name: /Mes ventes/ }).isVisible(), 'Mes ventes tab')
  for (const label of ['Bilans', 'Réglages']) {
    check((await page.getByRole('button', { name: label }).count()) === 0, `no ${label} surface`)
  }

  check(
    (await page
      .getByText(
        /Catalogue en cours de chargement|Catalogue indisponible hors ligne|Le propriétaire n[’']a encore aucun produit/,
      )
      .count()) > 0,
    'catalogue state card instead of a blank grid',
  )

  // The whole rendered text must stay free of every money term of the owner app.
  const checkNoMoney = async (area) => {
    const text = await page.evaluate(() => document.body.innerText)
    const leak = text.match(FORBIDDEN)
    check(leak === null, `no forbidden money term on ${area}${leak ? ` (found “${leak[0]}”)` : ''}`)
  }
  await checkNoMoney('Vendre')

  const geometry = await page.evaluate(() => {
    const root = document.documentElement
    const buttons = [...document.querySelectorAll('button')]
      .filter((button) => button.offsetParent !== null)
      .map((button) => button.getBoundingClientRect().height)
    return {
      overflowX: root.scrollWidth - window.innerWidth,
      minButton: buttons.length > 0 ? Math.round(Math.min(...buttons)) : 0,
    }
  })
  check(geometry.overflowX <= 0, `no horizontal overflow (${geometry.overflowX}px)`)
  check(geometry.minButton >= 44, `tap targets ≥ 44 px (min ${geometry.minButton}px)`)

  await screenshot(page, 'vendeur-01-catalogue')

  // His own sales list: tickets only, never a total.
  await page.getByRole('button', { name: /Mes ventes/ }).click()
  await page.waitForTimeout(800)
  await checkNoMoney('Mes ventes')

  // The tab bar stays minimal: today and the rolling week, nothing else.
  check(
    (await page.getByRole('button', { name: /Ce mois/ }).count()) === 0,
    'no month tab on Mes ventes',
  )
  check(
    (await page.getByRole('button', { name: /^Tout/ }).count()) === 0,
    'no Tout tab on Mes ventes',
  )
  const optionsButton = page.getByRole('button', { name: /Autres vues/ })
  check(await optionsButton.isVisible(), 'options button on Mes ventes')

  // The wide views live in the options sheet, still free of money terms.
  await optionsButton.click()
  await page.waitForTimeout(700)
  check(
    (await page.getByRole('button', { name: /Ce mois/ }).count()) > 0,
    'options sheet lists the wide views',
  )
  await checkNoMoney('options sheet')
  await page.getByRole('button', { name: /^Tout/ }).click()
  await page.waitForTimeout(500)
  check(
    (await page.getByRole('button', { name: /^Tout/ }).count()) === 1,
    'a chosen wide view joins the tabs',
  )
  await page.getByRole('button', { name: /Aujourd/ }).click()
  await page.waitForTimeout(400)

  await screenshot(page, 'vendeur-03-sales')

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(300)
  await screenshot(page, 'vendeur-02-dark')

  await context.close()
} catch (error) {
  failures.push(String(error))
  console.error(error)
} finally {
  await browser.close()
  stopPreview(server)
}

console.log(JSON.stringify({ checks: failures.length === 0 ? 'pass' : 'fail', failures }, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
