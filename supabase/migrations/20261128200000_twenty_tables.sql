update public.dining_tables
set active = false
where number > 20;

delete from public.dining_tables t
where t.number > 20
  and not exists (select 1 from public.orders o where o.table_id = t.id);

do $$
begin
  if not exists (select 1 from public.dining_tables where number > 20) then
    alter table public.dining_tables drop constraint if exists dining_tables_number_range;
    alter table public.dining_tables
      add constraint dining_tables_number_range check (number between 1 and 20);
  end if;
end
$$;
