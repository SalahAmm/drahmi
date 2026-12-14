# src/i18n/

## Responsibility

All user-visible copy of the application, in French and Arabic, plus the React provider that makes
it available to every screen. This folder owns _words only_: no formatting logic (money, dates and
quantities live in `src/domain`), no layout, no direction switching beyond exposing `dir`.

One file, ~1 490 lines, two dictionaries of **666 keys each**.

## Design

**French is the schema; Arabic is checked by the compiler.**

```ts
const fr = { 'nav.sell': 'Vendre', … } as const      // literal values preserved
type CopyKey = keyof typeof fr                        // the key union
const ar: Record<CopyKey, string> = { … }             // a missing/extra key is a TS error
export type I18nKey = CopyKey
```

So `I18nKey` is the single allowed key type everywhere (`TabItem.key`, test assertions, component
props). Adding copy without translating it does not compile — this is how "aucune clé de
traduction manquante" is enforced without a runtime check. `ar` is _not_ `as const` (values are
plain strings); completeness is what is typed, not the exact Arabic literal.

**Flat dotted keys, namespace by screen or concept.** Prefixes are stable and grouped in source
order:

| Prefix                   | Scope                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `app.`                   | Name, tagline                                                                                                |
| `nav.`                   | Dock labels: `sell`, `journal`, `insights`, `stock`, `settings`, `label` (aria), `linked`, `sales` (vendeur) |
| `common.`                | Shared verbs/labels (today, save, cancel, paid, reste, version, backspace, colour counts…)                   |
| `money.`                 | `DA` / `M` glyphs in the active language                                                                     |
| `auth.`                  | Lock screen: title, wrong code, rotated code, network notice, lockout, first-online                          |
| `install.`               | iOS install gate and the tab warning                                                                         |
| `sell.`                  | Sell cockpit (Fayda, caisse, catalogue groups, badges, in-stock counts)                                      |
| `sheet.`                 | Sale sheet (sizes, discount, margin/loss, avance, reste, items, sell button, V4 size+colour line)            |
| `motif.`                 | Discount reasons                                                                                             |
| `toast.`                 | Sale/payment/movement confirmations, undo, generic error                                                     |
| `journal.`               | Journal (encaisse, sorties, caisse attendue, filters, collect, delivered, cancel, delete, exchange, refund)  |
| `insights.`              | Bilans (hero sentences, chart legends, rankings, item rows, delete-sale flow)                                |
| `report.`                | Yearly sales report and its PDF                                                                              |
| `settings.`              | Shop, security/PIN, cash, display, catalogue, categories, data/sync, variants, colours, sale mode            |
| `onboarding.`            | Three-step welcome                                                                                           |
| `family.` / `emblem.`    | Base categories and product emblems (one key per `EMBLEM_IDS` entry)                                         |
| `status.`                | Sync pill: local / synced / queue / error                                                                    |
| `linked.` / `linkedPdf.` | Owner reading "Boutique 2" and its PDF (read-only)                                                           |
| `vendeur.`               | Employee surface: his tickets, catalogue-pending states                                                      |
| `stock.`                 | Shared stock: reserves, counts, receptions, transfers, ledger kinds, pending bed orders                      |

V4 colour/shade copy (`sheet.sizeAndColor`, `common.colorCount`, `common.shadeCount`,
`settings.colors`, `settings.shade*`, duplicate/in-use/removal rules…) sits at the end of the
dictionary and is frozen in `index.test.ts`. No English string is ever visible; domain vocabulary
follows `GLOSSARY.md` (`Fayda`, `Prix d'achat` / `سعر الشراء`, `Avance`, `Reste / El Baki`,
`Sur Commande`, `Couleur`, `Nuance`, `Mode de vente`, `Sortie Caisse`, `Mlayen`).

**Interpolation is a tiny template engine, not a formatter.** `interpolate()` replaces
`{word}` tokens; an unknown variable leaves the literal `{word}` visible (visible bug, never
`undefined`). Callers pass already-formatted strings (e.g. `{ amount: '38 000 DA' }`), so the
dictionary never formats money. Placeholders in use: `{n}`, `{p}`, `{s}`, `{amount}`, `{name}`,
`{size}`, `{count}`, `{v}`, `{h}`, `{time}`, `{date}`, `{from}`, `{to}`, `{shop}`, `{year}`,
`{day}`, `{items}`, `{sales}`, `{ca}`, `{fayda}`, `{done}`, `{total}`, `{current}`, `{message}`,
`{stock}`, `{from}`/`{to}` (exchange trace).

