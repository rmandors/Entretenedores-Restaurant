insert into public.settings (id, takeaway_surcharge, kitchen_green_minutes, kitchen_yellow_minutes, low_stock_threshold)
values (1, 0.50, 10, 20, 5)
on conflict (id) do nothing;

insert into public.products (id, code, name, requires_protein, sort_order) values
  ('11111111-1111-1111-1111-111111111111', 'completo', 'Almuerzo completo', true, 1),
  ('22222222-2222-2222-2222-222222222222', 'fuerte', 'Fuerte', true, 2),
  ('33333333-3333-3333-3333-333333333333', 'sopa', 'Sopa', false, 3)
on conflict (code) do nothing;

insert into public.price_rules (product_id, tariff, unit_price) values
  ('11111111-1111-1111-1111-111111111111', 'semana', 3.75),
  ('11111111-1111-1111-1111-111111111111', 'fin_de_semana', 4.00),
  ('22222222-2222-2222-2222-222222222222', 'semana', 3.50),
  ('22222222-2222-2222-2222-222222222222', 'fin_de_semana', 3.75),
  ('33333333-3333-3333-3333-333333333333', 'semana', 3.00),
  ('33333333-3333-3333-3333-333333333333', 'fin_de_semana', 3.25)
on conflict (product_id, tariff) do nothing;

insert into public.dining_tables (number)
select g from generate_series(1, 20) as g
on conflict (number) do nothing;

insert into public.proteins (id, name, sort_order) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 'Pollo', 1),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'Lomo', 2),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'Cerdo', 3)
on conflict (id) do nothing;

-- Usuarios de ejemplo. Contraseña: entretenedores123
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
select
  '00000000-0000-0000-0000-000000000000',
  u.id, 'authenticated', 'authenticated', u.email,
  crypt('entretenedores123', gen_salt('bf')),
  now(),
  jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', u.role),
  jsonb_build_object('full_name', u.full_name),
  now(), now(), '', '', '', ''
from (
  values
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1'::uuid, 'raymond-admin@entretenedores.com', 'admin', 'Dueño'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2'::uuid, 'admin@entretenedores.local', 'admin', 'Administrador'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3'::uuid, 'cajero@entretenedores.local', 'cajero', 'Cajero de ejemplo'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4'::uuid, 'mesero@entretenedores.local', 'mesero', 'Mesero de ejemplo')
) as u(id, email, role, full_name)
where not exists (select 1 from auth.users existing where existing.email = u.email);

insert into auth.identities (
  id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
)
select
  gen_random_uuid(), u.id,
  jsonb_build_object('sub', u.id::text, 'email', u.email),
  'email', u.id::text, now(), now(), now()
from (
  values
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1'::uuid, 'raymond-admin@entretenedores.com'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2'::uuid, 'admin@entretenedores.local'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3'::uuid, 'cajero@entretenedores.local'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4'::uuid, 'mesero@entretenedores.local')
) as u(id, email)
where exists (select 1 from auth.users au where au.id = u.id)
  and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');
