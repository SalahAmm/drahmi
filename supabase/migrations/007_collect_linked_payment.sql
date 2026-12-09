-- Drahmi — 007 encaissement d'un reste sur une vente de la boutique liée.
-- =============================================================================
-- Le propriétaire ne peut pas écrire dans la boutique liée (aucune policy
-- insert). Ce fichier ajoute LE seul chemin d'écriture admis : encaisser le
-- reste d'une vente de l'employé, à la livraison, depuis son propre téléphone.
--
-- La fonction est `security definer` et valide tout en SQL : la vente doit
-- appartenir à la boutique liée de l'appelant, ne pas être annulée, et le
-- montant doit être strictement positif et inférieur ou égal au reste calculé
-- sur les lignes et les paiements. Un client ne peut donc pas surpayer, ni
-- écrire sur une autre boutique, même en appelant PostgREST directement.
--
-- Additif et rejouable. Peut être retiré sans toucher aux migrations 001→006 :
--   drop function if exists public.collect_linked_payment(uuid, bigint);
-- =============================================================================

create or replace function public.collect_linked_payment(
  p_sale_id uuid,
  p_amount_da bigint
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_shop uuid;
  v_canceled timestamptz;
  v_total bigint;
  v_paid bigint;
  v_reste bigint;
  v_day_start integer;
  v_business_date date;
  v_payment_id uuid := gen_random_uuid();
begin
  v_shop := public.linked_shop_id();
  if v_shop is null then
    raise exception 'linked shop not found' using errcode = '42501';
  end if;

  if p_amount_da is null or p_amount_da <= 0 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;

  -- Lock the sale for the rest of the transaction: two concurrent collections
  -- (double tap, retry, second device) must not both read the same balance and
  -- each insert a full reste.
  select s.canceled_at
    into v_canceled
  from public.sales s
  where s.id = p_sale_id
    and s.shop_id = v_shop
  for update;

  if not found then
    raise exception 'sale not found in linked shop' using errcode = '42501';
  end if;

  if v_canceled is not null then
    raise exception 'sale is canceled' using errcode = '22023';
  end if;

  select coalesce(sum(l.unit_price_da * l.qty - l.discount_da), 0)
    into v_total
  from public.sale_lines l
  where l.sale_id = p_sale_id
    and l.shop_id = v_shop;

  select coalesce(sum(p.amount_da), 0)
    into v_paid
  from public.sale_payments p
  where p.sale_id = p_sale_id
    and p.shop_id = v_shop;

  v_reste := greatest(v_total - v_paid, 0);

  if v_reste <= 0 then
    raise exception 'nothing left to collect' using errcode = '22023';
  end if;

  if p_amount_da > v_reste then
    raise exception 'amount exceeds the remaining balance' using errcode = '22023';
  end if;

  -- Defensive: the row is locked above, so this can only fire on a bug.
  if v_paid + p_amount_da > v_total then
    raise exception 'amount exceeds the sale total' using errcode = '22023';
  end if;

  -- The owner's day-start governs the employee's sale dates too: read it from
  -- the owner's settings (the linked shop has no settings row of its own).
  select coalesce(s.day_start_hour, 0)
    into v_day_start
  from public.shop_links l
  left join public.shop_settings s on s.shop_id = l.owner_id
  where l.linked_id = v_shop
  limit 1;

  -- Same business-date rule as the app: local Algerian time, shifted by the
  -- shop's day start hour.
  v_business_date := (
    (now() at time zone 'Africa/Algiers') - make_interval(hours => coalesce(v_day_start, 0))
  )::date;

  insert into public.sale_payments (
    id, shop_id, sale_id, amount_da, paid_at, business_date, kind, note, updated_at
  )
  values (
    v_payment_id, v_shop, p_sale_id, p_amount_da, now(), v_business_date, 'reste', null, now()
  );

  return v_payment_id;
end;
$$;

revoke all on function public.collect_linked_payment(uuid, bigint) from public;
revoke all on function public.collect_linked_payment(uuid, bigint) from anon;
grant execute on function public.collect_linked_payment(uuid, bigint) to authenticated;

comment on function public.collect_linked_payment(uuid, bigint) is
  'Encaisse le reste d''une vente de la boutique liée. Seul chemin d''écriture du propriétaire.';

notify pgrst, 'reload schema';
