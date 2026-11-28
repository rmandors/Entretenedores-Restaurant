-- Operaciones atómicas. Lógica en private; public solo expone envoltorios.

create or replace function private.require_role(variadic p_roles public.app_role[])
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role public.app_role;
begin
  if v_uid is null then
    raise exception 'No autenticado';
  end if;
  select p.role into v_role
  from public.profiles as p
  where p.id = v_uid and p.active = true;
  if v_role is null or not (v_role = any (p_roles)) then
    raise exception 'No autorizado';
  end if;
  return v_uid;
end;
$$;

create or replace function private.ensure_daily_inventory(p_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_protein record;
  v_prev integer;
begin
  for v_protein in
    select id from public.proteins where active = true
  loop
    if exists (
      select 1 from public.daily_inventory
      where business_date = p_date and protein_id = v_protein.id
    ) then
      continue;
    end if;

    select remaining_qty into v_prev
    from public.daily_inventory
    where protein_id = v_protein.id
      and business_date < p_date
    order by business_date desc
    limit 1;

    v_prev := coalesce(v_prev, 0);

    insert into public.daily_inventory (business_date, protein_id, initial_qty, remaining_qty)
    values (p_date, v_protein.id, v_prev, v_prev);
  end loop;
end;
$$;

create or replace function public.ensure_daily_inventory(p_date date default public.business_date())
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.require_role('mesero', 'admin');
  perform private.ensure_daily_inventory(p_date);
end;
$$;

create or replace function private.list_daily_inventory(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('mesero', 'admin');
  perform private.ensure_daily_inventory(p_date);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id,
      'business_date', d.business_date,
      'protein_id', d.protein_id,
      'initial_qty', d.initial_qty,
      'remaining_qty', d.remaining_qty
    ) order by d.protein_id)
    from public.daily_inventory d
    where d.business_date = p_date
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_daily_inventory(p_date date default public.business_date())
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.list_daily_inventory(p_date);
end;
$$;

create or replace function private.confirm_order(p_table_id uuid, p_items jsonb)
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
  v_notes text;
begin
  perform private.ensure_daily_inventory(v_date);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'El pedido tiene demasiados productos';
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

  for v_need, v_protein_id in select need, protein_id from tmp_protein_need
  loop
    select * into v_inv
    from public.daily_inventory
    where business_date = v_date and protein_id = v_protein_id
    for update;

    select name into v_notes from public.proteins where id = v_protein_id;

    if v_inv.remaining_qty <= 0 then
      raise exception 'Agotado: %', v_notes;
    end if;
    if v_inv.remaining_qty < v_need then
      raise exception 'Solo quedan % unidades de %', v_inv.remaining_qty, v_notes;
    end if;
  end loop;

  insert into public.orders (table_id, created_by, status)
  values (p_table_id, v_uid, 'pendiente')
  returning id, order_number, created_at into v_order_id, v_number, v_created;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    select * into v_product from public.products where id = (v_item ->> 'product_id')::uuid;
    v_qty := (v_item ->> 'quantity')::integer;
    v_protein_id := null;
    v_notes := nullif(btrim(v_item ->> 'notes'), '');
    if v_product.requires_protein then
      v_protein_id := (v_item ->> 'protein_id')::uuid;
      select name into v_notes from public.proteins where id = v_protein_id;
      -- v_notes reused wrongly; keep protein name separate
    end if;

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
  return private.confirm_order(p_table_id, p_items);
end;
$$;

create or replace function private.complete_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('mesero', 'admin');
  update public.orders
  set status = 'completado', completed_at = now()
  where id = p_order_id and status = 'pendiente';
  if not found then
    raise exception 'Ese pedido ya no está pendiente';
  end if;
end;
$$;

