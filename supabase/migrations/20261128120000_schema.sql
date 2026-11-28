-- Entretenedores: esquema, perfiles y RLS.
-- El rol vive en profiles, nunca en user_metadata.

create extension if not exists pgcrypto;

create type public.app_role as enum ('cajero', 'mesero', 'admin');
create type public.payment_method as enum ('efectivo', 'transferencia', 'tarjeta');
create type public.sale_status as enum ('completada', 'anulada');
create type public.order_status as enum ('pendiente', 'completado', 'anulado');
create type public.price_tariff as enum ('semana', 'fin_de_semana');
create type public.movement_reason as enum ('inicial', 'pedido', 'ajuste', 'devolucion');
create type public.discount_kind as enum ('monto', 'porcentaje');
create type public.product_code as enum ('completo', 'fuerte', 'sopa');

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres, service_role, authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  email text not null,
  role public.app_role not null default 'cajero',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_name_not_blank check (char_length(btrim(full_name)) > 0)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  code public.product_code not null unique,
  name text not null,
  requires_protein boolean not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_name_not_blank check (char_length(btrim(name)) > 0)
);

create table public.price_rules (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  tariff public.price_tariff not null,
  unit_price numeric(10, 2) not null,
  updated_at timestamptz not null default now(),
  constraint price_rules_unique unique (product_id, tariff),
  constraint price_rules_price_nonnegative check (unit_price >= 0)
);

create table public.settings (
  id integer primary key default 1,
  takeaway_surcharge numeric(10, 2) not null default 0.50,
  kitchen_green_minutes integer not null default 10,
  kitchen_yellow_minutes integer not null default 20,
  low_stock_threshold integer not null default 5,
  updated_at timestamptz not null default now(),
  constraint settings_singleton check (id = 1),
  constraint settings_surcharge_nonnegative check (takeaway_surcharge >= 0),
  constraint settings_kitchen_order check (
    kitchen_green_minutes >= 0
    and kitchen_yellow_minutes > kitchen_green_minutes
  ),
  constraint settings_low_stock_nonnegative check (low_stock_threshold >= 0)
);

create table public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique,
  active boolean not null default true,
  constraint dining_tables_number_range check (number between 1 and 25)
);

create table public.proteins (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint proteins_name_not_blank check (char_length(btrim(name)) > 0)
);

create table public.daily_inventory (
  id uuid primary key default gen_random_uuid(),
  business_date date not null,
  protein_id uuid not null references public.proteins (id),
  initial_qty integer not null,
  remaining_qty integer not null,
  updated_at timestamptz not null default now(),
  constraint daily_inventory_unique unique (business_date, protein_id),
  constraint daily_inventory_initial_nonnegative check (initial_qty >= 0),
  constraint daily_inventory_remaining_nonnegative check (remaining_qty >= 0)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number integer generated always as identity,
  table_id uuid references public.dining_tables (id),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status public.order_status not null default 'pendiente',
  notes text,
  completed_at timestamptz,
  void_reason text,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  constraint orders_notes_length check (notes is null or char_length(notes) <= 300),
  constraint orders_void_reason_length check (void_reason is null or char_length(void_reason) <= 300)
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  protein_id uuid references public.proteins (id) on delete set null,
  product_name text not null,
  protein_name text,
  quantity integer not null,
  is_takeaway boolean not null default false,
  notes text,
  constraint order_items_quantity_positive check (quantity > 0),
  constraint order_items_notes_length check (notes is null or char_length(notes) <= 300)
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  protein_id uuid not null references public.proteins (id),
  business_date date not null,
  change integer not null,
  reason public.movement_reason not null,
  order_id uuid references public.orders (id) on delete set null,
  created_by uuid references public.profiles (id),
  note text,
  created_at timestamptz not null default now(),
  constraint inventory_movements_note_length check (note is null or char_length(note) <= 300)
);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  sale_number integer generated always as identity,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  payment_method public.payment_method not null,
  subtotal numeric(10, 2) not null,
  discount_kind public.discount_kind,
  discount_value numeric(10, 2) not null default 0,
  discount numeric(10, 2) not null default 0,
  discount_reason text,
  total numeric(10, 2) not null,
  cash_received numeric(10, 2),
  status public.sale_status not null default 'completada',
  void_reason text,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  constraint sales_subtotal_nonnegative check (subtotal >= 0),
  constraint sales_discount_nonnegative check (discount >= 0),
  constraint sales_total_nonnegative check (total >= 0),
  constraint sales_discount_lte_subtotal check (discount <= subtotal),
  constraint sales_total_matches check (total = subtotal - discount),
  constraint sales_void_reason_length check (void_reason is null or char_length(void_reason) <= 300),
  constraint sales_discount_reason_length check (discount_reason is null or char_length(discount_reason) <= 300)
);

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  quantity integer not null,
  unit_price numeric(10, 2) not null,
  takeaway_surcharge numeric(10, 2) not null default 0,
  is_takeaway boolean not null default false,
  line_total numeric(10, 2) not null,
  constraint sale_items_quantity_positive check (quantity > 0),
  constraint sale_items_unit_price_nonnegative check (unit_price >= 0),
  constraint sale_items_surcharge_nonnegative check (takeaway_surcharge >= 0)
);

