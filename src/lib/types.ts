export type AppRole = 'cajero' | 'mesero' | 'admin'
export type PaymentMethod = 'efectivo' | 'transferencia' | 'tarjeta'
export type SaleStatus = 'completada' | 'anulada'
export type OrderStatus = 'pendiente' | 'completado' | 'anulado'
export type ReservationStatus = 'pendiente' | 'enviada' | 'cancelada'
export type PriceTariff = 'semana' | 'fin_de_semana'
export type MovementReason = 'inicial' | 'pedido' | 'ajuste' | 'devolucion'
export type DiscountKind = 'monto' | 'porcentaje'
export type ProductCode = 'completo' | 'fuerte' | 'sopa' | 'porcion' | 'medio'

export type Profile = {
  id: string
  full_name: string
  email: string
  role: AppRole
  active: boolean
  created_at: string
}

export type Product = {
  id: string
  code: ProductCode
  name: string
  requires_protein: boolean
  active: boolean
  sort_order: number
}

export type PriceRule = {
  id: string
  product_id: string
  tariff: PriceTariff
  unit_price: number
}

export type Settings = {
  id: number
  takeaway_surcharge: number
  kitchen_green_minutes: number
  kitchen_yellow_minutes: number
  low_stock_threshold: number
}

export type DiningTable = {
  id: string
  number: number
  active: boolean
}

export type Protein = {
  id: string
  name: string
  active: boolean
  sort_order: number
}

export type DailyInventory = {
  id: string
  business_date: string
  protein_id: string
  initial_qty: number
  remaining_qty: number
}

export type InventoryMovement = {
  id: string
  protein_id: string
  business_date: string
  change: number
  reason: MovementReason
  order_id: string | null
  reservation_id?: string | null
  created_by: string | null
  note: string | null
  created_at: string
  proteins?: { name: string } | { name: string }[] | null
  profiles?: { full_name: string } | { full_name: string }[] | null
}

export type OrderItem = {
  id: string
  order_id: string
  product_id: string | null
  protein_id: string | null
  product_name: string
  protein_name: string | null
  quantity: number
  is_takeaway: boolean
  notes: string | null
}

export type Order = {
  id: string
  order_number: number
  table_id: string | null
  created_by: string
  created_at: string
  updated_at?: string
  status: OrderStatus
  notes: string | null
  completed_at: string | null
  void_reason: string | null
  voided_at: string | null
  voided_by: string | null
  dining_tables?: { number: number } | { number: number }[] | null
  profiles?: { full_name: string } | { full_name: string }[] | null
  reservations?: { guest_name: string } | { guest_name: string }[] | null
  order_items?: OrderItem[]
}

export type ReservationItem = {
  id: string
  reservation_id: string
  product_id: string | null
  protein_id: string | null
  product_name: string
  protein_name: string | null
  quantity: number
  is_takeaway: boolean
  notes: string | null
}

export type Reservation = {
  id: string
  guest_name: string
  status: ReservationStatus
  table_id: string | null
  order_id: string | null
  created_by: string
  created_at: string
  sent_at: string | null
  cancelled_at: string | null
  dining_tables?: { number: number } | { number: number }[] | null
  reservation_items?: ReservationItem[]
}

export type SaleItem = {
  id: string
  sale_id: string
  product_id: string | null
  product_name: string
  quantity: number
  unit_price: number
  takeaway_surcharge: number
  is_takeaway: boolean
  protein_id?: string | null
  protein_name?: string | null
  line_total: number
}

export type Sale = {
  id: string
  sale_number: number
  created_by: string
  created_at: string
  payment_method: PaymentMethod
  subtotal: number
  discount_kind: DiscountKind | null
  discount_value: number
  discount: number
  discount_reason: string | null
  notes: string | null
  total: number
  cash_received: number | null
  status: SaleStatus
  void_reason: string | null
  voided_at: string | null
  voided_by: string | null
  profiles?: { full_name: string } | { full_name: string }[] | null
  sale_items?: SaleItem[]
}

export type Kpis = {
  sales_count: number
  revenue: number
  discounts: number
  avg_ticket: number
  by_product: { name: string; quantity: number; revenue: number }[]
  by_day: { day: string; revenue: number; sales_count: number }[]
  by_hour: { hour: number; minute?: number; label?: string; sales_count: number; revenue: number }[]
  by_payment: { method: PaymentMethod; revenue: number; sales_count: number }[]
  takeaway_share: { takeaway_qty: number; dine_in_qty: number }
  protein_usage: { name: string; quantity: number }[]
  avg_prep_minutes: number
  by_user: { name: string; revenue: number; sales_count: number }[]
  compare: { sold_qty: number; ordered_qty: number }
}

export type CartLine = {
  key: string
  productId: string
  productName: string
  proteinId: string | null
  proteinName: string | null
  quantity: number
  isTakeaway: boolean
  notes: string
  requiresProtein: boolean
}
