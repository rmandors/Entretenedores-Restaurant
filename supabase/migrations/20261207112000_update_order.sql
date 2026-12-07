-- Otros queda al final del catálogo. Las proteínas nuevas usan sort_order 99.
update public.proteins
set sort_order = 10000
where lower(btrim(name)) = 'otros'
  and sort_order <> 10000;

create or replace function private.update_order(p_order_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_role('mesero', 'admin');
  v_order public.orders;
  v_date date;
  v_item jsonb;
  v_product public.products;
  v_protein public.proteins;
  v_qty integer;
  v_protein_id uuid;
  v_notes text;
  v_takeaway boolean;
  v_all_takeaway boolean := true;
  v_delta integer;
  v_name text;
  v_inv public.daily_inventory;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no tiene productos. Para quitarlo, anúlalo';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'El pedido tiene demasiados productos';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Pedido no encontrado';
  end if;
  if v_order.status <> 'pendiente' then
    raise exception 'Ese pedido ya no se puede editar';
  end if;

  v_date := public.business_date(v_order.created_at);
  perform private.ensure_daily_inventory(v_date);

  create temporary table if not exists tmp_order_edit_lines (
    product_id uuid,
    product_name text,
    protein_id uuid,
    protein_name text,
    quantity integer,
    is_takeaway boolean,
    notes text
  ) on commit drop;
  delete from tmp_order_edit_lines where true;

  create temporary table if not exists tmp_order_edit_delta (
    protein_id uuid primary key,
    delta integer not null
  ) on commit drop;
  delete from tmp_order_edit_delta where true;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::uuid
      and (
        active
        or exists (
          select 1 from public.order_items
          where order_id = p_order_id and product_id = (v_item ->> 'product_id')::uuid
        )
      );
    if not found then
      raise exception 'Hay un producto que ya no está disponible';
    end if;

    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty is null or v_qty <= 0 or v_qty > 99 then
      raise exception 'Cantidad inválida';
    end if;

    v_notes := nullif(btrim(v_item ->> 'notes'), '');
    if v_notes is not null and char_length(v_notes) > 300 then
      raise exception 'La nota es demasiado larga';
    end if;

    v_takeaway := coalesce((v_item ->> 'is_takeaway')::boolean, false);
    if not v_takeaway then
      v_all_takeaway := false;
    end if;

    v_protein_id := null;
    v_name := null;
    if v_product.requires_protein then
      v_protein_id := nullif(v_item ->> 'protein_id', '')::uuid;
      if v_protein_id is null then
        raise exception 'Elige la proteína de %', v_product.name;
      end if;
      select * into v_protein
      from public.proteins
      where id = v_protein_id
        and (
          active
          or exists (
            select 1 from public.order_items
            where order_id = p_order_id and protein_id = v_protein_id
          )
        );
      if not found then
        raise exception 'Esa proteína no está disponible';
      end if;
      v_name := v_protein.name;
    end if;

    insert into tmp_order_edit_lines (
      product_id, product_name, protein_id, protein_name, quantity, is_takeaway, notes
    ) values (
      v_product.id, v_product.name, v_protein_id, v_name, v_qty, v_takeaway, v_notes
    );
  end loop;

  if not v_all_takeaway and v_order.table_id is null then
    raise exception 'Elige una mesa';
  end if;

  insert into tmp_order_edit_delta (protein_id, delta)
  select protein_id, -sum(quantity)::integer
  from public.order_items
  where order_id = p_order_id and protein_id is not null
  group by protein_id;

  insert into tmp_order_edit_delta (protein_id, delta)
  select protein_id, sum(quantity)::integer
  from tmp_order_edit_lines
  where protein_id is not null
  group by protein_id
  on conflict (protein_id) do update
  set delta = tmp_order_edit_delta.delta + excluded.delta;

  for v_delta, v_protein_id in
    select delta, protein_id
    from tmp_order_edit_delta
    where delta <> 0
    order by protein_id
  loop
    select name into v_name from public.proteins where id = v_protein_id;

    select * into v_inv
    from public.daily_inventory
    where business_date = v_date and protein_id = v_protein_id
    for update;

    if not found then
      if v_delta > 0 then
        raise exception 'Agotado: %', v_name;
      end if;
      insert into public.daily_inventory (business_date, protein_id, initial_qty, remaining_qty)
      values (v_date, v_protein_id, 0, -v_delta);
    else
      if v_delta > 0 and v_inv.remaining_qty <= 0 then
        raise exception 'Agotado: %', v_name;
      end if;
      if v_delta > 0 and v_inv.remaining_qty < v_delta then
        raise exception 'Solo quedan % unidades de %', v_inv.remaining_qty, v_name;
      end if;
      update public.daily_inventory
      set remaining_qty = remaining_qty - v_delta
      where business_date = v_date and protein_id = v_protein_id;
    end if;

    insert into public.inventory_movements (
      protein_id, business_date, change, reason, order_id, created_by, note
    ) values (
      v_protein_id,
      v_date,
      -v_delta,
      case when v_delta > 0 then 'pedido'::public.movement_reason else 'devolucion'::public.movement_reason end,
      p_order_id,
      v_uid,
      'Edición de pedido'
    );
  end loop;

  delete from public.order_items where order_id = p_order_id;

  insert into public.order_items (
    order_id, product_id, protein_id, product_name, protein_name, quantity, is_takeaway, notes
  )
  select
    p_order_id, product_id, protein_id, product_name, protein_name, quantity, is_takeaway, notes
  from tmp_order_edit_lines;

  update public.orders
  set notes = notes
  where id = p_order_id;
end;
$$;

create or replace function public.update_order(p_order_id uuid, p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.update_order(p_order_id, p_items);
end;
$$;

revoke all on function private.update_order(uuid, jsonb) from public, anon;
grant execute on function private.update_order(uuid, jsonb) to authenticated;
grant execute on function public.update_order(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
