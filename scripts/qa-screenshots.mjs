/**
 * Playwright visual QA harness for Drahmi.
 *
 * Run `npm run build` first, then `npm run qa`.
 * Serves the production preview on :4173, walks the real flows at iPhone widths
 * in light/dark and Arabic RTL, asserts layout invariants, and writes screenshots
 * to `.qa-screenshots/` (gitignored).
 */
import { spawn } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { chromium } from '@playwright/test'

const PORT = 4173
const BASE = `http://localhost:${PORT}`
const OUT = path.join(process.cwd(), '.qa-screenshots')
const results = []

function startPreview() {
  // Start Vite directly (no npm/shell wrapper) so the tracked pid is the real
  // server: killing an `npm run preview` shell on Windows leaves the child node
  // process holding the port, and the next QA run fails on `--strictPort`.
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

/**
 * QA must run the deterministic local-first build, even when a developer has
 * cloud credentials in .env.local. Vite process env overrides .env files.
 */
function buildLocal() {
  return new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', 'build'], {
      shell: true,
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
      else reject(new Error(`Local QA build failed with exit code ${code}`))
    })
  })
}

function stopPreview(child) {
  // The preview is started directly now: a plain kill is enough on every OS.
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

async function shot(page, name) {
  await page.waitForTimeout(450)
  await page.screenshot({ path: path.join(OUT, `${name}.png`) })
}

async function tapPin(page, pin) {
  for (const digit of pin) {
    const button = page
      .getByRole('button', { name: digit, exact: true })
      .filter({ visible: true })
      .first()
    await button.click({ timeout: 10_000 })
  }
}

async function completeOnboarding(page, lang) {
  const ar = lang === 'ar'
  if (ar) {
    await page
      .getByRole('button', { name: /العربية/ })
      .first()
      .click()
    await page.getByRole('button', { name: /^ابدأ$/ }).click()
    await page.getByRole('button', { name: /^التالي$/ }).click()
    await page.getByRole('button', { name: /^التالي$/ }).click()
    await page.getByRole('button', { name: /^ابدأ البيع$/ }).click()
  } else {
    await page
      .getByRole('button', { name: /Français/ })
      .first()
      .click()
    await page.getByRole('button', { name: /^Commencer$/ }).click()
    await page.getByRole('button', { name: /^Suivant$/ }).click()
    await page.getByRole('button', { name: /^Suivant$/ }).click()
    await page.getByRole('button', { name: /Commencer à vendre/ }).click()
  }
  await page
    .getByRole('navigation', { name: ar ? 'التنقل الرئيسي' : 'Navigation principale' })
    .waitFor({ timeout: 15_000 })
  await page.waitForTimeout(500)
}

async function measure(page, label) {
  const metrics = await page.evaluate(() => {
    const root = document.documentElement
    const primary = document.querySelector('button[class*="bg-primary"]')
    const primaryRect = primary?.getBoundingClientRect()
    return {
      overflowX: root.scrollWidth - window.innerWidth,
      clippedHeadings: [...document.querySelectorAll('h1,h2')].filter(
        (node) => node.scrollWidth > node.clientWidth + 2 && node.clientWidth > 0,
      ).length,
      primaryHeight: primaryRect ? Math.round(primaryRect.height) : null,
    }
  })
  results.push({ label, ...metrics })
}

async function openProduct(page, name) {
  await page
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click()
  await page.waitForTimeout(500)
}

/**
 * Expands sold-archive rows until one offers the correction action and opens
 * the "delete this mistake" sheet. The sheet is only captured, never confirmed,
 * so later captures keep the same totals. Fails loudly: a missing capture is a
 * QA regression, not a silent skip.
 */
async function openDeleteSheet(page) {
  const rows = page.locator('[data-sold-line]')
  const count = await rows.count()
  for (let index = 0; index < count; index += 1) {
    await rows.nth(index).click()
    await page.waitForTimeout(320)
    const deleteButtons = page.locator('[data-delete-sale]')
    if ((await deleteButtons.count()) > 0) {
      await deleteButtons.first().click()
      await page.waitForTimeout(520)
      return
    }
  }
  throw new Error('QA: no deletable sold row found')
}

/**
 * Downloads the "Bilan des ventes" PDF through the real UI and records its
 * magic bytes, so a broken or empty document fails QA instead of shipping.
 */
async function downloadReportPdf(page, filename) {
  const downloadPromise = page.waitForEvent('download', { timeout: 60_000 })
  await page
    .getByRole('button', { name: /Télécharger le PDF|تحميل ملف PDF/ })
    .first()
    .click()
  const download = await downloadPromise
  const target = path.join(OUT, filename)
  await download.saveAs(target)
  const bytes = await readFile(target)
  const text = bytes.toString('latin1')
  results.push({
    label: `pdf-${filename}`,
    bytes: bytes.length,
    header: text.slice(0, 5),
    pages: (text.match(/\/Type \/Page[^s]/g) ?? []).length,
    a4: /\/MediaBox \[0 0 595\.28 841\.89\]/.test(text),
    filename: download.suggestedFilename(),
  })
}

async function runPass(browser, options) {
  const { width, height, theme, lang = 'fr', canonical, demo = true } = options
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: theme,
    locale: lang === 'ar' ? 'ar-DZ' : 'fr-FR',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const suffix = canonical ? '' : `-${width}`

  await page.goto(`${BASE}/?preview=1${demo ? '&demo=1' : ''}`, { waitUntil: 'domcontentloaded' })
  await page.getByText('Entrez votre code').waitFor({ timeout: 20_000 })

  if (canonical) {
    await shot(page, '02-pin-lockscreen')
    await tapPin(page, '000000')
    await page.waitForTimeout(600)
    await shot(page, '02b-pin-invalid')
    await tapPin(page, '123456')
    await page.getByText('Bienvenue chez Drahmi').waitFor({ timeout: 10_000 })
    await shot(page, '02c-onboarding')
  } else {
    await tapPin(page, '123456')
  }

  await completeOnboarding(page, lang)
  if (theme === 'light') {
    await shot(page, `03-vendre-home-light${suffix}`)
  }
  await measure(page, `home-${width}-${theme}`)

  if (!canonical && theme === 'light') {
    await page.getByRole('button', { name: 'Bilans', exact: true }).click()
    await page.waitForTimeout(700)
    await shot(page, `11-bilans-overview-${width}`)
    await measure(page, `bilans-${width}`)
    await page.evaluate(() => window.scrollTo(0, 0))

    // Stock is a dock tab, not a route: reach it the way the operator does.
    await page.getByRole('button', { name: 'Stock', exact: true }).click()
    await page.waitForTimeout(900)
    await shot(page, `20-stock-${width}`)
    await measure(page, `stock-${width}`)
    if (!demo) {
      // A device that never counted (ADR 0018): the whole catalogue is listed
      // as À compter (never invented zeros) and the first-count button offers
      // the guided walk — no search needed to reveal a product.
      const firstCount = page.locator('[data-stock-first-count]')
      const aCompter = page.locator('[data-stock-pill="shelf"]', { hasText: 'compter' }).first()
      const visible = (await firstCount.count()) > 0 && (await aCompter.count()) > 0 ? 1 : 0
      results.push({ label: 'stock-first-count-visible', height: visible })
      await shot(page, '20d-stock-first-count')
      await page.evaluate(() => window.scrollTo(0, 0))
    }
  }

  if (canonical && theme === 'light') {
    await openProduct(page, 'Vitality')
    await shot(page, '05-sale-sheet-default')

    const minusTwo = page.getByRole('button', { name: '−2 000 DA', exact: true })
    for (let index = 0; index < 6; index += 1) {
      await minusTwo.click()
      await page.waitForTimeout(140)
    }
    await shot(page, '06-sale-sheet-pending-cost')
    await page.getByRole('button', { name: /Vendu/i }).click()
    await page.waitForTimeout(900)

    await openProduct(page, 'Vitality')
    await page.getByRole('button', { name: /^Avance$/ }).click()
    await shot(page, '07-sale-sheet-avance-mode')
    await page.getByRole('button', { name: /Vendu|Commander/i }).click()
    await page.waitForTimeout(900)

    await openProduct(page, 'Vitality')
    const sellButton = page.getByRole('button', { name: /Vendu/i })
    const sellBox = await sellButton.boundingBox()
    results.push({ label: 'vendu-button', height: sellBox ? Math.round(sellBox.height) : 0 })
    await sellButton.click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(OUT, '08-vendu-undo-toast.png') })
    await page.waitForTimeout(5200)

    await page.getByRole('button', { name: 'Journal', exact: true }).click()
    await page.waitForTimeout(600)
    await shot(page, '09-journal-drawer-and-avances')

    await page.getByRole('button', { name: /À encaisser/ }).click()
    await page.waitForTimeout(500)
    await shot(page, '09b-journal-receivables')
    await page
      .getByRole('button', { name: /Vitality/ })
      .filter({ visible: true })
      .first()
      .click()
    await page.waitForTimeout(700)
    await shot(page, '09c-sale-detail')
    // The Journal now offers the same traceable deletion as Bilans.
    const journalDelete = page.locator('[data-delete-sale]')
    if ((await journalDelete.count()) > 0) {
      await journalDelete.first().click()
      await page.waitForTimeout(300)
      await page.locator('[data-delete-confirm]').scrollIntoViewIfNeeded()
      await page.waitForTimeout(450)
      await shot(page, '09d-journal-delete-confirm')
    }
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
    await page.waitForTimeout(400)

    await page
      .getByRole('button', { name: /Sortie caisse/ })
      .first()
      .click()
    await page.waitForTimeout(500)
    await shot(page, '10-sortie-caisse-sheet')
    await page.getByRole('button', { name: 'Fermer', exact: true }).click()

    await page.getByRole('button', { name: 'Bilans', exact: true }).click()
    await page.waitForTimeout(700)
    await shot(page, '11-bilans-overview-light')

    const chartBars = page.locator('[data-chart-bucket]')
    if ((await chartBars.count()) >= 5) {
      await chartBars.nth(4).click()
      await page.waitForTimeout(450)
    }
    await page.screenshot({ path: path.join(OUT, '11b-bilans-chart-selected.png') })

    // Monthly and yearly views: pressing a bar shows its amount in a bubble.
    await page.getByRole('button', { name: 'Ce mois' }).click()
    await page.waitForTimeout(450)
    await page.locator('[data-chart-bucket]').last().click()
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(OUT, '11f-bilans-chart-week-callout.png') })

    await page.getByRole('button', { name: 'Tout' }).first().click()
    await page.waitForTimeout(450)
    const allBars = page.locator('[data-chart-bucket]')
    if ((await allBars.count()) > 2) await allBars.nth(2).click()
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(OUT, '11g-bilans-chart-month-callout.png') })

    await page.getByRole('button', { name: "Aujourd'hui" }).first().click()
    await page.waitForTimeout(450)

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForTimeout(700)
    await page.screenshot({ path: path.join(OUT, '11c-bilans-sold-items.png') })

    // Deleting a sale entered by mistake: the sheet only, never confirmed.
    await openDeleteSheet(page)
    await page.screenshot({ path: path.join(OUT, '11h-bilans-delete-sheet.png') })
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
    await page.waitForTimeout(400)

    await page.getByRole('button', { name: 'Meilleures ventes' }).click()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(OUT, '11d-bilans-rankings.png') })

    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(300)
    await measure(page, 'bilans-390-light')

    await page
      .getByRole('button', { name: /Bilan des ventes/ })
      .first()
      .click()
    await page.waitForTimeout(800)
    await shot(page, '11e-bilan-ventes-light')
    await measure(page, 'report-390-light')
    await downloadReportPdf(page, 'bilan-ventes-fr.pdf')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(5200)

    // Stock (ADR 0016): product-first list; the reserve/search/mode bar is
    // sticky, so orders are one tap away from anywhere in the list.
    await page.getByRole('button', { name: 'Stock', exact: true }).click()
    await page.waitForTimeout(900)
    await shot(page, '20-stock-light')
    await measure(page, 'stock-390-light')
    await page.evaluate(() => window.scrollTo(0, 700))
    await page.waitForTimeout(400)
    await shot(page, '20f-stock-scrolled')
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(300)
    const ordersMode = page.getByRole('button', { name: /Sur commande/ }).first()
    if ((await ordersMode.count()) > 0) {
      await ordersMode.click()
      await page.waitForTimeout(500)
      await shot(page, '20g-stock-orders-mode')
      await page.getByRole('button', { name: 'Tout', exact: true }).first().click()
      await page.waitForTimeout(400)
    }
    // ADR 0016: the guided first count opens from the sticky bar button.
    const firstCountCta = page.locator('[data-stock-first-count]')
    if ((await firstCountCta.count()) > 0) {
      await firstCountCta.first().click()
      await page.waitForTimeout(700)
      await shot(page, '20b-stock-first-count')
      await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
      await page.waitForTimeout(400)
    }
    // The other reserve answers the same two questions, separately.
    await page.getByRole('button', { name: 'Stock 2', exact: true }).first().click()
    await page.waitForTimeout(500)
    await shot(page, '20e-stock2-light')
    await page.getByRole('button', { name: 'Stock 1', exact: true }).first().click()
    await page.waitForTimeout(400)
    const stockChip = page.locator('[data-stock-row] button').first()
    if ((await stockChip.count()) > 0) {
      await stockChip.click()
      await page.waitForTimeout(700)
      await shot(page, '20c-stock-item-sheet')
      await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
      await page.waitForTimeout(400)
    }

    // Free-sale purchase price: presets plus a custom numpad entry. The sale
    // price is typed first so the sheet shows a realistic positive margin.
    await page.getByRole('button', { name: 'Vendre', exact: true }).click()
    await page.waitForTimeout(400)
    await page
      .getByRole('button', { name: /Vente libre/ })
      .first()
      .click()
    await page.waitForTimeout(500)
    for (const digit of ['3', '5', '000']) {
      await page.getByRole('button', { name: digit, exact: true }).first().click()
      await page.waitForTimeout(120)
    }
    await page.getByRole('button', { name: 'Autre montant' }).click()
    await page.waitForTimeout(400)
    for (const digit of ['2', '7', '000']) {
      await page.getByRole('button', { name: digit, exact: true }).first().click()
      await page.waitForTimeout(120)
    }
    await shot(page, '18-vente-libre-cost')
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
    await page.waitForTimeout(400)

    await page.getByRole('button', { name: 'Réglages' }).click()
    await page.getByText('Entrez votre code').waitFor({ timeout: 10_000 })
    await tapPin(page, '123456')
    await page.waitForTimeout(500)
    await shot(page, '13-admin-catalogue-settings')

    // Categories: the card is visible right under "Boutique", the drawer is the
    // place where the operator adds or renames one.
    await page.getByText('Catégories', { exact: true }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await shot(page, '13c-settings-categories')
    await measure(page, 'settings-390-light')
    await page.getByRole('button', { name: 'Ajouter une catégorie' }).click()
    await page.waitForTimeout(500)
    await shot(page, '13d-category-editor')
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
    await page.waitForTimeout(300)

    await page
      .getByRole('button', { name: /Vitality/ })
      .filter({ visible: true })
      .last()
      .click()
    await page.waitForTimeout(700)
    await shot(page, '13b-product-editor')
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
    await page.waitForTimeout(300)
  }

  if (canonical && theme === 'dark') {
    await shot(page, '04-vendre-home-dark')
    await page.getByRole('button', { name: 'Bilans', exact: true }).click()
    await page.waitForTimeout(700)
    await shot(page, '12-bilans-overview-dark')
    await page.locator('[data-chart-bucket]').last().click()
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(OUT, '12d-bilans-chart-callout-dark.png') })
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForTimeout(700)
    await page.screenshot({ path: path.join(OUT, '12b-bilans-sold-items-dark.png') })
    await openDeleteSheet(page)
    await page.screenshot({ path: path.join(OUT, '12e-bilans-delete-sheet-dark.png') })
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click()
    await page.waitForTimeout(400)
    await page.evaluate(() => window.scrollTo(0, 0))
    await measure(page, 'bilans-390-dark')

    await page
      .getByRole('button', { name: /Bilan des ventes/ })
      .first()
      .click()
    await page.waitForTimeout(800)
    await shot(page, '12c-bilan-ventes-dark')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)

    // Stock in the dark theme: the same screen, no invented fade or grid.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('button', { name: 'Stock', exact: true }).click()
    await page.waitForTimeout(900)
    await shot(page, '20-stock-dark')
    await measure(page, 'stock-390-dark')
  }

  if (canonical && theme === 'light' && lang === 'fr') {
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: 'العربية' }).click()
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: 'إغلاق' }).first().click()
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: 'البيع', exact: true }).click()
    await page.waitForTimeout(500)
    await shot(page, '03-vendre-home-ar')
    await page.getByRole('button', { name: 'اليومية', exact: true }).click()
    await page.waitForTimeout(600)
    await shot(page, '15-journal-ar')
    await page.getByRole('button', { name: 'الحسابات', exact: true }).click()
    await page.waitForTimeout(700)
    await shot(page, '16-bilans-overview-ar')
    await measure(page, 'bilans-390-ar')
    await page.locator('[data-chart-bucket]').last().click()
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(OUT, '16d-bilans-chart-callout-ar.png') })
    await page
      .getByRole('button', { name: /حصيلة المبيعات/ })
      .first()
      .click()
    await page.waitForTimeout(800)
    await shot(page, '16c-bilan-ventes-ar')
    await downloadReportPdf(page, 'bilan-ventes-ar.pdf')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: 'القطع', exact: true }).click()
    await page.waitForTimeout(300)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForTimeout(700)
    await page.screenshot({ path: path.join(OUT, '16b-bilans-sold-items-ar.png') })
    await openDeleteSheet(page)
    await page.screenshot({ path: path.join(OUT, '16e-bilans-delete-sheet-ar.png') })
    await page.getByRole('button', { name: 'إغلاق', exact: true }).first().click()
    await page.waitForTimeout(400)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('button', { name: 'المخزون', exact: true }).click()
    await page.waitForTimeout(900)
    await shot(page, '20-stock-ar')
    await measure(page, 'stock-390-ar')
    await page.getByRole('button', { name: 'البيع', exact: true }).click()
    await page.waitForTimeout(500)
    await openProduct(page, 'فيتاليتي')
    await shot(page, '17-sale-sheet-ar')
    await page.getByRole('button', { name: 'إغلاق', exact: true }).first().click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: 'الإعدادات' }).click()
    await page.getByText('رمز الدخول').waitFor({ timeout: 10_000 })
    await tapPin(page, '123456')
    await page.waitForTimeout(500)
    await page.getByText('الفئات', { exact: true }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await shot(page, '19-settings-categories-ar')
  }

  await context.close()
}

