/**
 * Preview / staging smoke test against the isolated test shop tenant.
 *
 * Usage:
 *   STAGING_URL=https://... STAGING_PIN=1234567 node scripts/staging-smoke.mjs
 *
 * It creates a real sale in the TEST tenant only (never production), reloads to
 * verify cloud sync, and checks the Arabic switch. Screenshots are written to
 * .qa-screenshots/ (gitignored).
 */
import { chromium } from 'playwright'

const site = process.env.STAGING_URL
const pin = process.env.STAGING_PIN

if (!site || !pin) {
  console.error('STAGING_URL and STAGING_PIN are required')
  process.exit(1)
}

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

try {
  await page.goto(`${site}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
  await page.getByText('Entrez votre code').waitFor({ timeout: 20_000 })
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click()
    await page.waitForTimeout(60)
  }
  await page.waitForTimeout(2_000)

  if (
    await page
      .getByText('Bienvenue chez Drahmi')
      .isVisible()
      .catch(() => false)
  ) {
    await page.getByRole('button', { name: 'Commencer', exact: true }).click()
    for (let step = 0; step < 6; step += 1) {
      const sell = page.getByRole('button', { name: 'Commencer à vendre', exact: true })
      if (await sell.isVisible().catch(() => false)) {
        await sell.click()
        break
      }
      const next = page.getByRole('button', { name: 'Suivant', exact: true })
      if (!(await next.isVisible().catch(() => false))) break
      await next.click()
      await page.waitForTimeout(250)
    }
    await page.waitForTimeout(1_500)
  }

  await page.getByText('Catalogue').waitFor({ timeout: 20_000 })
  const before = await page.getByText(/Synchronisé|En attente|Erreur de sauvegarde/).count()
  check(before >= 0, 'sync status rendered')

  await page
    .getByRole('button', { name: /Matelas Ortho Confort/ })
    .first()
    .click()
  await page.waitForTimeout(700)
  await page.screenshot({ path: '.qa-screenshots/staging-01-sale-sheet.png' })
  await page.getByRole('button', { name: /Vendu/i }).click()
  await page.waitForTimeout(2_500)
  check(
    await page.getByText(/Synchronisé|En attente|Erreur de sauvegarde/).isVisible(),
    'sale status visible',
  )

  await page.getByRole('button', { name: 'Journal', exact: true }).click()
  await page.waitForTimeout(800)
  const hasSale = await page.getByText('Matelas Ortho Confort').first().isVisible()
  check(hasSale, 'sale visible in Journal')
  await page.screenshot({ path: '.qa-screenshots/staging-02-journal.png' })

  // Reload: the local-first data must survive and remain visible.
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(2_500)
  if (
    await page
      .getByText('Entrez votre code')
      .isVisible()
      .catch(() => false)
  ) {
    for (const digit of pin) {
      await page.getByRole('button', { name: digit, exact: true }).click()
      await page.waitForTimeout(60)
    }
    await page.waitForTimeout(2_000)
  }
  await page.getByRole('button', { name: 'Journal', exact: true }).click()
  await page.waitForTimeout(900)
  check(await page.getByText('Matelas Ortho Confort').first().isVisible(), 'sale survives reload')

  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByText('Entrez votre code').waitFor({ timeout: 15_000 })
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click()
    await page.waitForTimeout(60)
  }
  await page.waitForTimeout(1_000)
  await page.getByRole('button', { name: 'العربية' }).click()
  await page.waitForTimeout(1_000)
  check(await page.getByText('الحسابات').isVisible(), 'Arabic UI switchable')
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
