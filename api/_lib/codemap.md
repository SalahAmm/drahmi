# api/_lib/

## Responsibility

The single implementation of every server-side primitive the PIN endpoints need, so `verify-pin`,
`change-pin` and `change-linked-pin` cannot drift apart:

- 6-digit PIN validation, PBKDF2 hashing and constant-time verification,
- one-way (salted SHA-256) client-IP identifiers,
- the durable rate limiter (Postgres RPCs, service role) with an in-memory fallback,
- the `public.shop_credentials` reader/writer and the DB-over-env precedence rule,
- bounded HTTP helpers: JSON-only detection, 1 KB body reader, generic JSON responses with security
  headers.

The folder is underscore-prefixed on purpose: Vercel does not create a function or a route for
`api/_lib/*`, so this file never becomes a public endpoint.

## Design

Constants (the contract the SQL and the client mirror):

| Constant           | Value       | Meaning                                                     |
| ------------------ | ----------- | ----------------------------------------------------------- |
| `PIN_PATTERN`      | `/^\d{6}$/` | ASCII-only (no `u` flag), length checked separately         |
| `PIN_ITERATIONS`   | `210_000`   | PBKDF2-SHA-256 work factor (same as `scripts/hash-pin.mjs`) |
| `MAX_BODY_BYTES`   | `1024`      | hard request-body cap                                       |
| `STORE_TIMEOUT_MS` | `2000`      | PostgREST / admin API timeout                               |
| `RPC_TIMEOUT_MS`   | `2000`      | rate-limit RPC timeout                                      |
| `MAX_ATTEMPTS`     | `6`         | failures per 60 s window before a block                     |
| `WINDOW_MS`        | `60_000`    | memory limiter window                                       |
| `COOLDOWN_MS`      | `60_000`    | memory limiter block                                        |

Hash format: `pbkdf2$sha256$<iterations>$<saltHex>$<hashHex>`. The parser accepts any iteration count
between 1 and 10 000 000 but requires a 32-byte digest; anything malformed returns `false` instead of
throwing (a typo in the env or a corrupted row must never become a 500 or a bypass).

**Verification is constant-time.** `verifyCode` derives the bits and XOR-accumulates the difference
over the full 32 bytes; it never short-circuits on the first mismatching byte.

**IP handling.** `hashIp(ip, secret)` = `sha256("drahmi.verify-pin.ip.v1:<secret>:<ip>")`.
`ipHashSecret()` returns `process.env.ACCESS_CODE_HASH`, or — when it is missing — a random 32-byte
per-instance salt so raw IPs never sit in memory. `clientIp` reads the first `x-forwarded-for` entry,
then `x-real-ip`, else the literal `unknown`. The raw IP is never logged, stored or forwarded.

**Rate limiting — durable first.** `consumeAttempt(ipHash)` calls the `pin_rate_failure` RPC
(create-or-update under `for update`, so concurrent Edge instances serialise) and uses the returned
`{ allowed, retry_after }`. `clearFailures` calls `pin_rate_success` and always clears the local map.
If the RPC is unavailable (no config, non-2xx, timeout, parse failure) the in-memory `Map<string,
Attempt>` applies the same 6/60 s rule, keyed by the hash, never the IP. A limiter outage therefore
never blocks the single operator out, and a durable ledger is never silently replaced by the weaker
one. `pin_rate_check` exists in SQL but the client uses `pin_rate_failure` as its counter (one atomic
write per request) rather than check-then-write.

**Credential precedence — one function.** `resolvePinHash(shopEmail)`:

1. store configured and email present → `readPinCredential`; a row wins (`source: 'database'`);
2. otherwise `ACCESS_CODE_HASH` (`source: 'environment'`);
3. otherwise `null` (callers answer 503 `server_not_configured`).

`readPinCredential` throws `PinStoreError` on any failure (network, non-2xx, non-array payload, row
without a string `pin_hash`); it returns `null` **only** for a genuinely empty result (bootstrap).
`writePinCredential` upserts with `on_conflict=shop_email` and
`prefer: resolution=merge-duplicates,return=minimal`, stamping `updated_at`.

