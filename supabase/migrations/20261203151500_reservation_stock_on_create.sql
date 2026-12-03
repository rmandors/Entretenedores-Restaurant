alter table public.inventory_movements
  add column if not exists reservation_id uuid references public.reservations (id) on delete set null;

create index if not exists inventory_movements_reservation_id_idx
  on public.inventory_movements (reservation_id);

create or replace function private.change_protein_stock_from_reservation(
  p_reservation_id uuid,
  p_consume boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_date date := public.business_date();
  v_need integer;
  v_protein_id uuid;
  v_inv public.daily_inventory;
  v_name text;
begin
  perform private.ensure_daily_inventory(v_date);

  create temporary table if not exists tmp_reservation_protein_need (
    protein_id uuid primary key,
    need integer not null
  ) on commit drop;
  delete from tmp_reservation_protein_need where true;

  insert into tmp_reservation_protein_need (protein_id, need)
  select protein_id, sum(quantity)::integer
  from public.reservation_items
  where reservation_id = p_reservation_id and protein_id is not null
  group by protein_id;

  for v_need, v_protein_id in select need, protein_id from tmp_reservation_protein_need
  loop
    select * into v_inv
    from public.daily_inventory
    where business_date = v_date and protein_id = v_protein_id
    for update;

    select name into v_name from public.proteins where id = v_protein_id;

    if p_consume then
      if v_inv.remaining_qty <= 0 then
        raise exception 'Agotado: %', v_name;
      end if;
      if v_inv.remaining_qty < v_need then
        raise exception 'Solo quedan % unidades de %', v_inv.remaining_qty, v_name;
      end if;

      update public.daily_inventory
      set remaining_qty = remaining_qty - v_need
      where business_date = v_date and protein_id = v_protein_id;

      insert into public.inventory_movements (
        protein_id, business_date, change, reason, reservation_id, created_by, note
      ) values (
        v_protein_id, v_date, -v_need, 'pedido', p_reservation_id, v_uid, 'reserva'
      );
    else
      update public.daily_inventory
      set remaining_qty = remaining_qty + v_need
      where business_date = v_date and protein_id = v_protein_id;

      insert into public.inventory_movements (
        protein_id, business_date, change, reason, reservation_id, created_by, note
      ) values (
        v_protein_id, v_date, v_need, 'devolucion', p_reservation_id, v_uid, 'cancelación de reserva'
      );
    end if;
  end loop;
end;
$$;

revoke all on function private.change_protein_stock_from_reservation(uuid, boolean) from public, anon;
grant execute on function private.change_protein_stock_from_reservation(uuid, boolean) to authenticated;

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

  perform private.change_protein_stock_from_reservation(v_id, true);

  return v_id;
end;
$$;

drop function if exists private.confirm_order(uuid, jsonb);

create or replace function private.confirm_order(
  p_table_id uuid,
  p_items jsonb,
  p_consume_stock boolean default true,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('mesero', 'admin');
  v_date date := public.business_date();
  v_item jsonb;
  v_product public.products;
  v_protein public.proteins;
  v_qty integer;
  v_all_takeaway boolean := true;
  v_need integer;
  v_inv public.daily_inventory;
  v_order_id uuid;
  v_number integer;
  v_created timestamptz;
  v_protein_id uuid;
  v_item_notes text;
  v_order_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  perform private.ensure_daily_inventory(v_date);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'El pedido tiene demasiados productos';
  end if;
  if v_order_notes is not null and char_length(v_order_notes) > 300 then
    raise exception 'La nota del pedido es demasiado larga';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if coalesce((v_item ->> 'is_takeaway')::boolean, false) is not true then
      v_all_takeaway := false;
    end if;
  end loop;

  if not v_all_takeaway and p_table_id is null then
    raise exception 'Elige una mesa';
  end if;

  if p_table_id is not null and not exists (
    select 1 from public.dining_tables where id = p_table_id and active = true
  ) then
    raise exception 'Esa mesa no existe';
  end if;

  create temporary table if not exists tmp_protein_need (
    protein_id uuid primary key,
    need integer not null
  ) on commit drop;
  delete from tmp_protein_need where true;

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

    if v_product.requires_protein then
      v_protein_id := nullif(v_item ->> 'protein_id', '')::uuid;
      if v_protein_id is null then
        raise exception 'Elige la proteína de %', v_product.name;
      end if;
      select * into v_protein from public.proteins where id = v_protein_id and active = true;
      if not found then
        raise exception 'Esa proteína no está disponible';
      end if;
      insert into tmp_protein_need (protein_id, need)
      values (v_protein_id, v_qty)
      on conflict (protein_id) do update set need = tmp_protein_need.need + excluded.need;
    end if;
  end loop;

  if p_consume_stock then
    for v_need, v_protein_id in select need, protein_id from tmp_protein_need
    loop
      select * into v_inv
      from public.daily_inventory
      where business_date = v_date and protein_id = v_protein_id
      for update;

      select name into v_item_notes from public.proteins where id = v_protein_id;

      if v_inv.remaining_qty <= 0 then
        raise exception 'Agotado: %', v_item_notes;
      end if;
      if v_inv.remaining_qty < v_need then
        raise exception 'Solo quedan % unidades de %', v_inv.remaining_qty, v_item_notes;
      end if;
    end loop;
  end if;

  insert into public.orders (table_id, created_by, status, notes)
  values (p_table_id, v_uid, 'pendiente', v_order_notes)
  returning id, order_number, created_at into v_order_id, v_number, v_created;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    select * into v_product from public.products where id = (v_item ->> 'product_id')::uuid;
    v_qty := (v_item ->> 'quantity')::integer;

    insert into public.order_items (
      order_id, product_id, protein_id, product_name, protein_name, quantity, is_takeaway, notes
    ) values (
      v_order_id,
      v_product.id,
      case when v_product.requires_protein then (v_item ->> 'protein_id')::uuid else null end,
      v_product.name,
      case when v_product.requires_protein then (select name from public.proteins where id = (v_item ->> 'protein_id')::uuid) else null end,
      v_qty,
      coalesce((v_item ->> 'is_takeaway')::boolean, false),
      nullif(btrim(v_item ->> 'notes'), '')
    );
  end loop;

  if p_consume_stock then
    for v_need, v_protein_id in select need, protein_id from tmp_protein_need
    loop
      update public.daily_inventory
      set remaining_qty = remaining_qty - v_need
      where business_date = v_date and protein_id = v_protein_id;

      insert into public.inventory_movements (
        protein_id, business_date, change, reason, order_id, created_by
      ) values (
        v_protein_id, v_date, -v_need, 'pedido', v_order_id, v_uid
      );
    end loop;
  end if;

  return jsonb_build_object('id', v_order_id, 'order_number', v_number, 'created_at', v_created);
end;
$$;

create or replace function public.confirm_order(p_table_id uuid, p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.confirm_order(p_table_id, p_items, true, null);
end;
$$;

revoke all on function private.confirm_order(uuid, jsonb, boolean, text) from public, anon;
grant execute on function private.confirm_order(uuid, jsonb, boolean, text) to authenticated;
grant execute on function public.confirm_order(uuid, jsonb) to authenticated;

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

  v_result := private.confirm_order(
    p_table_id,
    v_items,
    false,
    'Reserva a nombre de ' || v_reservation.guest_name
  );

  update public.reservations
  set status = 'enviada',
      table_id = p_table_id,
      order_id = (v_result ->> 'id')::uuid,
      sent_at = now()
  where id = p_reservation_id;

  return v_result;
end;
$$;

create or replace function private.cancel_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation public.reservations;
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

  perform private.change_protein_stock_from_reservation(p_reservation_id, false);

  update public.reservations
  set status = 'cancelada',
      cancelled_at = now()
  where id = p_reservation_id;
end;
$$;
