insert into public.products (id, code, name, requires_protein, sort_order) values
  ('44444444-4444-4444-4444-444444444444', 'porcion', 'Porción', true, 4)
on conflict (code) do nothing;

insert into public.price_rules (product_id, tariff, unit_price) values
  ('44444444-4444-4444-4444-444444444444', 'semana', 1.75),
  ('44444444-4444-4444-4444-444444444444', 'fin_de_semana', 1.75)
on conflict (product_id, tariff) do nothing;

alter table public.sale_items
  add column if not exists protein_id uuid references public.proteins (id) on delete set null;

alter table public.sale_items
  add column if not exists protein_name text;

alter table public.inventory_movements
  add column if not exists sale_id uuid references public.sales (id) on delete set null;

create index if not exists inventory_movements_sale_id_idx on public.inventory_movements (sale_id);

drop function if exists public.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text);
drop function if exists private.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text);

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
  v_date date := public.business_date();
  v_surcharge numeric(10, 2);
  v_item jsonb;
  v_product public.products;
  v_protein public.proteins;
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
  v_protein_id uuid;
  v_need integer;
  v_inv public.daily_inventory;
  v_name text;
begin
  perform private.ensure_daily_inventory(v_date);
  select takeaway_surcharge into v_surcharge from public.settings where id = 1;
  v_surcharge := coalesce(v_surcharge, 0);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;

  create temporary table if not exists tmp_sale_lines (
    product_id uuid,
    product_name text,
    protein_id uuid,
    protein_name text,
    quantity integer,
    unit_price numeric(10, 2),
    takeaway_surcharge numeric(10, 2),
    is_takeaway boolean,
    line_total numeric(10, 2)
  ) on commit drop;
  delete from tmp_sale_lines where true;

  create temporary table if not exists tmp_sale_protein_need (
    protein_id uuid primary key,
    need integer not null
  ) on commit drop;
  delete from tmp_sale_protein_need where true;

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
    v_protein_id := nullif(v_item ->> 'protein_id', '')::uuid;
    v_name := null;
    if v_product.code = 'porcion' then
      if v_protein_id is null then
        raise exception 'Elige la proteína de la porción';
      end if;
      select * into v_protein from public.proteins where id = v_protein_id and active = true;
      if not found then
        raise exception 'Esa proteína no está disponible';
      end if;
      v_name := v_protein.name;
      insert into tmp_sale_protein_need (protein_id, need)
      values (v_protein_id, v_qty)
      on conflict (protein_id) do update set need = tmp_sale_protein_need.need + excluded.need;
    else
      v_protein_id := null;
    end if;
    insert into tmp_sale_lines values (
      v_product.id, v_product.name, v_protein_id, v_name, v_qty, v_price, v_applied_surcharge, v_takeaway, v_line
    );
  end loop;

  for v_need, v_protein_id in select need, protein_id from tmp_sale_protein_need
  loop
    select * into v_inv
    from public.daily_inventory
    where business_date = v_date and protein_id = v_protein_id
    for update;
    select name into v_name from public.proteins where id = v_protein_id;
    if v_inv.remaining_qty <= 0 then
      raise exception 'Agotado: %', v_name;
    end if;
    if v_inv.remaining_qty < v_need then
      raise exception 'Solo quedan % unidades de %', v_inv.remaining_qty, v_name;
    end if;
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
    sale_id, product_id, product_name, protein_id, protein_name, quantity, unit_price, takeaway_surcharge, is_takeaway, line_total
  )
  select v_sale_id, product_id, product_name, protein_id, protein_name, quantity, unit_price, takeaway_surcharge, is_takeaway, line_total
  from tmp_sale_lines;

  for v_need, v_protein_id in select need, protein_id from tmp_sale_protein_need
  loop
    update public.daily_inventory
    set remaining_qty = remaining_qty - v_need
    where business_date = v_date and protein_id = v_protein_id;

    insert into public.inventory_movements (
      protein_id, business_date, change, reason, sale_id, created_by, note
    ) values (
      v_protein_id, v_date, -v_need, 'pedido', v_sale_id, v_uid, 'Porción en caja'
    );
  end loop;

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
  v_date date;
  v_item record;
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

  select public.business_date(created_at) into v_date from public.sales where id = p_sale_id;
  perform private.ensure_daily_inventory(v_date);

  for v_item in
    select protein_id, sum(quantity) as qty
    from public.sale_items
    where sale_id = p_sale_id and protein_id is not null
    group by protein_id
  loop
    update public.daily_inventory
    set remaining_qty = remaining_qty + v_item.qty
    where business_date = v_date and protein_id = v_item.protein_id;

    insert into public.inventory_movements (
      protein_id, business_date, change, reason, sale_id, created_by, note
    ) values (
      v_item.protein_id, v_date, v_item.qty, 'devolucion', p_sale_id, v_uid, btrim(p_reason)
    );
  end loop;
end;
$$;

grant execute on function private.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text) to authenticated;
grant execute on function public.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text) to authenticated;
grant execute on function private.void_sale(uuid, text) to authenticated;
grant execute on function public.void_sale(uuid, text) to authenticated;

notify pgrst, 'reload schema';
