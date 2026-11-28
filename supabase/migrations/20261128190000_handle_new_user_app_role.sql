create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := 'cajero';
  v_meta_role text := coalesce(
    new.raw_user_meta_data ->> 'app_role',
    new.raw_app_meta_data ->> 'app_role',
    new.raw_user_meta_data ->> 'role',
    new.raw_app_meta_data ->> 'role'
  );
begin
  if v_meta_role in ('admin', 'cajero', 'mesero') then
    v_role := v_meta_role::public.app_role;
  end if;

  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, 'usuario'), '@', 1)),
    coalesce(new.email, ''),
    v_role
  );
  return new;
end;
$$;