create index sales_created_at_idx on public.sales (created_at desc);
create index sales_user_created_at_idx on public.sales (created_by, created_at desc);
create index sale_items_sale_id_idx on public.sale_items (sale_id);
create index orders_status_created_idx on public.orders (status, created_at desc);
create index orders_table_status_idx on public.orders (table_id, status);
create index order_items_order_id_idx on public.order_items (order_id);
create index daily_inventory_date_idx on public.daily_inventory (business_date);
create index inventory_movements_protein_idx on public.inventory_movements (protein_id, created_at desc);

create or replace function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles as p
  where p.id = (select auth.uid())
    and p.active = true
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select private.current_app_role() = 'admin'::public.app_role
$$;

create or replace function public.business_date(p_at timestamptz default now())
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select (p_at at time zone 'America/Guayaquil')::date
$$;

create or replace function public.current_tariff(p_date date default public.business_date())
returns public.price_tariff
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when extract(dow from p_date) in (0, 6) then 'fin_de_semana'::public.price_tariff
    else 'semana'::public.price_tariff
  end
$$;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := 'cajero';
  v_meta_role text := coalesce(
    new.raw_user_meta_data ->> 'app_role',
    new.raw_app_meta_data ->> 'app_role',
    new.raw_user_meta_data ->> 'role',
    new.raw_app_meta_data ->> 'role'
  );
begin
  if v_meta_role in ('admin', 'cajero', 'mesero') then
    v_role := v_meta_role::public.app_role;
  end if;

  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, 'usuario'), '@', 1)),
    coalesce(new.email, ''),
    v_role
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create or replace function private.protect_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and new.id = (select auth.uid()) then
    if new.role is distinct from old.role then
      raise exception 'No puedes cambiar tu propio rol';
    end if;
    if old.active = true and new.active = false then
      raise exception 'No puedes desactivar tu propia cuenta';
    end if;
  end if;

  if lower(old.email) = 'raymond-admin@entretenedores.com' then
    if new.role is distinct from 'admin'::public.app_role or new.active is distinct from true then
      raise exception 'Esta cuenta no se puede modificar';
    end if;
  end if;

  new.email := old.email;
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_protect
  before update on public.profiles
  for each row execute function private.protect_profile();

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger products_touch before update on public.products
  for each row execute function private.touch_updated_at();
create trigger proteins_touch before update on public.proteins
  for each row execute function private.touch_updated_at();
create trigger settings_touch before update on public.settings
  for each row execute function private.touch_updated_at();
create trigger price_rules_touch before update on public.price_rules
  for each row execute function private.touch_updated_at();
create trigger daily_inventory_touch before update on public.daily_inventory
  for each row execute function private.touch_updated_at();
