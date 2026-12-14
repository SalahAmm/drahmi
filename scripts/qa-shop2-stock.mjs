#!/usr/bin/env node
/**
 * Drahmi — dual-shop stock E2E (owner + vendeur, ADR 0011/0013/0014).
 *
 * Proves the shared stock across the two builds against ONE Supabase project:
 *   1. vendeur sells a bed « Sur commande » OFFLINE, with buyer name + line note;
 *   2. back online, the owner's Stock shows the order card (buyer + note);
 *   3. vendeur delivers from « Mes ventes »;
 *   4. the card leaves the owner's Stock (total == cards, INV-S1);
 *   5. the vendeur UI never shows Fayda / Prix d'achat / Caisse.
 *
 * Prerequisites (staging project — NEVER production):
 *   - migration 009 applied (`supabase/migrations/009_sale_nature_and_count_scope.sql`)
 *     in the Supabase SQL editor;
 *   - a linked shop provisioned (`npm run provision:linked`, service role);
 *   - owner + vendeur builds deployed/previewed against that project.
 *
 * Usage:
 *   OWNER_URL=https://owner.example VENDEUR_URL=https://vendeur.example \
 *   OWNER_PIN=123456 VENDEUR_PIN=123456 \
 *   SUPABASE_URL=... SUPABASE_ANON_KEY=... SHOP_EMAIL=... SHOP_PASSWORD=... \
 *   node scripts/qa-shop2-stock.mjs
 *
 * Exit codes: 0 pass · 1 fail · 2 blocked (preflight: migration/link missing).
 */
import process from 'node:process'

import { chromium } from 'playwright'

const OWNER_URL = (process.env.OWNER_URL ?? '').trim().replace(/\/+$/, '')
const VENDEUR_URL = (process.env.VENDEUR_URL ?? '').trim().replace(/\/+$/, '')
const OWNER_PIN = process.env.OWNER_PIN ?? ''
const VENDEUR_PIN = process.env.VENDEUR_PIN ?? ''
const BUYER = 'TestShop2 Ali'
const NOTE = 'TestShop2 note beige'

// The staging tenant catalogue holds only mattresses: the flow sells one
// AS a pending order via the per-sale nature choice (ADR 0014) — the same
// cross-shop card path as a workshop bed.
const BED_NAME = 'Vitality'

const failures = []
const check = (condition, label) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) failures.push(label)
}

async function preflight() {
  const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const key = (process.env.SUPABASE_ANON_KEY ?? '').trim()
  const email = process.env.SHOP_EMAIL ?? ''
  const password = process.env.SHOP_PASSWORD ?? ''
  if (!url || !key || !email || !password)
    return {
      blocked: ['SUPABASE_URL/SUPABASE_ANON_KEY/SHOP_EMAIL/SHOP_PASSWORD manquants (preflight)'],
    }
  const blocked = []
  let si
  try {
    si = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
  } catch (error) {
    return {
      blocked: [
        `préflight réseau impossible (${String(error?.cause?.code ?? error?.message ?? error)}) — réessayer`,
      ],
    }
  }
  if (!si.ok) return { blocked: [`sign-in staging refusé (${si.status})`] }
  const { access_token: tok } = await si.json()
  const AH = { apikey: key, authorization: `Bearer ${tok}` }
  const probe = await fetch(`${url}/rest/v1/sale_lines?select=sale_nature,line_note&limit=0`, {
    headers: AH,
  })
  if (!probe.ok)
    blocked.push(
      'migration 009 absente : appliquer supabase/migrations/009_sale_nature_and_count_scope.sql dans le SQL editor du projet',
    )
  const links = await fetch(`${url}/rest/v1/shop_links?select=linked_id`, { headers: AH })
  const linkRows = links.ok ? await links.json() : []
  if (!Array.isArray(linkRows) || linkRows.length === 0) {
    blocked.push(
      'aucune boutique liée : provisionner (npm run provision:linked avec la clé service role du projet staging)',
    )
  }
  return { blocked }
}

async function unlock(page, pin) {
  await page.getByText('Entrez votre code').waitFor({ timeout: 30_000 })
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click()
    await page.waitForTimeout(60)
  }
  await page.waitForTimeout(1_800)
  // A fresh device may land on onboarding (owner only): walk through it.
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
    await page.waitForTimeout(1_200)
  }
}

