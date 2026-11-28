-- El SQL se pegó en el dashboard pero authenticated no recibió GRANT.
-- PostgREST responde permission_denied si no hay privilegio de tabla/función.

grant usage on schema public to authenticated;
grant usage on schema private to authenticated;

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

grant execute on function private.current_app_role() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.business_date(timestamptz) to authenticated;
grant execute on function public.current_tariff(date) to authenticated;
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

-- Los envoltorios public son security invoker: hay que poder ejecutar también private.*
grant execute on function private.ensure_daily_inventory(date) to authenticated;
grant execute on function private.confirm_order(uuid, jsonb) to authenticated;
grant execute on function private.complete_order(uuid) to authenticated;
grant execute on function private.void_order(uuid, text) to authenticated;
grant execute on function private.register_sale(jsonb, public.payment_method, public.discount_kind, numeric, text, numeric, text) to authenticated;
grant execute on function private.void_sale(uuid, text) to authenticated;
grant execute on function private.set_daily_inventory(uuid, date, integer, text) to authenticated;
grant execute on function private.adjust_inventory(uuid, date, integer, text) to authenticated;
grant execute on function private.get_kpis(date, date) to authenticated;
grant execute on function private.list_daily_inventory(date) to authenticated;
