# api/

## Responsibility

The server half of the PIN gate. Four Vercel **Edge** functions:

- turn the shop's 6-digit code into a real Supabase session (`verify-pin`),
- change the owner's code (`change-pin`) and the linked shop employee's code (`change-linked-pin`),
- answer a configuration/liveness probe (`health`).

Everything else in Drahmi is local-first and runs in the browser; these four files are the only
server-side logic of the product. They exist so the single shop account's password never reaches the
iPhone and so the PIN can be verified against a hash the server alone can read.

Server-only secrets are used here and **never** prefixed `VITE_`: `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SHOP_EMAIL`, `SHOP_PASSWORD`, `ACCESS_CODE_HASH`.

## Design

- **One runtime for all four.** `export const config = { runtime: 'edge' }` in every function. Web
  Crypto only (PBKDF2, SHA-256), no Node APIs.
- **Shared primitives, not shared routing.** Hashing, IP hashing, rate limiting, body limits and the
  credential store live in `api/_lib/pin.ts`. Vercel does not route underscore-prefixed entries under
  `/api`, so `_lib/pin.ts` is a module, never an endpoint.
- **Generic bodies only.** Errors are `{ ok:false, error:"…" }` with fixed tokens; the handlers catch
  everything and answer `500 { error: "server_error" }`. No stack, no env value, no IP, no PIN, no
  hash is ever returned or logged.
- **No CORS.** No `Access-Control-Allow-Origin` is emitted anywhere: the app calls these endpoints
  same-origin (`/api/...`).
- **Fail closed on the credential store.** Database row beats environment: the PIN hash is read from
  `public.shop_credentials` (migration 004); `ACCESS_CODE_HASH` is only a bootstrap value while no row
  exists. A PostgREST failure raises `PinStoreError` → `503 service_unavailable`; the code never falls
  back to the environment hash after a database error.
- **Rate limit before the expensive work.** `consumeAttempt(ipHash)` runs before any PBKDF2/database
  call (in `verify-pin`, even before the body is parsed) so concurrent requests cannot multiply the
  guess budget. Durable ledger = `public.pin_attempts` RPCs of migration
  002, called with the service role; the only identifier sent to Postgres is a salted SHA-256 of the
  client IP (`hashIp`, secret salt = `ACCESS_CODE_HASH`). Without `SUPABASE_URL` +
  `SUPABASE_SERVICE_ROLE_KEY` + `ACCESS_CODE_HASH`, a per-instance in-memory limiter with the same
  rule takes over.
- **Budget guards.** Bodies are capped at 1 KB (`readLimitedText` checks declared `content-length`,
  then streamed bytes), JSON only (`415` otherwise), POST only (`405` + `Allow: POST`).
- **PIN quality.** New codes must be exactly 6 ASCII digits, differ from the current one, and are
  rejected when all digits are identical or an obvious ascending/descending run (`isWeakPin`).
- **Hashing.** PBKDF2-SHA-256, 210 000 iterations, fresh 16-byte salt, format
  `pbkdf2$sha256$210000$<saltHex>$<hashHex>` — identical to `scripts/hash-pin.mjs` and to the
  historical `ACCESS_CODE_HASH`.
- **Linked-shop target is resolved server-side.** `change-linked-pin` never accepts an email, account
  id or shop id from the client: service role finds the owner in the paginated GoTrue admin users API,
  `public.shop_links` gives the linked id, the admin API gives that account's email. Bounded by 2 s
  `AbortSignal` timeouts.

Endpoint contracts:

| Endpoint                      | Body                     | 200                                                               | Failure codes                                                                                              |
| ----------------------------- | ------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST /api/verify-pin`        | `{ "pin": "123456" }`    | `{ ok:true, access_token, refresh_token, expires_at, user:{id} }` | 400 invalid_request · 401 invalid_code · 405 · 413 · 415 · 429 + Retry-After · 500 · 502 auth_failed · 503 |
| `POST /api/change-pin`        | `{ currentPin, newPin }` | `{ ok:true }`                                                     | 400 invalid_request/invalid_new_code/unchanged · 401 invalid_code · 405 · 413 · 415 · 429 · 500 · 503      |
| `POST /api/change-linked-pin` | `{ currentPin, newPin }` | `{ ok:true }`                                                     | same as change-pin **+ 409 no_linked_shop**                                                                |
| `GET`/`HEAD /api/health`      | —                        | `{ ok:true, service:"drahmi", ts }`                               | 405 (other methods) · 503 `{ ok:false, status:"unavailable" }` when any required env var is empty          |

## Flow

**`verify-pin.ts`** — `handler` → `handleRequest`:

1. method POST, `application/json`.
2. `ipHash = hashIp(clientIp(request), ipHashSecret())` — the raw IP dies in this scope.
3. `consumeAttempt(ipHash)` → durable `pin_rate_failure` RPC (or memory fallback). Not allowed → `429`
   with `Retry-After`.
4. Read ≤1 KB body, parse `{ pin }` (`readPin`).
5. `isSixDigitPin` → else `401 invalid_code`.
6. `resolvePinHash(SHOP_EMAIL)` → row wins, env bootstraps; `PinStoreError` → `503`.
7. `verifyCode(pin, hash)` (constant-time) → invalid `401`.
8. `clearFailures(ipHash)` → `pin_rate_success` + memory clear.
9. `signIn()` calls GoTrue `/auth/v1/token?grant_type=password` with `SHOP_EMAIL`/`SHOP_PASSWORD` and
   the anon key, returns the session (access/refresh token, `expires_at`, user id).

**`change-pin.ts`** — same skeleton plus: require `SHOP_EMAIL` + writable store (`pinStoreConfigured`)
before anything expensive; malformed `currentPin` is just a wrong PIN (`401`); `newPin === currentPin`
→ `400 unchanged` **before** verifying the current code (the answer proves nothing about it);
`isWeakPin(newPin)` → `400 invalid_new_code`; after a valid `currentPin`: `hashPin(newPin)` →
`writePinCredential(email, hash)` (PostgREST upsert `on_conflict=shop_email`,
`resolution=merge-duplicates`) → `clearFailures` → `{ ok:true }`.

**`change-linked-pin.ts`** — identical up to owner verification, then:
`findUserIdByEmail(SHOP_EMAIL)` (paged `GET /auth/v1/admin/users`, 200/page, ≤20 pages) →
`findLinkedId(ownerId)` (`GET /rest/v1/shop_links?select=linked_id&owner_id=eq.…`) →
`findUserEmail(linkedId)` (`GET /auth/v1/admin/users/{id}`). Missing link/account → `409
no_linked_shop`; account without email → `503`. Then `readPinCredential(linkedEmail)`; if the new code
already matches the employee's stored hash → `400 unchanged`; else hash + upsert on the **employee**
email, clear the limiter, `{ ok:true }`.

**`health.ts`** — synchronous: accept GET/HEAD, `isConfigured()` checks the six env vars are non-empty
(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SHOP_EMAIL`, `SHOP_PASSWORD`,
`ACCESS_CODE_HASH`), answer `200` or `503`; HEAD returns the same status/headers with a null body.
Never calls Supabase, never says _which_ variable is missing.

