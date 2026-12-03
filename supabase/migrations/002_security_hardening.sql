-- Drahmi — 002 security hardening: durable PIN rate limiting
-- =============================================================================
-- Vercel Edge functions are stateless and horizontally scaled: the previous
-- limiter lived in a per-instance in-memory Map, so an attacker could spread
-- attempts across instances (and the operator could be locked out by a stale
-- instance). The counters now live in Postgres, behind security-definer RPCs
-- that only the service role may execute.
--
-- Forward-only and idempotent: safe to run again. It does not alter existing
-- tables, policies, data or seed rows, and it adds no extension or vendor.
--
-- How to apply (manual, by a human with the Supabase SQL editor or CLI):
--   paste this file and run it as the project owner (postgres/service role).
--   Then call public.pin_rate_cleanup() periodically (for example once a day
--   from the SQL editor, or with the service role key:
--   POST <project-url>/rest/v1/rpc/pin_rate_cleanup with an empty JSON body).
--   No extension (pg_cron included) is required or installed by this file.
--
-- Exact rate-limit rule (one row per salted SHA-256 client-IP hash):
--
--   * pin_rate_check() runs BEFORE verifying a PIN. It reports `allowed` and
--     `retry_after` (whole seconds to wait; 0 when allowed). It reads the
--     row and never writes.
--   * pin_rate_failure() runs after a wrong PIN or an invalid payload, and
--     returns the same `{allowed, retry_after}` shape for the new state.
--     Failures are counted inside a window that starts at window_start:
--       - no row              -> window_start = now(), attempts = 1;
--       - window_start is 15 minutes old or more -> the streak is restarted
--         (window_start = now(), attempts = 1); this bounds an escalation
--         streak to 15 minutes without a successful unlock;
--       - attempts < 6 and window_start is 60 seconds old or more -> the
--         60-second window is restarted (window_start = now(), attempts = 1);
--         this is what makes the limit "6 failures per 60 s", not "6 ever";
--       - otherwise           -> attempts = attempts + 1;
--       - attempts >= 10      -> blocked_until = now() + 5 minutes;
--       - else attempts >= 6  -> blocked_until = now() + 60 seconds;
--       - a failure that arrives while blocked_until is still in the future
--         is NOT counted (pin_rate_check normally rejects it first); it just
--         returns the remaining block.
--     Practical effect: the 6th failure in a 60-second window blocks 60 s;
--     each further recorded failure in the same streak re-arms 60 s, so an
--     attacker gets at most one guess per minute; the 10th failure escalates
--     to 5 minutes, and later failures keep the 5-minute block until the
--     streak expires or the operator unlocks.
--   * pin_rate_success() deletes the row: a successful unlock clears the
--     counter immediately.
--   * pin_rate_cleanup() deletes rows older than 24 hours whose block (if
--     any) has expired, and returns the number of deleted rows. It is
--     callable with the service role only.
--
-- Changing ACCESS_CODE_HASH changes the salted IP hashes, so old rows simply
-- stop matching and are removed by the cleanup; they can never block a new
-- code — this is intentional.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Attempt ledger
-- ---------------------------------------------------------------------------
create table if not exists public.pin_attempts (
  ip_hash text primary key,
  window_start timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  blocked_until timestamptz,
  constraint pin_attempts_ip_hash_length check (char_length(ip_hash) between 16 and 128)
);

create index if not exists pin_attempts_window_start_idx
  on public.pin_attempts (window_start);

comment on table public.pin_attempts is
  'Durable PIN rate-limit ledger keyed by salted SHA-256 of the client IP. Server-side only.';

-- Deny every client-facing role. RLS is enabled with no policy on purpose:
-- anon and authenticated have neither grants nor policies, so PostgREST can
-- never read or write this table. The security-definer functions below (and
-- the service role, which bypasses RLS) are the only writers.
alter table public.pin_attempts enable row level security;
revoke all on table public.pin_attempts from public;
revoke all on table public.pin_attempts from anon;
revoke all on table public.pin_attempts from authenticated;
grant select, insert, update, delete on table public.pin_attempts to service_role;

