# src/features/onboarding/

## Responsibility

The one-time, three-panel welcome shown between the lock screen and the shell for the **owner** build (`!settings.onboarded && !vendeur`). It does two things only: pick the interface language (FR / AR, applied immediately and globally) and explain the shop's product families (custom mattresses, orthopaedic mattresses, bed bases/sommiers) with the app's own emblems. It then writes `settings.onboarded = true` — the flag that retires the screen for good.

It never seeds a catalogue, never creates a product, never asks for the PIN or the shop name (the seeded default is used). The vendeur build has no onboarding by design.

## Design

- **Export surface**: `Onboarding()` — no props — plus internal `STEPS` and `LanguageCard`.
- **Two-phase state machine in one component**: `phase: 'language' | number` (module type `useState<'language' | number>`).
  - `'language'` → language chooser screen.
  - `0 | 1 | 2` → indexed panel of `STEPS`.
- **`STEPS`** (contractual triples of emblem + title/body i18n keys, typed with literal key unions so a typo is a compile error):
  1. `custom` → `onboarding.step1Title` / `step1Body` (sur-mesure);
  2. `ortho` → `step2Title` / `step2Body` (orthopédique);
  3. `sommier` → `step3Title` / `step3Body` (sommier / lit).
- **Language phase**: `BrandMark`, welcome title, "choose language" caption, two big `LanguageCard`s (`fr` / `ar`) each showing its **own-language sample** ("Vendez en 3 taps" / "بِع في 3 لمسات", the Arabic one with `font-arabic`), a live check mark and `aria-pressed`. Tapping calls `updateSettings({ language })` immediately — the whole screen flips to RTL before the operator continues, which is the point. The primary button (`onboarding.start`) advances to `phase = 0`; there is no "back to language" control later (language remains changeable in Settings).
- **Panel phase**: header with `GlobeIcon` + `settings.shopName` (seeded "Literie & Lits", shown as read-only context) and a `onboarding.skip` button (finishes immediately, available on every panel). Center: a 36×36-card containing `ProductEmblem` of the step inside an emerald-tinted inset. `AnimatePresence mode="wait"` swaps panels by `key={phase}` with a 0.32 s fade/rise. Progress = three capsules, the active one `w-6 bg-fayda`, the others `w-1.5 bg-border`.
- **Completion**: `finish()` = `void updateSettings({ onboarded: true })`. Last panel's CTA reads `onboarding.startSelling` + `CheckIcon`; earlier panels read `onboarding.next` + `ArrowRightIcon` (`rtl:rotate-180`).
- **Guarded lookup**: `const step = STEPS[phase] ?? STEPS[0]; if (!step) return null` — a numeric phase out of range can never crash; `STEPS.length` (3) drives `isLast`.
- **Layout**: `min-h-svh`, `safe-top`, `px-6 pb-8`, 56 px (`h-14`) primary buttons, type scale `text-h1`/`body`/`caption`, `active:scale-[0.99]`. No scrolling trap at 375 × 812.
- **Idempotent / non-repeatable**: once `onboarded` is true there is no UI to reopen onboarding; a `resetData()` (Settings → Données) is the only way back, because it restores default settings including `onboarded: false`.

## Flow

1. `App`: `ready && !loadError && unlocked && !settings.onboarded && !isVendeur()` → `<Onboarding />`.
2. Phase `'language'` renders. Tapping a card calls `updateSettings({ language })` → store merges settings, writes IndexedDB `settings` and queues a `settings` outbox row; `App`'s `useLanguageEffect` sets `<html lang|dir>`; every screen re-renders in the chosen language.
3. "Commencer" → `phase = 0`. Panels 0→1→2 with the CTA; "Passer" jumps straight to finish.
4. `finish()` → `updateSettings({ onboarded: true })` → store state flips → `App` unmounts `Onboarding` and mounts `AppShell` (first tab: Vendre). The same outbox row that carries the language also carries `onboarded`, so a vendeur device never sees it.
5. If the write fails (IndexedDB quota/permission), the screen stays mounted; the call is fire-and-forget (`void`), so there is no error toast here — the operator can tap again.

## Integration

- **Upstream**: `src/app/App.tsx` (route + `vendeur` exclusion), `src/app/AppShell.tsx` (destination).
- **Store**: `src/state/store.ts` — `settings` (notably `shopName`, `language`, `onboarded`), `updateSettings(patch)` (optimistic in-memory merge then `repo.saveSettings`, which also enqueues the outbox). No other action is used.
- **Domain/i18n**: `src/i18n` (`useI18n` → `t`, `lang`; keys `onboarding.*`, `settings.french`, `settings.arabic`); `src/domain/types` `Emblem`; `src/domain/emblems` ids `custom`, `ortho`, `sommier`.
- **Components**: `@/components/brand` `BrandMark`, `ProductEmblem`; `motion/react` (`AnimatePresence`); `lucide-react` `ArrowRightIcon`, `CheckIcon`, `GlobeIcon`; `cn`.
- **Role invariant**: `isVendeur()` skips onboarding entirely; the employee's catalogue and prices come from `linked_catalogue()`, so no local seeding or first-run choices may occur on that build.
- **QA**: `npm run qa` forces the preview/local mode and clears storage, so this flow is reachable; no `data-*` hooks exist on it.

## File inventory

| File             | Exports                                        | Role                                                                                                                                                                 |
| ---------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Onboarding.tsx` | `Onboarding`; internal `STEPS`, `LanguageCard` | Two-phase first-run: FR/AR picker applied live, then three emblem panels (sur-mesure, ortho, sommier) with skip; finishes by persisting `settings.onboarded = true`. |