async function installGateShot(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  })
  const page = await context.newPage()
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
  await page.getByText('Installez Drahmi sur votre iPhone').waitFor({ timeout: 20_000 })
  await shot(page, '01-ios-install-gate')
  await context.close()
}

async function main() {
  // A QA run owns this folder: stale screenshots must not survive a passing run.
  await rm(OUT, { recursive: true, force: true })
  await mkdir(OUT, { recursive: true })
  await buildLocal()
  const preview = startPreview()
  try {
    await waitForServer()
    const browser = await chromium.launch()

    await installGateShot(browser)
    await runPass(browser, { width: 390, height: 844, theme: 'light', canonical: true })
    await runPass(browser, { width: 390, height: 844, theme: 'dark', canonical: true })
    await runPass(browser, { width: 375, height: 812, theme: 'light', canonical: false })
    await runPass(browser, { width: 430, height: 932, theme: 'light', canonical: false })
    // A device that never ran an inventory: the Stock screen must list the
    // whole catalogue as À compter (never invented zeros), first count offered.
    await runPass(browser, {
      width: 390,
      height: 844,
      theme: 'light',
      canonical: false,
      demo: false,
    })

    await browser.close()

    const failures = results.filter(
      (row) =>
        row.overflowX > 0 ||
        row.clippedHeadings > 0 ||
        (row.label === 'vendu-button' && row.height < 56) ||
        (row.label === 'stock-first-count-visible' && row.height < 1) ||
        (String(row.label).startsWith('pdf-') &&
          (row.bytes < 20_000 ||
            row.header !== '%PDF-' ||
            row.pages < 2 ||
            row.a4 !== true ||
            !/^drahmi-bilan-\d{4}\.pdf$/.test(String(row.filename)))),
    )
    await writeFile(
      path.join(OUT, 'report.json'),
      JSON.stringify({ generatedAt: new Date().toISOString(), results, failures }, null, 2),
    )
    console.log(`QA screenshots written to ${OUT}`)
    console.log(JSON.stringify({ checks: results.length, failures }, null, 2))
    if (failures.length > 0) process.exitCode = 2
  } finally {
    stopPreview(preview)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
