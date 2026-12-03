-- Drahmi — 004 shop credentials: changeable server-side login PIN
-- =============================================================================
-- One row per shop email holding the PBKDF2 hash of the 6-digit login PIN.
--
-- Why this table exists: the PIN used to live only in the Vercel environment
-- variable ACCESS_CODE_HASH, which cannot be changed from the iPhone (it needs
-- a redeploy). /api/change-pin now writes the new hash here, and
-- /api/verify-pin reads this row before falling back to ACCESS_CODE_HASH.
--
-- Precedence (implemented in api/_lib/pin.ts):
--   * a row in this table always wins;
--   * ACCESS_CODE_HASH is only a bootstrap value, used while no row exists
--     (production starts with the current PIN 111996); after the first
--     successful PIN change the row is authoritative;
--   * when PostgREST cannot answer (table missing, outage, malformed row), the
--     API fails closed (503): it never silently falls back to the environment
--     hash.
--
-- Rollout order: apply this migration BEFORE deploying the API that reads it,
-- because /api/verify-pin reads the table on every unlock and would answer 503
-- while the table is missing. Until the first PIN change, the empty table
-- simply lets ACCESS_CODE_HASH bootstrap verification.
--
-- Security model:
--   * This table is server-side only. RLS is enabled and there is NO policy:
--     anon and authenticated have neither grants nor policies, so PostgREST
--     can never read or write it through a signed-in browser session.
--   * The Edge functions use the Supabase service role key (server-only, never
--     VITE_*) to read and upsert the row; they never expose the hash, the PIN
--     or the service key to the client.
--   * The PIN itself is PBKDF2-SHA-256 (210 000 iterations, random 16-byte
--     salt, constant-time comparison) exactly like the ACCESS_CODE_HASH
--     format: pbkdf2$sha256$210000$<saltHex>$<hashHex>.
--
-- Forward-only and idempotent: safe to run again. It does not alter existing
-- tables, policies, data or seed rows. No migration is applied automatically
-- by this repository: a human runs this file once (Supabase SQL editor or
-- CLI), then deploys the API that uses it.
--
-- How to apply (manual, by the human):
--   paste this file and run it as the project owner (postgres/service role).
-- =============================================================================

create table if not exists public.shop_credentials (
  shop_email text primary key,
  pin_hash text not null,
  updated_at timestamptz not null default now()
);

comment on table public.shop_credentials is
  'Hashed login PIN per shop email. Server-side only: RLS on with no policy, service role only.';
comment on column public.shop_credentials.shop_email is
  'Supabase auth email of the single shop account (matches SHOP_EMAIL in Vercel).';
comment on column public.shop_credentials.pin_hash is
  'PBKDF2 hash of the 6-digit PIN, format pbkdf2$sha256$<iterations>$<saltHex>$<hashHex>.';
comment on column public.shop_credentials.updated_at is
  'Last time the PIN was changed (set by the API on every upsert).';

-- Deny every client-facing role. RLS is enabled with no policy on purpose:
-- anon and authenticated have neither grants nor policies, so PostgREST can
-- never read or write this table. The service role (used only by the Edge
-- functions) is the sole reader/writer; it bypasses RLS and keeps its grants.
alter table public.shop_credentials enable row level security;
revoke all on table public.shop_credentials from public;
revoke all on table public.shop_credentials from anon;
revoke all on table public.shop_credentials from authenticated;
grant select, insert, update, delete on table public.shop_credentials to service_role;

-- Ask PostgREST to pick up the new table immediately (Supabase normally does
-- it on DDL, this makes a manual SQL-editor run deterministic).
notify pgrst, 'reload schema';