create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();
create trigger sales_touch before update on public.sales
  for each row execute function private.touch_updated_at();

alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.price_rules enable row level security;
alter table public.settings enable row level security;
alter table public.dining_tables enable row level security;
alter table public.proteins enable row level security;
alter table public.daily_inventory enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;

create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or (select private.current_app_role()) = 'admin'::public.app_role
  );

create policy profiles_update on public.profiles
  for update to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role)
  with check ((select private.current_app_role()) = 'admin'::public.app_role);

create policy catalog_select_products on public.products
  for select to authenticated
  using ((select private.current_app_role()) is not null);

create policy catalog_write_products on public.products
  for all to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role)
  with check ((select private.current_app_role()) = 'admin'::public.app_role);

create policy catalog_select_prices on public.price_rules
  for select to authenticated
  using ((select private.current_app_role()) is not null);

create policy catalog_write_prices on public.price_rules
  for all to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role)
  with check ((select private.current_app_role()) = 'admin'::public.app_role);

create policy settings_select on public.settings
  for select to authenticated
  using ((select private.current_app_role()) is not null);

create policy settings_update on public.settings
  for update to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role)
  with check ((select private.current_app_role()) = 'admin'::public.app_role);

create policy tables_select on public.dining_tables
  for select to authenticated
  using ((select private.current_app_role()) is not null);

create policy tables_write on public.dining_tables
  for all to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role)
  with check ((select private.current_app_role()) = 'admin'::public.app_role);

create policy proteins_select on public.proteins
  for select to authenticated
  using ((select private.current_app_role()) is not null);

create policy proteins_write on public.proteins
  for all to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role)
  with check ((select private.current_app_role()) = 'admin'::public.app_role);

create policy inventory_select on public.daily_inventory
  for select to authenticated
  using ((select private.current_app_role()) in ('mesero'::public.app_role, 'admin'::public.app_role));

create policy movements_select on public.inventory_movements
  for select to authenticated
  using ((select private.current_app_role()) = 'admin'::public.app_role);

create policy orders_select on public.orders
  for select to authenticated
  using ((select private.current_app_role()) in ('mesero'::public.app_role, 'admin'::public.app_role));

create policy order_items_select on public.order_items
  for select to authenticated
  using ((select private.current_app_role()) in ('mesero'::public.app_role, 'admin'::public.app_role));

create policy sales_select on public.sales
  for select to authenticated
  using (
    (
      (select private.current_app_role()) = 'cajero'::public.app_role
      and created_by = (select auth.uid())
    )
    or (select private.current_app_role()) = 'admin'::public.app_role
  );

create policy sale_items_select on public.sale_items
  for select to authenticated
  using (
    exists (
      select 1 from public.sales as s
      where s.id = sale_id
        and (
          (
            (select private.current_app_role()) = 'cajero'::public.app_role
            and s.created_by = (select auth.uid())
          )
          or (select private.current_app_role()) = 'admin'::public.app_role
        )
    )
  );

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.price_rules to authenticated;
grant select, update on public.settings to authenticated;
grant select, insert, update, delete on public.dining_tables to authenticated;
grant select, insert, update, delete on public.proteins to authenticated;
grant select on public.daily_inventory to authenticated;
grant select on public.inventory_movements to authenticated;
grant select on public.orders to authenticated;
grant select on public.order_items to authenticated;
grant select on public.sales to authenticated;
grant select on public.sale_items to authenticated;

revoke all on function private.current_app_role() from public, anon;
grant execute on function private.current_app_role() to authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.business_date(timestamptz) to authenticated;
grant execute on function public.current_tariff(date) to authenticated;

revoke all on function private.handle_new_user() from public, anon, authenticated;
revoke all on function private.protect_profile() from public, anon, authenticated;
revoke all on function private.touch_updated_at() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema private to supabase_auth_admin;
    grant execute on function private.handle_new_user() to supabase_auth_admin;
  end if;
end $$;

alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.order_items;
alter publication supabase_realtime add table public.daily_inventory;
