-- Pruebas documentales. Ejecutar dentro de begin ... rollback con un usuario mesero/admin.
-- 1. confirm_order descuenta 1 por fuerte/completo/medio/porción.
-- 2. Si remaining = 0, el RPC responde Agotado.
-- 3. Si remaining < cantidad, rechaza el pedido entero.
-- 4. void_order devuelve el stock aunque el pedido esté completado.
-- 4b. update_order en un pendiente suma o devuelve solo la diferencia; si no alcanza, no cambia nada.
-- 5. create_reservation descuenta stock; send_reservation no vuelve a descontar.
-- 6. cancel_reservation (pendiente) devuelve el stock.

select 'ver docs/esquema.md y src/lib/pricing.test.ts'::text;
