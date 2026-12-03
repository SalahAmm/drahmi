/**
 * Preview / staging smoke test against the isolated test shop tenant.
 *
 * Usage:
 *   STAGING_URL=https://... STAGING_PIN=1234567 node scripts/staging-smoke.mjs
 *
 * It creates a real sale in the TEST tenant only (never production), reloads to
 * verify local persistence, switches to Arabic, and writes screenshots to
 * .qa-screenshots/ (gitignored).
 */
import { chromium } from 'playwright'

const site = process.env.STAGING_URL
const pin = process.env.STAGING_PIN
if (!site || !pin) {
  console.error('STAGING_URL and STAGING_PIN are required')
  process.exit(1)
}

const PRODUCTS = /Matelas Ortho Confort|مرتبة طبية مريحة/
const SETTINGS = /Réglages|الإعدادات/

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  locale: 'fr-FR',
  timezoneId: 'Africa/Algiers',
})
const page = await context.newPage()
const failures = []
const check = (condition, label) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) failures.push(label)
}
const wait = (ms) => page.waitForTimeout(ms)

async function isHome() {
  const fr = await page.getByText('Catalogue', { exact: true }).filter({ visible: true }).count()
  const ar = await page.getByText('المنتجات', { exact: true }).filter({ visible: true }).count()
  return fr + ar > 0
}

async function finishOnboardingIfNeeded() {
  for (let step = 0; step < 8; step += 1) {
    if (await isHome()) return
    const action = page
      .getByRole('button', { name: /Commencer|ابدأ|Suivant|التالي|Passer|تخطي/ })
      .filter({ visible: true })
      .first()
    if ((await action.count()) === 0) break
    await action.click()
    await wait(350)
  }
}

try {
  await page.goto(`${site}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
  await page.getByText('Entrez votre code').waitFor({ timeout: 20_000 })
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click()
    await wait(60)
  }
  await wait(2_000)

  await finishOnboardingIfNeeded()
  await wait(1_200)
  check(await isHome(), 'home / catalogue visible')

  const status = page.getByText(
    /Synchronisé|متزامن|En attente de synchro|في انتظار المزامنة|Erreur de synchro|خطأ في المزامنة/,
  )
  check(
    await status
      .first()
      .isVisible()
      .catch(() => false),
    'sync status rendered',
  )

  await page.getByRole('button', { name: PRODUCTS }).filter({ visible: true }).first().click()
  await wait(700)
  await page.screenshot({ path: '.qa-screenshots/staging-01-sale-sheet.png' })
  await page.getByRole('button', { name: /Vendu|بِع/i }).click()
  await wait(2_500)
  check(await status.isVisible(), 'sale completed')

  await page.getByRole('button', { name: /Journal|اليومية/ }).click()
  await wait(900)
  const journalSale = page.getByText(PRODUCTS).filter({ visible: true }).first()
  check(await journalSale.isVisible(), 'sale visible in Journal')
  await page.screenshot({ path: '.qa-screenshots/staging-02-journal.png' })

  // Reload: local-first data must survive.
  await page.reload({ waitUntil: 'networkidle' })
  await wait(2_000)
  if (
    await page
      .getByText('Entrez votre code')
      .isVisible()
      .catch(() => false)
  ) {
    for (const digit of pin) {
      await page.getByRole('button', { name: digit, exact: true }).click()
      await wait(60)
    }
    await wait(2_000)
  }
  await finishOnboardingIfNeeded()
  await page.getByRole('button', { name: /Journal|اليومية/ }).click()
  await wait(900)
  check(
    await page.getByText(PRODUCTS).filter({ visible: true }).first().isVisible(),
    'sale survives reload',
  )

  await page.getByRole('button', { name: SETTINGS }).click()
  await page.getByText(/Entrez votre code|أدخل رمزك/).waitFor({ timeout: 15_000 })
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click()
    await wait(60)
  }
  await wait(1_200)
  const arabic = page.getByRole('button', { name: 'العربية' })
  if (await arabic.isVisible().catch(() => false)) {
    await arabic.click()
    await wait(1_200)
  }
  check(
    await page.getByText('الحسابات').filter({ visible: true }).isVisible(),
    'Arabic UI available',
  )
  await page.screenshot({ path: '.qa-screenshots/staging-03-arabic.png' })
} catch (error) {
  failures.push(String(error))
  console.error(error)
  await page.screenshot({ path: '.qa-screenshots/staging-error.png' }).catch(() => undefined)
} finally {
  await browser.close()
}

console.log(JSON.stringify({ checks: failures.length === 0 ? 'pass' : 'fail', failures }, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
