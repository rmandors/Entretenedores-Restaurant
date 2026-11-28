-- safeupdate exige WHERE en DELETE.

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