create or replace function public.complete_order(p_order_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.complete_order(p_order_id);
end;
$$;

create or replace function private.void_order(p_order_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('admin');
  v_order public.orders;
  v_date date;
  v_item record;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Escribe el motivo de la anulación';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Pedido no encontrado';
  end if;
  if v_order.status = 'anulado' then
    raise exception 'Ese pedido ya está anulado';
  end if;

  v_date := public.business_date(v_order.created_at);
  perform private.ensure_daily_inventory(v_date);

  for v_item in
    select protein_id, sum(quantity) as qty
    from public.order_items
    where order_id = p_order_id and protein_id is not null
    group by protein_id
  loop
    update public.daily_inventory
    set remaining_qty = remaining_qty + v_item.qty
    where business_date = v_date and protein_id = v_item.protein_id;

    insert into public.inventory_movements (
      protein_id, business_date, change, reason, order_id, created_by, note
    ) values (
      v_item.protein_id, v_date, v_item.qty, 'devolucion', p_order_id, v_uid, btrim(p_reason)
    );
  end loop;

  update public.orders
  set status = 'anulado',
      void_reason = btrim(p_reason),
      voided_at = now(),
      voided_by = v_uid
  where id = p_order_id;
end;
$$;

create or replace function public.void_order(p_order_id uuid, p_reason text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.void_order(p_order_id, p_reason);
end;
$$;

create or replace function private.register_sale(
  p_items jsonb,
  p_payment_method public.payment_method,
  p_discount_kind public.discount_kind,
  p_discount_value numeric,
  p_discount_reason text,
  p_cash_received numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('cajero', 'admin');
  v_tariff public.price_tariff := public.current_tariff();
  v_surcharge numeric(10, 2);
  v_item jsonb;
  v_product public.products;
  v_qty integer;
  v_price numeric(10, 2);
  v_line numeric(10, 2);
  v_takeaway boolean;
  v_applied_surcharge numeric(10, 2);
  v_subtotal numeric(10, 2) := 0;
  v_discount numeric(10, 2) := 0;
  v_total numeric(10, 2);
  v_sale_id uuid;
  v_number integer;
  v_created timestamptz;
begin
  select takeaway_surcharge into v_surcharge from public.settings where id = 1;
  v_surcharge := coalesce(v_surcharge, 0);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;

  create temporary table if not exists tmp_sale_lines (
    product_id uuid,
    product_name text,
    quantity integer,
    unit_price numeric(10, 2),
    takeaway_surcharge numeric(10, 2),
    is_takeaway boolean,
    line_total numeric(10, 2)
  ) on commit drop;
  delete from tmp_sale_lines where true;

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
    select unit_price into v_price
    from public.price_rules
    where product_id = v_product.id and tariff = v_tariff;
    if v_price is null then
      raise exception 'Falta el precio de %', v_product.name;
    end if;
    v_takeaway := coalesce((v_item ->> 'is_takeaway')::boolean, false);
    v_applied_surcharge := case when v_takeaway then v_surcharge else 0 end;
    v_line := round((v_price + v_applied_surcharge) * v_qty, 2);
    v_subtotal := v_subtotal + v_line;
    insert into tmp_sale_lines values (
      v_product.id, v_product.name, v_qty, v_price, v_applied_surcharge, v_takeaway, v_line
    );
  end loop;

  p_discount_value := coalesce(p_discount_value, 0);
  if p_discount_value < 0 then
    raise exception 'Descuento inválido';
  end if;

  if p_discount_kind = 'porcentaje' then
    if p_discount_value > 100 then
      raise exception 'El porcentaje no puede ser mayor a 100';
    end if;
    v_discount := round(v_subtotal * p_discount_value / 100, 2);
  elsif p_discount_kind = 'monto' then
    v_discount := round(p_discount_value, 2);
  else
    v_discount := 0;
    p_discount_kind := null;
    p_discount_value := 0;
  end if;

  if v_discount > v_subtotal then
    v_discount := v_subtotal;
  end if;
  if v_discount > 0 and (p_discount_reason is null or char_length(btrim(p_discount_reason)) < 3) then
    raise exception 'Escribe el motivo del descuento';
  end if;

  v_total := v_subtotal - v_discount;

  if p_payment_method = 'efectivo' then
    p_cash_received := coalesce(p_cash_received, v_total);
    if p_cash_received < v_total then
      raise exception 'El monto recibido es menor al total';
    end if;
  else
    p_cash_received := null;
  end if;

  if p_notes is not null and char_length(btrim(p_notes)) > 300 then
    raise exception 'La nota es demasiado larga';
  end if;

  insert into public.sales (
    created_by, payment_method, subtotal, discount_kind, discount_value, discount,
    discount_reason, notes, total, cash_received, status
  ) values (
    v_uid, p_payment_method, v_subtotal, p_discount_kind, coalesce(p_discount_value, 0), v_discount,
    case when v_discount > 0 then btrim(p_discount_reason) else null end,
    nullif(btrim(p_notes), ''),
    v_total, p_cash_received, 'completada'
  ) returning id, sale_number, created_at into v_sale_id, v_number, v_created;

  insert into public.sale_items (
    sale_id, product_id, product_name, quantity, unit_price, takeaway_surcharge, is_takeaway, line_total
  )
  select v_sale_id, product_id, product_name, quantity, unit_price, takeaway_surcharge, is_takeaway, line_total
  from tmp_sale_lines;

  return jsonb_build_object(
    'id', v_sale_id,
    'sale_number', v_number,
    'created_at', v_created,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'total', v_total
  );
end;
$$;

create or replace function public.register_sale(
  p_items jsonb,
  p_payment_method public.payment_method,
  p_discount_kind public.discount_kind default null,
  p_discount_value numeric default 0,
  p_discount_reason text default null,
  p_cash_received numeric default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.register_sale(
    p_items, p_payment_method, p_discount_kind, p_discount_value, p_discount_reason, p_cash_received, p_notes
  );
end;
$$;

create or replace function private.void_sale(p_sale_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('admin');
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Escribe el motivo de la anulación';
  end if;
  update public.sales
  set status = 'anulada',
      void_reason = btrim(p_reason),
      voided_at = now(),
      voided_by = v_uid
  where id = p_sale_id and status = 'completada';
  if not found then
    raise exception 'Esa venta no se puede anular';
  end if;
end;
$$;

create or replace function public.void_sale(p_sale_id uuid, p_reason text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.void_sale(p_sale_id, p_reason);
end;
$$;

create or replace function private.set_daily_inventory(p_protein_id uuid, p_date date, p_initial integer, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('admin');
  v_old public.daily_inventory;
  v_consumed integer;
  v_delta integer;
begin
  if p_initial is null or p_initial < 0 then
    raise exception 'La cantidad no puede ser negativa';
  end if;
  if not exists (select 1 from public.proteins where id = p_protein_id) then
    raise exception 'Proteína no encontrada';
  end if;

  perform private.ensure_daily_inventory(p_date);

  select * into v_old
  from public.daily_inventory
  where business_date = p_date and protein_id = p_protein_id
  for update;

  v_consumed := greatest(v_old.initial_qty - v_old.remaining_qty, 0);
  if p_initial < v_consumed then
    raise exception 'Ya se usaron % unidades; el inicial no puede ser menor', v_consumed;
  end if;

  v_delta := (p_initial - v_consumed) - v_old.remaining_qty;

  update public.daily_inventory
  set initial_qty = p_initial, remaining_qty = p_initial - v_consumed
  where id = v_old.id;

  if v_delta <> 0 then
    insert into public.inventory_movements (
      protein_id, business_date, change, reason, created_by, note
    ) values (
      p_protein_id, p_date, v_delta, 'ajuste', v_uid, coalesce(nullif(btrim(p_note), ''), 'Conteo')
    );
  end if;
end;
$$;

create or replace function public.set_daily_inventory(p_protein_id uuid, p_date date, p_initial integer, p_note text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.set_daily_inventory(p_protein_id, p_date, p_initial, p_note);
end;
$$;

create or replace function private.adjust_inventory(p_protein_id uuid, p_date date, p_change integer, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('admin');
  v_old public.daily_inventory;
begin
  if p_change is null or p_change = 0 then
    raise exception 'El ajuste no puede ser cero';
  end if;
  if p_note is null or char_length(btrim(p_note)) < 3 then
    raise exception 'Escribe el motivo del ajuste';
  end if;

  perform private.ensure_daily_inventory(p_date);

  select * into v_old
  from public.daily_inventory
  where business_date = p_date and protein_id = p_protein_id
  for update;

  if v_old.remaining_qty + p_change < 0 then
    raise exception 'El stock no puede quedar negativo';
  end if;

  update public.daily_inventory
  set remaining_qty = remaining_qty + p_change
  where id = v_old.id;

  insert into public.inventory_movements (
    protein_id, business_date, change, reason, created_by, note
  ) values (
    p_protein_id, p_date, p_change, 'ajuste', v_uid, btrim(p_note)
  );
end;
$$;

create or replace function public.adjust_inventory(p_protein_id uuid, p_date date, p_change integer, p_note text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.adjust_inventory(p_protein_id, p_date, p_change, p_note);
end;
$$;

create or replace function private.get_kpis(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from timestamptz;
  v_to timestamptz;
  v_result jsonb;
begin
  perform private.require_role('admin');
  v_from := (p_from::text || ' 00:00:00')::timestamp at time zone 'America/Guayaquil';
  v_to := ((p_to + 1)::text || ' 00:00:00')::timestamp at time zone 'America/Guayaquil';

  select jsonb_build_object(
    'sales_count', coalesce((
      select count(*) from public.sales
      where status = 'completada' and created_at >= v_from and created_at < v_to
    ), 0),
    'revenue', coalesce((
      select sum(total) from public.sales
      where status = 'completada' and created_at >= v_from and created_at < v_to
    ), 0),
    'discounts', coalesce((
      select sum(discount) from public.sales
      where status = 'completada' and created_at >= v_from and created_at < v_to
    ), 0),
    'avg_ticket', coalesce((
      select avg(total) from public.sales
      where status = 'completada' and created_at >= v_from and created_at < v_to
    ), 0),
    'by_product', coalesce((
      select jsonb_agg(jsonb_build_object('name', product_name, 'quantity', quantity, 'revenue', revenue) order by revenue desc)
      from (
        select si.product_name, sum(si.quantity) as quantity, sum(si.line_total) as revenue
        from public.sale_items as si
        join public.sales as s on s.id = si.sale_id
        where s.status = 'completada' and s.created_at >= v_from and s.created_at < v_to
        group by si.product_name
      ) as p
    ), '[]'::jsonb),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', day, 'revenue', revenue, 'sales_count', sales_count) order by day)
      from (
        select public.business_date(created_at) as day, sum(total) as revenue, count(*) as sales_count
        from public.sales
        where status = 'completada' and created_at >= v_from and created_at < v_to
        group by 1
      ) as d
    ), '[]'::jsonb),
    'by_hour', coalesce((
      select jsonb_agg(jsonb_build_object(
        'hour', minute_of_day / 60,
        'minute', minute_of_day,
        'label', to_char(make_time(minute_of_day / 60, minute_of_day % 60, 0), 'HH24:MI'),
        'sales_count', sales_count,
        'revenue', revenue
      ) order by minute_of_day)
      from (
        select
          (
            extract(hour from created_at at time zone 'America/Guayaquil')::int * 60
            + (extract(minute from created_at at time zone 'America/Guayaquil')::int / 5) * 5
          ) as minute_of_day,
          count(*) as sales_count,
          sum(total) as revenue
        from public.sales
        where status = 'completada' and created_at >= v_from and created_at < v_to
        group by 1
      ) as h
    ), '[]'::jsonb),
    'by_payment', coalesce((
      select jsonb_agg(jsonb_build_object('method', payment_method, 'revenue', revenue, 'sales_count', sales_count))
      from (
        select payment_method, sum(total) as revenue, count(*) as sales_count
        from public.sales
        where status = 'completada' and created_at >= v_from and created_at < v_to
        group by payment_method
      ) as pay
    ), '[]'::jsonb),
    'takeaway_share', coalesce((
      select jsonb_build_object(
        'takeaway_qty', coalesce(sum(si.quantity) filter (where si.is_takeaway), 0),
        'dine_in_qty', coalesce(sum(si.quantity) filter (where not si.is_takeaway), 0)
      )
      from public.sale_items as si
      join public.sales as s on s.id = si.sale_id
      where s.status = 'completada' and s.created_at >= v_from and s.created_at < v_to
    ), jsonb_build_object('takeaway_qty', 0, 'dine_in_qty', 0)),
    'protein_usage', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'quantity', quantity) order by quantity desc)
      from (
        select coalesce(oi.protein_name, 'Sin proteína') as name, sum(oi.quantity) as quantity
        from public.order_items as oi
        join public.orders as o on o.id = oi.order_id
        where o.status <> 'anulado' and o.created_at >= v_from and o.created_at < v_to
          and oi.protein_id is not null
        group by 1
      ) as pr
    ), '[]'::jsonb),
    'avg_prep_minutes', coalesce((
      select avg(extract(epoch from (completed_at - created_at)) / 60.0)
      from public.orders
      where status = 'completado' and completed_at is not null
        and created_at >= v_from and created_at < v_to
    ), 0),
    'by_user', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'revenue', revenue, 'sales_count', sales_count) order by revenue desc)
      from (
        select p.full_name as name, sum(s.total) as revenue, count(*) as sales_count
        from public.sales as s
        join public.profiles as p on p.id = s.created_by
        where s.status = 'completada' and s.created_at >= v_from and s.created_at < v_to
        group by p.full_name
      ) as u
    ), '[]'::jsonb),
    'compare', coalesce((
      select jsonb_build_object(
        'sold_qty', (
          select coalesce(sum(si.quantity), 0)
          from public.sale_items as si
          join public.sales as s on s.id = si.sale_id
          where s.status = 'completada' and s.created_at >= v_from and s.created_at < v_to
        ),
        'ordered_qty', (
          select coalesce(sum(oi.quantity), 0)
          from public.order_items as oi
          join public.orders as o on o.id = oi.order_id
          where o.status <> 'anulado' and o.created_at >= v_from and o.created_at < v_to
        )
      )
    ), jsonb_build_object('sold_qty', 0, 'ordered_qty', 0))
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.get_kpis(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  return private.get_kpis(p_from, p_to);
end;
$$;

revoke all on function private.require_role(public.app_role[]) from public, anon, authenticated;
revoke all on function private.ensure_daily_inventory(date) from public, anon;
revoke all on function private.confirm_order(uuid, jsonb) from public, anon;
revoke all on function private.complete_order(uuid) from public, anon;
revoke all on function private.void_order(uuid, text) from public, anon;
revoke all on function private.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text) from public, anon;
revoke all on function private.void_sale(uuid, text) from public, anon;
revoke all on function private.set_daily_inventory(uuid, date, integer, text) from public, anon;
revoke all on function private.adjust_inventory(uuid, date, integer, text) from public, anon;
revoke all on function private.get_kpis(date, date) from public, anon;
revoke all on function private.list_daily_inventory(date) from public, anon;

grant execute on function private.ensure_daily_inventory(date) to authenticated;
grant execute on function private.list_daily_inventory(date) to authenticated;
grant execute on function private.confirm_order(uuid, jsonb) to authenticated;
grant execute on function private.complete_order(uuid) to authenticated;
grant execute on function private.void_order(uuid, text) to authenticated;
grant execute on function private.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text) to authenticated;
grant execute on function private.void_sale(uuid, text) to authenticated;
grant execute on function private.set_daily_inventory(uuid, date, integer, text) to authenticated;
grant execute on function private.adjust_inventory(uuid, date, integer, text) to authenticated;
grant execute on function private.get_kpis(date, date) to authenticated;

grant execute on function public.ensure_daily_inventory(date) to authenticated;
grant execute on function public.confirm_order(uuid, jsonb) to authenticated;
grant execute on function public.complete_order(uuid) to authenticated;
grant execute on function public.void_order(uuid, text) to authenticated;
grant execute on function public.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text) to authenticated;
grant execute on function public.void_sale(uuid, text) to authenticated;
grant execute on function public.set_daily_inventory(uuid, date, integer, text) to authenticated;
grant execute on function public.adjust_inventory(uuid, date, integer, text) to authenticated;
grant execute on function public.get_kpis(date, date) to authenticated;
grant execute on function public.list_daily_inventory(date) to authenticated;