**HTTP helpers.** `jsonResponse(status, body, extra)` always sets
`content-type: application/json; charset=utf-8`, `cache-control: no-store`,
`x-content-type-options: nosniff`, `referrer-policy: no-referrer`. `isJsonRequest` accepts
`application/json` with any `; charset=` suffix. `readLimitedText` pre-checks `content-length`, then
streams and aborts with `too_large` past 1 KB (cancelling the reader); `readJsonBody` adds
object-only parsing (`invalid` otherwise). `isRecord` is the single "plain object" predicate.

Deliberate non-features: no logging, no telemetry, no PIN in errors, no comparison against a
plaintext value, no unbounded body read, no fallback from database to environment.

## Flow

```
verify-pin  ─┬─> hashIp(clientIp, ipHashSecret) ─> consumeAttempt ─> pin_rate_failure RPC
             ├─> readLimitedText / JSON           ─> isSixDigitPin
             ├─> resolvePinHash ─> readPinCredential ─> (row | env | null)
             ├─> verifyCode (PBKDF2 + XOR compare)
             └─> clearFailures ─> pin_rate_success RPC

change-pin / change-linked-pin
             ─> pinStoreConfigured ─> readJsonBody ─> isSixDigitPin ─> isWeakPin
             ─> hashIp / consumeAttempt ─> resolvePinHash ─> verifyCode
             ─> hashPin ─> writePinCredential ─> clearFailures
```

`hashPin` generates a fresh 16-byte random salt per call and reuses `derivePinBits`
(`crypto.subtle.importKey('raw', pin, 'PBKDF2')` + `deriveBits(…, 256)`), so two calls for the same PIN
produce different valid hashes.

## Integration

- **Imported by** `api/verify-pin.ts`, `api/change-pin.ts` and `api/change-linked-pin.ts` only.
  `verify-pin.ts` re-exports `hashIp`/`verifyCode` so its unit tests keep the same public surface.
- **Writes to Postgres through** PostgREST with `SUPABASE_SERVICE_ROLE_KEY`:
  `rpc/pin_rate_failure`, `rpc/pin_rate_success` (migration `002_security_hardening.sql`) and
  `shop_credentials` (migration `004_shop_credentials.sql`).
- **Format shared with** `scripts/hash-pin.mjs` (hex PBKDF2, same 210 000 iterations) and
  `scripts/backfill-pin-credential.mjs`. `src/data/pin-verifier.ts` mirrors the algorithm on device
  but stores Base64 and a versioned record — the two formats are intentionally not interchangeable.
- **Contract with the app**: `401`/`429` are verdicts on the PIN; `503` means the store/config is
  unavailable and the client must treat the PIN as unjudged (`unavailable`), never as a failed attempt.

## File inventory

| File                  | Exports/creates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Role                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `api/_lib/pin.ts`     | `PIN_PATTERN`, `PIN_ITERATIONS`, `MAX_BODY_BYTES`, `STORE_TIMEOUT_MS`, `RPC_TIMEOUT_MS`; `toHex`, `isSixDigitPin`, `isWeakPin`, `hashPin`, `verifyCode`, `hashIp`, `ipHashSecret`, `clientIp`, `pinStoreConfigured`, `isRecord`, `consumeAttempt`, `clearFailures`, `PinStoreError`, `readPinCredential`, `writePinCredential`, `resolvePinHash`, `jsonResponse`, `isJsonRequest`, `readLimitedText`, `readJsonBody`; types `RateDecision`, `PinHashSource`, `JsonBodyResult`; internal `sha256Hex`, `hexToBytes`, `derivePinBits`, `serviceConfig`, `rateLimitConfig`, `parseRateDecision`, `callRateRpc`, memory limiter, `fetchWithTimeout`, `serviceHeaders` | All server primitives (crypto, IP hashing, rate limiting, credential store, HTTP helpers). Never routed. |
| `api/_lib/codemap.md` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | This file.                                                                                               |
