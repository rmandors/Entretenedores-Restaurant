-- Lectura de inventario vía RPC (bypasa RLS de SELECT).
-- El arrastre sigue en remaining_qty, pero ya no genera movimiento "inicial".
-- El conteo se registra como ajuste (agregación).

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

drop function if exists public.set_daily_inventory(uuid, date, integer);
drop function if exists private.set_daily_inventory(uuid, date, integer);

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

revoke all on function private.list_daily_inventory(date) from public, anon;
revoke all on function private.set_daily_inventory(uuid, date, integer, text) from public, anon;

grant execute on function private.list_daily_inventory(date) to authenticated;
grant execute on function public.list_daily_inventory(date) to authenticated;
grant execute on function private.set_daily_inventory(uuid, date, integer, text) to authenticated;
grant execute on function public.set_daily_inventory(uuid, date, integer, text) to authenticated;

delete from public.inventory_movements where reason = 'inicial';

notify pgrst, 'reload schema';
