import type { AppRole, DiscountKind, MovementReason, OrderStatus, PaymentMethod, PriceTariff, ReservationStatus, SaleStatus } from '@/lib/types.ts'

export const paymentLabels: Record<PaymentMethod, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
}

export const roleLabels: Record<AppRole, string> = {
  cajero: 'Cajero',
  mesero: 'Mesero',
  admin: 'Administrador',
}

export const saleStatusLabels: Record<SaleStatus, string> = {
  completada: 'Completada',
  anulada: 'Anulada',
}

export const reservationStatusLabels: Record<ReservationStatus, string> = {
  pendiente: 'Pendiente',
  enviada: 'Enviada',
  cancelada: 'Cancelada',
}

export const orderStatusLabels: Record<OrderStatus, string> = {
  pendiente: 'Pendiente',
  completado: 'Completado',
  anulado: 'Anulado',
}

export const movementLabels: Record<MovementReason, string> = {
  inicial: 'Inicial',
  pedido: 'Pedido',
  ajuste: 'Ajuste',
  devolucion: 'Devolución',
}

export const tariffLabels: Record<PriceTariff, string> = {
  semana: 'Lunes a viernes',
  fin_de_semana: 'Fin de semana',
}

export const discountLabels: Record<DiscountKind, string> = {
  monto: 'Monto',
  porcentaje: 'Porcentaje',
}