**No plural rules.** Arabic and French pluralisation are sidestepped with explicit
`key` / `keyOne` pairs (`insights.rankQty` / `rankQtyOne`, `common.colorCount` /
`colorCountOne`, `stock.pieceOne`, `sell.inStock` / `inStockOne`, `linked.saleOne` …); the caller
picks the variant. Same for ordinal-free phrasing (period labels are fixed).

**Pure translation + context.** `translate(language, key, vars)` is a pure function (used directly
by tests and by the fallback). `I18nProvider` memoises `{ lang, dir, t }` on `[language,
labelsVersion]` — `t` is recreated when the language changes, so consumers re-render.
`useI18n()` reads the context; outside a provider it falls back to French LTR with a working `t`,
which keeps isolated component tests honest.

**Currency labels are module-level state in the domain layer.** `I18nProvider` calls
`setCurrencyLabels({ da, m })` from `@/domain/money` inside `useLayoutEffect` (never during
render), then bumps `labelsVersion` so every consumer re-renders once the labels are installed.
That layout effect is the bridge between copy and the pure money formatters.

**Direction.** `dir` is exposed (`'rtl'` for Arabic) for any component that needs it, but the
document-level `dir` / `lang` are set by `useLanguageEffect` in `src/app/App.tsx`. Arabic typography
(tracking removal, Alexandria font) is a stylesheet concern keyed on `html[lang='ar']` in
`src/index.css` — not something this file does.

## Flow

```
settings.language  (src/state/store.ts, persisted in IndexedDB)
      │
      ├─ app/App: <I18nProvider language={settings.language}>
      │        useLayoutEffect → setCurrencyLabels({ da: 'دج'|'DA', m: 'م'|'M' })
      │                       → labelsVersion++ → new context value
      │        value = { lang, dir, t(key, vars) → translate(...) }
      │
      ├─ any screen: const { t } = useI18n(); t('sheet.reste')
      └─ app/App (useLanguageEffect): <html lang="ar" dir="rtl"> → CSS + font switch
```

Lookup is `ar[key]` / `fr[key]` then interpolation — O(1), no async loading, no missing-key
network fallback: the whole copy ships in the bundle (it is part of the PWA precache, so Arabic
works offline from the first launch).

## Integration

- `@/domain/types` — `Language` (`'fr' | 'ar'`) is the only accepted language type.
- `@/domain/money` — `setCurrencyLabels`; the money formatters read those labels, this folder never
  formats a number.
- Consumers: every feature screen and sheet (`features/auth`, `install`, `onboarding`, `sell`,
  `journal`, `insights`, `stock`, `linked`, `settings`), `app/App` (provider + `LoadError`),
  `app/AppShell` (`I18nKey` for tab labels, `nav.label`), `components/controls` (`StatusPill`
  uses `status.*`).
- `index.test.ts` imports `translate` directly (no provider needed) and guards frozen copy, the
  `Prix d'achat` rename (never "Ras El Mal"), one label per emblem, the shared-stock vocabulary,
  the 56 V4 colour/shade keys and the count patterns — in both languages.
- Not responsible for: number/date formatting (`domain/money`, `domain/dates`), RTL layout in CSS
  (`src/index.css`), the document `dir` attribute (`app/App.tsx`).

## File inventory

| File         | Exports                                                  | Role                                                                                                                                                                            |
| ------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.tsx`  | `I18nKey` (type), `translate`, `I18nProvider`, `useI18n` | The `fr` dictionary (source of truth, `as const`), the `ar` dictionary (`Record<CopyKey, string>`), interpolation, the React context/provider incl. currency-label installation |
| `codemap.md` | —                                                        | This document                                                                                                                                                                   |

Test coverage (filename only): `index.test.ts` — 9 cases (both languages, Arabic domain terms,
`Prix d'achat` rename, emblem coverage, category/Journal delete copy, shared-stock copy, the 56 V4
colour keys, frozen rewritten labels, count patterns). Non-production file.