async function main() {
  if (!OWNER_URL || !VENDEUR_URL || !OWNER_PIN || !VENDEUR_PIN) {
    console.error('OWNER_URL, VENDEUR_URL, OWNER_PIN and VENDEUR_PIN are required')
    process.exit(2)
  }
  const { blocked } = await preflight()
  if (blocked.length > 0) {
    console.log(JSON.stringify({ checks: 'blocked', blocked }, null, 2))
    process.exit(2)
  }

  const browser = await chromium.launch({ headless: true })
  const viewport = { width: 390, height: 844 }

  // ── Vendeur: sell a bed Sur commande, offline first ──────────────────────
  const vendeurCtx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    timezoneId: 'Africa/Algiers',
  })
  const v = await vendeurCtx.newPage()
  try {
    await v.goto(`${VENDEUR_URL}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
    await unlock(v, VENDEUR_PIN)

    const vendeurText = await v.locator('body').innerText()
    check(!/Fayda/i.test(vendeurText), 'vendeur: aucun « Fayda » à l’écran')
    check(!/Prix d’achat/i.test(vendeurText), 'vendeur: aucun « Prix d’achat » à l’écran')
    check(!/Caisse/i.test(vendeurText), 'vendeur: aucune « Caisse » à l’écran')

    // The catalogue mirror lands asynchronously after unlock: wait for it.
    await v
      .getByRole('button', { name: new RegExp(BED_NAME) })
      .first()
      .waitFor({ timeout: 60_000 })
    await v
      .getByRole('button', { name: new RegExp(BED_NAME) })
      .first()
      .click()
    await v.waitForTimeout(700)
    await v.getByRole('button', { name: 'Sur commande' }).click()
    await v.getByPlaceholder('Sans nom').fill(BUYER)
    await v.getByPlaceholder(/Ex\. : beige/).fill(NOTE)

    await vendeurCtx.setOffline(true)
    await v.getByRole('button', { name: /VENDU|COMMANDER/i }).click()
    await v.waitForTimeout(1_200)
    check(
      await v
        .getByText(new RegExp(BED_NAME))
        .first()
        .isVisible()
        .catch(() => false),
      'vendeur: vente enregistrée hors ligne',
    )
    await vendeurCtx.setOffline(false)
    await v.waitForTimeout(4_000)
  } catch (error) {
    failures.push(`vendeur flow: ${String(error).slice(0, 200)}`)
    await v.screenshot({ path: '.qa-screenshots/shop2-error-vendeur.png' }).catch(() => undefined)
  }

  let buyerCardsBefore = null

  // ── Owner: the card must appear in Stock (search by buyer) ───────────────
  const ownerCtx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'fr-FR',
    timezoneId: 'Africa/Algiers',
  })
  const o = await ownerCtx.newPage()
  try {
    await o.goto(`${OWNER_URL}/?preview=1`, { waitUntil: 'networkidle', timeout: 60_000 })
    await unlock(o, OWNER_PIN)
    await o.getByRole('button', { name: 'Stock', exact: true }).click()
    await o.waitForTimeout(1_000)
    // Mirror + snapshot land asynchronously: wait for the product row first.
    await o.locator('[data-stock-row]', { hasText: BED_NAME }).first().waitFor({ timeout: 60_000 })
    await o.getByPlaceholder('Rechercher un produit ou un client…').fill(BUYER)
    await o.waitForTimeout(800)
    // Home search filters to the product; the buyer card itself lives in the
    // item sheet (ADR 0014). Open the row's 160×190 chip (the sold size).
    const row = o.locator('[data-stock-row]', { hasText: BED_NAME }).first()
    await row
      .getByRole('button', { name: /160×190/ })
      .first()
      .click({ timeout: 90_000 })
    await o.getByText(BUYER, { exact: true }).first().waitFor({ timeout: 60_000 })
    check(true, 'owner: carte de commande Boutique 2 visible (acheteur)')
    buyerCardsBefore = await o.getByText(BUYER, { exact: true }).count()
    check(
      await o
        .getByText(NOTE)
        .first()
        .isVisible()
        .catch(() => false),
      'owner: note de ligne visible sur la carte',
    )
    await o.screenshot({ path: '.qa-screenshots/shop2-owner-card.png' })
  } catch (error) {
    failures.push(`owner card flow: ${String(error).slice(0, 200)}`)
    await o.screenshot({ path: '.qa-screenshots/shop2-error-owner.png' }).catch(() => undefined)
  }

  // ── Vendeur delivers; owner card must disappear ──────────────────────────
  try {
    await v.getByRole('button', { name: 'Mes ventes' }).click()
    await v.waitForTimeout(900)
    await v.getByText(new RegExp(BUYER)).first().click()
    await v.waitForTimeout(700)
    await v.getByRole('button', { name: /Marquer livr/i }).click()
    await v.waitForTimeout(2_500)
    check(true, 'vendeur: livraison marquée depuis Mes ventes')
  } catch (error) {
    failures.push(`vendeur deliver flow: ${String(error).slice(0, 200)}`)
    await v.screenshot({ path: '.qa-screenshots/shop2-error-deliver.png' }).catch(() => undefined)
  }

  try {
    await o.reload({ waitUntil: 'networkidle' })
    await o.waitForTimeout(1_500)
    // Session persists on this device: unlock again only if asked.
    if (
      await o
        .getByText('Entrez votre code')
        .isVisible()
        .catch(() => false)
    ) {
      await unlock(o, OWNER_PIN)
    }
    await o.getByRole('button', { name: 'Stock', exact: true }).click()
    await o.getByPlaceholder('Rechercher un produit ou un client…').fill(BUYER)
    await o.waitForTimeout(1_500)
    // Reopen the sheet: the buyer card must be gone (mirror refreshed).
    await o
      .locator('[data-stock-row]', { hasText: BED_NAME })
      .first()
      .getByRole('button', { name: /160×190/ })
      .first()
      .click({ timeout: 90_000 })
    await o.waitForTimeout(2_500)
    const buyerCardsAfter = await o.getByText(BUYER, { exact: true }).count()
    check(
      buyerCardsBefore === null || buyerCardsAfter === buyerCardsBefore - 1,
      `owner: carte retirée après livraison vendeur (avant=${buyerCardsBefore}, après=${buyerCardsAfter})`,
    )
  } catch (error) {
    failures.push(`owner after-deliver flow: ${String(error).slice(0, 200)}`)
  } finally {
    await browser.close()
  }

  console.log(
    JSON.stringify({ checks: failures.length === 0 ? 'pass' : 'fail', failures }, null, 2),
  )
  process.exit(failures.length === 0 ? 0 : 1)
}

await main()