## Integration

- **Client.** `src/data/adapter.ts` (`SupabaseAdapter.requestPin`, `verifyPin`, `verifyPinDetail`,
  `requestChangePin`) POSTs these endpoints and maps answers: `401`/`429` = a real verdict on the PIN,
  everything else = `unavailable` (vendors `OfflineUnlockError`). `src/data/pin-verifier.ts` keeps a
  PBKDF2 verifier (same 210 000 work factor, Base64 storage) so an already-online phone can unlock
  offline; only a cloud-confirmed PIN creates it.
- **Database.** Migration `002_security_hardening.sql` (`pin_attempts`, `pin_rate_*` RPCs) and
  `004_shop_credentials.sql` (`shop_credentials`) are hard dependencies. `006_linked_shop.sql`
  (`shop_links`) is what `change-linked-pin` reads.
- **Build/deploy.** `vercel.json` serves `dist/`, rewrites SPA routes to `/index.html` (functions under
  `/api` still take precedence) and sets `Cache-Control: no-store` + CSP/security headers on `/api/*`.
  Vercel supplies `process.env` from project settings; `.env.example` documents most of the same names
  (it omits `SUPABASE_SERVICE_ROLE_KEY`).
- **Tooling.** `scripts/hash-pin.mjs` generates `ACCESS_CODE_HASH`; `scripts/backfill-pin-credential.mjs`
  seeds `shop_credentials`; `scripts/provision-linked-shop.mjs` can write the employee credential.
  `npm run typecheck:api` typechecks this folder with `tsconfig.api.json`.

## File inventory

| File                       | Exports/creates                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Role                                                                                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/verify-pin.ts`        | `config` (edge), `default handler`, re-exports `hashIp`/`verifyCode` for tests; internal `readPin`, `signIn`                                                                                                                                                                                                                                                                                                                                                                  | Unlock: rate-limit, verify the 6-digit code against the credential store, return a Supabase session.                                                                                         |
| `api/change-pin.ts`        | `config` (edge), `default handler`; internal `invalidRequest`                                                                                                                                                                                                                                                                                                                                                                                                                 | Settings: verify the current owner code, validate the new one, store its PBKDF2 hash on `SHOP_EMAIL`.                                                                                        |
| `api/change-linked-pin.ts` | `config` (edge), `default handler`, `USERS_PAGE_SIZE`; internal `serviceConfig`, `serviceHeaders`, `serviceGet`, `readJson`, `emailMatches`, `accountId`, `findUserIdByEmail`, `findLinkedId`, `findUserEmail`, `invalidRequest`, `storeUnavailable`                                                                                                                                                                                                                          | Owner changes the linked shop employee's code; target resolved with the service role through `shop_links`.                                                                                   |
| `api/health.ts`            | `config` (edge), `default handler` (sync), `SERVICE`, `REQUIRED_ENV`; internal `isConfigured`, `json`                                                                                                                                                                                                                                                                                                                                                                         | Public liveness + configuration probe: 200 only when all six server secrets are set, 503 otherwise; GET/HEAD.                                                                                |
| `api/_lib/pin.ts`          | `PIN_PATTERN`, `PIN_ITERATIONS`, `MAX_BODY_BYTES`, `STORE_TIMEOUT_MS`, `RPC_TIMEOUT_MS`, `toHex`, `isSixDigitPin`, `isWeakPin`, `hashPin`, `verifyCode`, `hashIp`, `ipHashSecret`, `clientIp`, `pinStoreConfigured`, `isRecord`, `consumeAttempt`, `clearFailures`, `PinStoreError`, `readPinCredential`, `writePinCredential`, `resolvePinHash`, `jsonResponse`, `isJsonRequest`, `readLimitedText`, `readJsonBody`; types `RateDecision`, `PinHashSource`, `JsonBodyResult` | All server primitives: PBKDF2, constant-time verification, salted IP hashing, durable + memory rate limiting, 1 KB body reader, `shop_credentials` reader/writer. See `api/_lib/codemap.md`. |
| `api/_lib/codemap.md`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Atlas of the shared primitives (not deployed).                                                                                                                                               |
| `api/codemap.md`           | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | This file.                                                                                                                                                                                   |
