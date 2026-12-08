# Entretenedores

Sistema interno para un restaurante de almuerzos de un solo local. Cubre caja, pedidos a cocina, inventario de proteínas e indicadores del servicio. No emite facturas electrónicas del SRI: cada cobro es un comprobante interno.

El día de negocio y las tarifas se calculan en `America/Guayaquil`. Los montos van en USD.

## Idea

El flujo diario es corto y repetible: se cargan proteínas, se toman pedidos (mesa o para llevar), cocina los ve en tiempo real, y caja cobra por separado. Pedidos y ventas no se vinculan: un almuerzo puede pedirse sin cobrarse, o cobrarse sin pasar por cocina.

Cinco productos (`completo`, `medio`, `fuerte`, `sopa`, `porcion`). Completo, medio, fuerte y porción llevan proteína en pedidos y reservas; la sopa no. En facturación ningún producto pide proteína. El recargo para llevar es por ítem, no por ticket. Hay tarifa de semana (lun–vie) y de fin de semana (sáb–dom). Medio empieza en $2.50 entre semana y $2.75 el fin de semana; la porción en $1.75. Esos precios se cambian en Configuración.

## Lógica de negocio

- **Roles.** Cajero: solo facturación. Mesero: reservas, pedidos y cocina. Admin: todo. Solo la cuenta de dueño (`VITE_OWNER_EMAIL`) puede cambiar de vista sin cambiar de usuario.
- **Inventario.** Stock diario por proteína. Si el admin no carga el día, arrastra el saldo del último día con datos. Sin saldo, el mesero no confirma el pedido.
- **Reservas.** Pedido a nombre de alguien, sin mesa. El stock se descuenta al guardar la reserva. Al llegar, el mesero asigna mesa y lo manda a cocina (sin descontar de nuevo); la comanda indica a nombre de quién es.
- **Pedidos.** Mesa obligatoria salvo que todas las líneas sean para llevar. Confirmar descuenta stock en una transacción. Anular (admin) lo devuelve, aunque cocina ya lo haya marcado completado.
- **Caja.** Precio y recargo se recalculan en el servidor. Descuento en monto o porcentaje. Efectivo o transferencia; en efectivo se registra lo recibido para el vuelto.
- **Anulaciones.** Ventas y pedidos no se borran: quedan anulados con motivo, usuario y fecha.
- **Indicadores.** Sobre ventas completadas del rango. Hora pico es el almuerzo (11:30–15:30) en intervalos de 5 minutos.

## Estructura

```
src/auth            sesión y guards por rol
src/components      shell, feedback y primitives
src/features        una carpeta por pantalla
src/lib             cliente, RPC, tipos, precios, fechas
supabase/migrations esquema, funciones y semilla
supabase/functions  alta de usuarios (admin)
supabase/tests      pruebas SQL de stock
docs/esquema.md     tablas, RLS y RPC
```

Pantallas: Facturación, Reservas, Pedidos, Cocina, Ventas, Indicadores, Inventario, Configuración, Usuarios.

## Stack

- Frontend: React 19, TypeScript, Vite, React Router, TanStack Query, Tailwind CSS 4, shadcn/ui, Recharts, Zod.
- Backend: Supabase (PostgreSQL, Auth, RLS, Realtime, RPC, una Edge Function).
- Despliegue pensado para Vercel + un proyecto de Supabase propio.

## Decisiones técnicas

- El rol vive en `profiles`, no en `user_metadata`. RLS y el menú leen la misma fuente.
- Mutaciones de negocio solo por RPC (`SECURITY DEFINER` en esquema `private`, wrappers `invoker` en `public`). El cliente no inserta ventas ni pedidos a mano.
- Precios, recargo y umbrales salen de `price_rules` y `settings`. Cada línea guarda snapshot de nombre y precio.
- `confirm_order` bloquea filas de inventario (`FOR UPDATE`) y falla si no alcanza.
- Zona horaria fija en SQL y en la UI (`business_date`, tarifas, gráficos).
- Auth por correo y contraseña. El registro público no forma parte del producto: las cuentas las crea un admin.
- Offline: si se pierde la red, se avisa y se bloquean acciones; no hay modo local.
