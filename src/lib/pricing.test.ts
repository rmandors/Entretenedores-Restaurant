import { describe, expect, it } from 'vitest'
import { applyDiscount, cashChange, lineTotal, tariffForDate } from '@/lib/pricing.ts'

describe('tariffForDate', () => {
  it('lunes a viernes usa semana', () => {
    expect(tariffForDate('2026-11-27')).toBe('semana')
    expect(tariffForDate('2026-11-23')).toBe('semana')
  })

  it('sábado y domingo usa fin de semana', () => {
    expect(tariffForDate('2026-11-28')).toBe('fin_de_semana')
    expect(tariffForDate('2026-11-29')).toBe('fin_de_semana')
  })
})

describe('lineTotal', () => {
  it('aplica recargo para llevar por unidad', () => {
    expect(lineTotal(3.75, 2, 0.5, true)).toBe(8.5)
    expect(lineTotal(3.75, 2, 0.5, false)).toBe(7.5)
  })
})

describe('applyDiscount', () => {
  it('descuento por monto sobre subtotal con recargo', () => {
    expect(applyDiscount(8.5, 'monto', 1)).toEqual({ discount: 1, total: 7.5 })
  })

  it('descuento por porcentaje', () => {
    expect(applyDiscount(10, 'porcentaje', 10)).toEqual({ discount: 1, total: 9 })
  })

  it('no deja el descuento mayor al subtotal', () => {
    expect(applyDiscount(4, 'monto', 10)).toEqual({ discount: 4, total: 0 })
  })
})

describe('cashChange', () => {
  it('calcula el vuelto', () => {
    expect(cashChange(7.5, 10)).toBe(2.5)
  })
})
