# Esquema de base de datos (Entretenedores)

Zona horaria de negocio: `America/Guayaquil`. Dinero: `numeric(10,2)`.

## Enums

- `app_role`: `cajero`, `mesero`, `admin`
- `payment_method`: `efectivo`, `transferencia`, `tarjeta`
- `sale_status`: `completada`, `anulada`
- `order_status`: `pendiente`, `completado`, `anulado`
- `price_tariff`: `semana`, `fin_de_semana`
- `movement_reason`: `inicial`, `pedido`, `ajuste`, `devolucion`
- `discount_kind`: `monto`, `porcentaje`
- `product_code`: `completo`, `fuerte`, `sopa`, `porcion`, `medio`

## Tablas

| Tabla | Notas |
|---|---|
| `profiles` | `id` = `auth.users`. Rol y `active`. |
| `products` | Completo, medio, fuerte, sopa y porción. `requires_protein` en completo, medio, fuerte y porción. Medio: semana 2.50, fin de semana 2.75. |
| `price_rules` | Único `(product_id, tariff)`. |
| `settings` | Una fila (`id = 1`): recargo para llevar, umbrales cocina, stock bajo. |
| `dining_tables` | Números 1–20. |
| `proteins` | Catálogo. Desactivar, no borrar. |
| `daily_inventory` | Único `(business_date, protein_id)`. `initial_qty`, `remaining_qty`. |
| `inventory_movements` | Quién, cuándo, `change` entero, `order_id` opcional. |
| `reservations` | Pedido anticipado a nombre de alguien. `pendiente` / `enviada` / `cancelada`. |
| `reservation_items` | Snapshot de producto/proteína. Stock se descuenta al crear la reserva. |
| `orders` | `table_id` nullable. `created_by`. Anulación lógica. |
| `order_items` | `is_takeaway`, `protein_id` (null en sopa), snapshots de nombre. |
| `sales` | Descuento, método, `cash_received` si efectivo. Anulación lógica. |
| `sale_items` | `unit_price`, `takeaway_surcharge`, `is_takeaway`, snapshot. |

## RLS (resumen)

| Tabla | Cajero | Mesero | Admin |
|---|---|---|---|
| profiles | propio | propio | todos |
| products, price_rules, settings, tables, proteins | leer | leer | leer/escribir |
| daily_inventory | — | leer | leer + RPC |
| inventory_movements | — | — | leer |
| reservations / reservation_items | — | leer | leer + RPC |
| orders / order_items | — | leer | leer + anular vía RPC |
| sales / sale_items | propias | — | todas |

Inserts/updates de ventas, pedidos e inventario solo por RPC.

## RPC

- `business_date()` → fecha en Guayaquil.
- `current_tariff()` → `semana` o `fin_de_semana`.
- `ensure_daily_inventory(date)` → crea filas del día copiando `remaining_qty` del último día con datos.
- `create_reservation(guest_name, items jsonb)` → guarda el pedido y descuenta stock (`FOR UPDATE`).
- `send_reservation(id, table_id)` → crea el pedido de cocina **sin** volver a descontar stock; la comanda lleva el nombre de la reserva.
- `cancel_reservation(id)` → solo si sigue pendiente; devuelve el stock.
- `confirm_order(table_id, items jsonb)` → `FOR UPDATE` del stock; rechaza si no alcanza. Las reservas lo invocan con consumo desactivado.
- `update_order(id, items jsonb)` → mesero/admin; solo si el pedido sigue pendiente. Reemplaza las líneas y ajusta el stock por la diferencia. Si no alcanza, no cambia nada. Para quitar el pedido entero, `void_order`.
- `void_order(id, reason)` → admin; devuelve stock.
- `complete_order(id)` → mesero/admin; pendiente → completado.
- `register_sale(items, payment, discount_*)` → recalcula precios en servidor. Solo la porción exige proteína y descuenta stock; anular esa venta lo devuelve. Medio se cobra sin proteína.
- `void_sale(id, reason)` → admin.
- `set_daily_inventory(protein_id, date, initial_qty)` / `adjust_inventory(...)`.
- `get_kpis(from, to)` → métricas del módulo Indicadores.

## Arrastre de inventario

La primera lectura o escritura del día llama `ensure_daily_inventory`. Si no hay fila, copia el `remaining_qty` más reciente de esa proteína. Si nunca hubo, empieza en 0 (Agotado hasta que el admin cargue).
