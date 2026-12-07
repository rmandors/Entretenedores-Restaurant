import { describe, expect, it } from 'vitest'
import { compareProteins } from '@/lib/proteins.ts'

describe('compareProteins', () => {
  it('deja Otros al final aunque tenga un orden menor', () => {
    const rows = [
      { name: 'Otros', sort_order: 1 },
      { name: 'Pollo', sort_order: 3 },
      { name: ' otros ', sort_order: 0 },
      { name: 'Lomo', sort_order: 2 },
    ]
    expect([...rows].sort(compareProteins).map((row) => row.name.trim())).toEqual(['Lomo', 'Pollo', 'otros', 'Otros'])
  })
})
