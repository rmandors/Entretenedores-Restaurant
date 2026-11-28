update public.profiles
set full_name = 'Desarrollador'
where full_name = 'Dueño';

update auth.users
set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('full_name', 'Desarrollador')
where id in (
  select id from public.profiles where full_name = 'Desarrollador'
);
