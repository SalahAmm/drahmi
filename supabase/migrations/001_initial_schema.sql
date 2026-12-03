-- Drahmi — production schema
-- One shop = one Supabase auth user. Every row is scoped with shop_id = auth.uid().
-- Run this file once in the Supabase SQL editor, then run seed.sql.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Settings (one row per shop)
-- ---------------------------------------------------------------------------
create table if not exists public.shop_settings (
  shop_id uuid primary key references auth.users (id) on delete cascade,
  shop_name text not null default 'Literie & Lits',
  language text not null default 'fr' check (language in ('fr', 'ar')),
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  currency text not null default 'da' check (currency in ('da', 'm')),
  day_start_hour integer not null default 0 check (day_start_hour between 0 and 23),
  float_da bigint not null default 0 check (float_da >= 0),
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  name_fr text not null,
  name_ar text not null,
  family text not null check (family in ('matelas', 'lits', 'autre')),
  emblem text not null,
  pinned boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_shop_idx on public.products (shop_id, sort_order);

create table if not exists public.variants (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  size_label text not null,
  sell_price_da bigint not null check (sell_price_da >= 0),
  cost_price_da bigint not null check (cost_price_da >= 0),
  availability text not null default 'stock' check (availability in ('stock', 'commande')),
  is_default boolean not null default false,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists variants_shop_idx on public.variants (shop_id, product_id);

-- ---------------------------------------------------------------------------
-- Sales, lines and payments
-- ---------------------------------------------------------------------------
create table if not exists public.sales (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  business_date date not null,
  client_name text,
  client_phone text,
  note text,
  order_state text check (order_state in ('ordered', 'workshop', 'ready', 'delivered')),
  delivery_date date,
  canceled_at timestamptz,
  cancel_reason text,
  updated_at timestamptz not null default now()
);
create index if not exists sales_shop_date_idx on public.sales (shop_id, business_date);

create table if not exists public.sale_lines (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  sale_id uuid not null references public.sales (id) on delete cascade,
  product_id uuid,
  variant_id uuid,
  name_fr text not null,
  name_ar text not null,
  emblem text not null,
  size_label text,
  unit_price_da bigint not null check (unit_price_da >= 0),
  discount_da bigint not null default 0,
  cost_da bigint check (cost_da >= 0),
  qty integer not null default 1 check (qty > 0),
  updated_at timestamptz not null default now()
);
create index if not exists sale_lines_shop_sale_idx on public.sale_lines (shop_id, sale_id);

create table if not exists public.sale_payments (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  sale_id uuid not null references public.sales (id) on delete cascade,
  amount_da bigint not null check (amount_da > 0),
  paid_at timestamptz not null,
  business_date date not null,
  kind text not null check (kind in ('total', 'avance', 'reste')),
  note text,
  updated_at timestamptz not null default now()
);
create index if not exists payments_shop_date_idx on public.sale_payments (shop_id, business_date);
create index if not exists payments_shop_sale_idx on public.sale_payments (shop_id, sale_id);

-- ---------------------------------------------------------------------------
-- Cash drawer
-- ---------------------------------------------------------------------------
create table if not exists public.cash_movements (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  category text not null check (
    category in ('masrouf', 'livraison', 'fournisseur', 'retrait', 'atelier', 'autre', 'remboursement')
  ),
  amount_da bigint not null check (amount_da > 0),
  note text,
  sale_id uuid references public.sales (id) on delete set null,
  margin_delta_da bigint,
  created_at timestamptz not null default now(),
  business_date date not null,
  updated_at timestamptz not null default now()
);
create index if not exists movements_shop_date_idx on public.cash_movements (shop_id, business_date);

create table if not exists public.day_closings (
  id uuid primary key,
  shop_id uuid not null references auth.users (id) on delete cascade,
  business_date date not null,
  counted_da bigint not null check (counted_da >= 0),
  expected_da bigint not null,
  ecart_da bigint not null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists closings_shop_date_idx on public.day_closings (shop_id, business_date);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'shop_settings', 'products', 'variants', 'sales', 'sale_lines',
    'sale_payments', 'cash_movements', 'day_closings'
  ]
  loop
    execute format('drop trigger if exists touch_%1$s on public.%1$I', table_name);
    execute format(
      'create trigger touch_%1$s before update on public.%1$I for each row execute function public.touch_updated_at()',
      table_name
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: a shop only ever sees its own rows.
-- ---------------------------------------------------------------------------
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'shop_settings', 'products', 'variants', 'sales', 'sale_lines',
    'sale_payments', 'cash_movements', 'day_closings'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from anon', table_name);
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
    execute format('drop policy if exists "%1$s_select_own" on public.%1$I', table_name);
    execute format('drop policy if exists "%1$s_insert_own" on public.%1$I', table_name);
    execute format('drop policy if exists "%1$s_update_own" on public.%1$I', table_name);
    execute format('drop policy if exists "%1$s_delete_own" on public.%1$I', table_name);
    execute format(
      'create policy "%1$s_select_own" on public.%1$I for select using (shop_id = auth.uid())',
      table_name
    );
    execute format(
      'create policy "%1$s_insert_own" on public.%1$I for insert with check (shop_id = auth.uid())',
      table_name
    );
    execute format(
      'create policy "%1$s_update_own" on public.%1$I for update using (shop_id = auth.uid()) with check (shop_id = auth.uid())',
      table_name
    );
    execute format(
      'create policy "%1$s_delete_own" on public.%1$I for delete using (shop_id = auth.uid())',
      table_name
    );
  end loop;
end;
$$;

-- Ventes, paiements et mouvements sont immuables côté client. On retire les
-- droits de suppression pour qu'aucun appel direct à PostgREST ne contourne
-- la règle « aucune suppression dure ».
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'shop_settings', 'sales', 'sale_lines', 'sale_payments', 'cash_movements', 'day_closings'
  ]
  loop
    execute format('drop policy if exists "%1$s_delete_own" on public.%1$I', table_name);
    execute format('revoke delete on public.%1$I from authenticated', table_name);
  end loop;
end;
$$;