-- ---------------------------------------------------------------------------
-- Read-only rate check, called before the PIN is verified.
-- Returns: {"allowed": boolean, "retry_after": integer seconds}
-- ---------------------------------------------------------------------------
create or replace function public.pin_rate_check(p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_blocked_until timestamptz;
begin
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 128 then
    -- Fail closed on malformed input; the Edge function always sends a
    -- 64-character lowercase hex digest.
    return jsonb_build_object('allowed', false, 'retry_after', 0);
  end if;

  select pa.blocked_until
    into v_blocked_until
  from public.pin_attempts as pa
  where pa.ip_hash = p_ip_hash;

  if v_blocked_until is not null and v_blocked_until > now() then
    return jsonb_build_object(
      'allowed', false,
      'retry_after', ceil(extract(epoch from (v_blocked_until - now())))::integer
    );
  end if;

  return jsonb_build_object('allowed', true, 'retry_after', 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- Record one failed attempt. Returns the post-failure state.
-- ---------------------------------------------------------------------------
create or replace function public.pin_rate_failure(p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_window_start timestamptz;
  v_attempts integer;
  v_blocked_until timestamptz;
begin
  if p_ip_hash is null or char_length(p_ip_hash) not between 16 and 128 then
    return jsonb_build_object('allowed', false, 'retry_after', 0);
  end if;

  -- Create-if-missing, then lock the row. The primary key makes this
  -- race-free even when two Edge instances receive the same client IP at the
  -- same time; `for update` serialises the read-modify-write below.
  insert into public.pin_attempts as pa (ip_hash, window_start, attempts, blocked_until)
  values (p_ip_hash, v_now, 0, null)
  on conflict (ip_hash) do nothing;

  select pa.window_start, pa.attempts, pa.blocked_until
    into v_window_start, v_attempts, v_blocked_until
  from public.pin_attempts as pa
  where pa.ip_hash = p_ip_hash
  for update;

  if v_blocked_until is not null and v_blocked_until > v_now then
    -- A request raced past pin_rate_check. Keep the active block and do not
    -- count this attempt.
    return jsonb_build_object(
      'allowed', false,
      'retry_after', ceil(extract(epoch from (v_blocked_until - v_now)))::integer
    );
  end if;

  if v_window_start is null or v_window_start <= v_now - interval '15 minutes' then
    -- Escalation streak expired: start over.
    v_attempts := 1;
    v_window_start := v_now;
    v_blocked_until := null;
  elsif v_attempts < 6 and v_window_start <= v_now - interval '60 seconds' then
    -- Fewer than 6 failures in the previous 60-second window: restart it.
    v_attempts := 1;
    v_window_start := v_now;
    v_blocked_until := null;
  else
    v_attempts := v_attempts + 1;
    v_blocked_until := null;
  end if;

  if v_attempts >= 10 then
    v_blocked_until := v_now + interval '5 minutes';
  elsif v_attempts >= 6 then
    v_blocked_until := v_now + interval '60 seconds';
  end if;

  update public.pin_attempts as pa
  set window_start = v_window_start,
      attempts = v_attempts,
      blocked_until = v_blocked_until
  where pa.ip_hash = p_ip_hash;

  if v_blocked_until is not null then
    return jsonb_build_object(
      'allowed', false,
      'retry_after', ceil(extract(epoch from (v_blocked_until - v_now)))::integer
    );
  end if;

  return jsonb_build_object('allowed', true, 'retry_after', 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- Successful unlock: clear the ledger entry for this IP hash.
-- ---------------------------------------------------------------------------
create or replace function public.pin_rate_success(p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_ip_hash is not null and char_length(p_ip_hash) between 16 and 128 then
    delete from public.pin_attempts where ip_hash = p_ip_hash;
  end if;

  return jsonb_build_object('allowed', true, 'retry_after', 0);
end;
$$;

-- ---------------------------------------------------------------------------
-- Cleanup of stale rows (older than 24 hours, no active block left).
-- ---------------------------------------------------------------------------
create or replace function public.pin_rate_cleanup()
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted bigint;
begin
  delete from public.pin_attempts
  where window_start <= now() - interval '24 hours'
    and (blocked_until is null or blocked_until <= now());

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: server-side only. Postgres grants EXECUTE on new functions to
-- PUBLIC by default and Supabase adds anon/authenticated through default
-- privileges, so revoke explicitly before granting to the service role.
-- ---------------------------------------------------------------------------
revoke all on function public.pin_rate_check(text) from public;
revoke all on function public.pin_rate_failure(text) from public;
revoke all on function public.pin_rate_success(text) from public;
revoke all on function public.pin_rate_cleanup() from public;

revoke all on function public.pin_rate_check(text) from anon, authenticated;
revoke all on function public.pin_rate_failure(text) from anon, authenticated;
revoke all on function public.pin_rate_success(text) from anon, authenticated;
revoke all on function public.pin_rate_cleanup() from anon, authenticated;

grant execute on function public.pin_rate_check(text) to service_role;
grant execute on function public.pin_rate_failure(text) to service_role;
grant execute on function public.pin_rate_success(text) to service_role;
grant execute on function public.pin_rate_cleanup() to service_role;

comment on function public.pin_rate_check(text) is
  'PIN rate-limit check. Returns {"allowed": boolean, "retry_after": seconds}. Service role only.';
comment on function public.pin_rate_failure(text) is
  'Record a failed PIN attempt (6/60 s -> 60 s block, 10 in a 15-min streak -> 5 min block). Service role only.';
comment on function public.pin_rate_success(text) is
  'Clear the PIN rate-limit ledger after a successful unlock. Service role only.';
comment on function public.pin_rate_cleanup() is
  'Delete PIN rate-limit rows older than 24 h. Returns the deleted count. Service role only.';

-- Ask PostgREST to pick up the new RPCs immediately (Supabase normally does it
-- on DDL, this makes a manual SQL-editor run deterministic).
notify pgrst, 'reload schema';
