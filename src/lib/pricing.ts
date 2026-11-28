import { roundMoney } from '@/lib/format.ts'
import type { DiscountKind, PriceTariff } from '@/lib/types.ts'

export function tariffForDate(isoDate: string): PriceTariff {
  const day = new Date(`${isoDate}T12:00:00.000-05:00`).getUTCDay()
  return day === 0 || day === 6 ? 'fin_de_semana' : 'semana'
}

export function lineTotal(unitPrice: number, quantity: number, takeawaySurcharge: number, isTakeaway: boolean) {
  const surcharge = isTakeaway ? takeawaySurcharge : 0
  return roundMoney((unitPrice + surcharge) * quantity)
}

export function applyDiscount(subtotal: number, kind: DiscountKind | null, value: number) {
  const safeSubtotal = roundMoney(Math.max(0, subtotal))
  let discount = 0
  if (kind === 'porcentaje') {
    discount = roundMoney(safeSubtotal * Math.min(100, Math.max(0, value)) / 100)
  } else if (kind === 'monto') {
    discount = roundMoney(Math.max(0, value))
  }
  if (discount > safeSubtotal) discount = safeSubtotal
  return { discount, total: roundMoney(safeSubtotal - discount) }
}

export function cashChange(total: number, received: number) {
  return roundMoney(Math.max(0, received - total))
}
