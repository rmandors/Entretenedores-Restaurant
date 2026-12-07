# Entretenedores

App web de gestión para un restaurante de almuerzos (un solo local). Registro interno: no emite facturas electrónicas del SRI.

Idioma: español. Moneda: USD. Zona horaria de negocio: `America/Guayaquil`. Solo en línea: si se pierde la conexión, avisar y bloquear acciones.

## Stack

- Frontend: React + TypeScript estricto (Vite), React Router, TanStack Query, Tailwind CSS, shadcn/ui, Recharts, Zod.
- Backend: Supabase (PostgreSQL, Auth, RLS, Realtime, RPC).
- Despliegue: Vercel + proyecto Supabase propio.

## Comandos

```bash
npm install
npm run dev
npm run build
npm run lint
npm run test
```

Variables: copiar `.env.example` a `.env`. Producto y decisiones: `README.md`. Esquema: `docs/esquema.md`.

## Carpetas

```
src/auth            AuthProvider y guards
src/components      layout, feedback, ui
src/features        un módulo por pantalla
src/lib             supabase, tipos, precios, formato
supabase/migrations SQL versionado
supabase/functions  Edge Functions (alta de usuarios)
supabase/tests      pruebas SQL de stock
```

## Reglas no negociables

- Precios y recargo para llevar viven en `price_rules` y `settings`. Nunca hardcodear tarifas.
- Cada venta y cada pedido guarda snapshot de precio/nombre y `created_by`.
- Nunca borrar ventas ni pedidos: anular con motivo, usuario y fecha.
- El descuento de proteínas ocurre en `confirm_order` (transacción atómica) y al crear una reserva. Enviar la reserva a cocina no vuelve a descontar. `update_order` ajusta solo la diferencia de un pedido pendiente. Anular un pedido o cancelar una reserva pendiente devuelve stock.
- Ventas y pedidos son independientes: no se vinculan.
- "Para llevar" es por ítem. Mesa obligatoria salvo que todos los ítems sean para llevar.
- El "día" de negocio y las tarifas (L–V vs S–D) se calculan en `America/Guayaquil`.
- Al cerrar cada fase: `npm run build`, `npm run lint`, `npm run test`, y dejar pasos de prueba por rol (skill `phase-checklist`).

## Roles

| Rol | Acceso |
|---|---|
| Cajero | Solo Facturación |
| Mesero | Reservas, Pedidos y Cocina |
| Administrador | Todo |

RBAC en rutas/menú y en RLS. El dueño protegido (`VITE_OWNER_EMAIL`) no se borra y puede cambiar de vista.

## Fases de implementación

(a) auth + layout  (b) precios + inventario  (c) pedidos + cocina  (d) facturación + ventas  (e) indicadores + usuarios
