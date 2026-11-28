-- Pico de ventas en intervalos de 5 minutos (hora local).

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
