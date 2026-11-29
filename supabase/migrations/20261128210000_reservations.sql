create type public.reservation_status as enum ('pendiente', 'enviada', 'cancelada');

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  guest_name text not null,
  status public.reservation_status not null default 'pendiente',
  table_id uuid references public.dining_tables (id),
  order_id uuid references public.orders (id),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz,
  constraint reservations_guest_name_not_blank check (char_length(btrim(guest_name)) between 2 and 80)
);

create table public.reservation_items (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  protein_id uuid references public.proteins (id) on delete set null,
  product_name text not null,
  protein_name text,
  quantity integer not null,
  is_takeaway boolean not null default false,
  notes text,
  constraint reservation_items_quantity_positive check (quantity > 0 and quantity <= 99),
  constraint reservation_items_notes_length check (notes is null or char_length(notes) <= 300)
);

create index reservations_status_created_idx on public.reservations (status, created_at desc);
create index reservation_items_reservation_id_idx on public.reservation_items (reservation_id);

alter table public.reservations enable row level security;
alter table public.reservation_items enable row level security;

create policy reservations_select on public.reservations
  for select to authenticated
  using ((select private.current_app_role()) in ('mesero'::public.app_role, 'admin'::public.app_role));

create policy reservation_items_select on public.reservation_items
  for select to authenticated
  using ((select private.current_app_role()) in ('mesero'::public.app_role, 'admin'::public.app_role));

grant select on public.reservations to authenticated;
grant select on public.reservation_items to authenticated;

create or replace function private.create_reservation(p_guest_name text, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('mesero', 'admin');
  v_name text := btrim(coalesce(p_guest_name, ''));
  v_item jsonb;
  v_product public.products;
  v_protein public.proteins;
  v_qty integer;
  v_protein_id uuid;
  v_id uuid;
begin
  if char_length(v_name) < 2 then
    raise exception 'Escribe el nombre de la reserva';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La reserva no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'La reserva tiene demasiados productos';
  end if;

  insert into public.reservations (guest_name, created_by)
  values (v_name, v_uid)
  returning id into v_id;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::uuid and active = true;
    if not found then
      raise exception 'Hay un producto que ya no está disponible';
    end if;

    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty is null or v_qty <= 0 or v_qty > 99 then
      raise exception 'Cantidad inválida';
    end if;

    v_protein_id := null;
    if v_product.requires_protein then
      v_protein_id := nullif(v_item ->> 'protein_id', '')::uuid;
      if v_protein_id is null then
        raise exception 'Elige la proteína de %', v_product.name;
      end if;
      select * into v_protein from public.proteins where id = v_protein_id and active = true;
      if not found then
        raise exception 'Esa proteína no está disponible';
      end if;
    end if;

    insert into public.reservation_items (
      reservation_id, product_id, protein_id, product_name, protein_name, quantity, is_takeaway, notes
    ) values (
      v_id,
      v_product.id,
      v_protein_id,
      v_product.name,
      case when v_protein_id is null then null else v_protein.name end,
      v_qty,
      coalesce((v_item ->> 'is_takeaway')::boolean, false),
      nullif(btrim(v_item ->> 'notes'), '')
    );
  end loop;

  return v_id;
end;
$$;

create or replace function public.create_reservation(p_guest_name text, p_items jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.create_reservation(p_guest_name, p_items);
end;
$$;

create or replace function private.send_reservation(p_reservation_id uuid, p_table_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation public.reservations;
  v_items jsonb;
  v_result jsonb;
begin
  perform private.require_role('mesero', 'admin');
  select * into v_reservation
  from public.reservations
  where id = p_reservation_id
  for update;
  if not found then
    raise exception 'Reserva no encontrada';
  end if;
  if v_reservation.status <> 'pendiente' then
    raise exception 'Esa reserva ya no está pendiente';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', product_id,
    'quantity', quantity,
    'protein_id', protein_id,
    'is_takeaway', is_takeaway,
    'notes', notes
  ) order by id), '[]'::jsonb)
  into v_items
  from public.reservation_items
  where reservation_id = p_reservation_id;

  v_result := private.confirm_order(p_table_id, v_items);

  update public.reservations
  set status = 'enviada',
      table_id = p_table_id,
      order_id = (v_result ->> 'id')::uuid,
      sent_at = now()
  where id = p_reservation_id;

  return v_result;
end;
$$;

create or replace function public.send_reservation(p_reservation_id uuid, p_table_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.send_reservation(p_reservation_id, p_table_id);
end;
$$;

create or replace function private.cancel_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('mesero', 'admin');
  update public.reservations
  set status = 'cancelada',
      cancelled_at = now()
  where id = p_reservation_id and status = 'pendiente';
  if not found then
    raise exception 'Esa reserva ya no está pendiente';
  end if;
end;
$$;

create or replace function public.cancel_reservation(p_reservation_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.cancel_reservation(p_reservation_id);
end;
$$;

grant execute on function public.create_reservation(text, jsonb) to authenticated;
grant execute on function public.send_reservation(uuid, uuid) to authenticated;
grant execute on function public.cancel_reservation(uuid) to authenticated;
grant execute on function private.create_reservation(text, jsonb) to authenticated;
grant execute on function private.send_reservation(uuid, uuid) to authenticated;
grant execute on function private.cancel_reservation(uuid) to authenticated;

alter publication supabase_realtime add table public.reservations;
alter publication supabase_realtime add table public.reservation_items;
