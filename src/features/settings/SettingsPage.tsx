import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Package, Save, ShoppingBag, SlidersHorizontal, UtensilsCrossed } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { asNumber, errorMessage } from '@/lib/format.ts'
import { tariffLabels } from '@/lib/labels.ts'
import { fetchPriceRules, fetchProducts, fetchSettings } from '@/lib/queries.ts'
import { supabase } from '@/lib/supabase.ts'
import type { PriceTariff } from '@/lib/types.ts'

export function SettingsPage() {
  const queryClient = useQueryClient()
  const productsQuery = useQuery({ queryKey: ['products'], queryFn: fetchProducts })
  const pricesQuery = useQuery({ queryKey: ['price_rules'], queryFn: fetchPriceRules })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [surcharge, setSurcharge] = useState('')
  const [low, setLow] = useState('')

  useEffect(() => {
    if (!pricesQuery.data) return
    const next: Record<string, string> = {}
    for (const rule of pricesQuery.data) next[`${rule.product_id}:${rule.tariff}`] = String(rule.unit_price)
    setPrices(next)
  }, [pricesQuery.data])

  useEffect(() => {
    if (!settingsQuery.data) return
    setSurcharge(String(settingsQuery.data.takeaway_surcharge))
    setLow(String(settingsQuery.data.low_stock_threshold))
  }, [settingsQuery.data])

  const save = useMutation({
    mutationFn: async () => {
      const { error: settingsError } = await supabase.from('settings').update({
        takeaway_surcharge: asNumber(surcharge),
        low_stock_threshold: Number(low),
      }).eq('id', 1)
      if (settingsError) throw new Error(settingsError.message)
      for (const rule of pricesQuery.data ?? []) {
        const value = asNumber(prices[`${rule.product_id}:${rule.tariff}`])
        const { error } = await supabase.from('price_rules').update({ unit_price: value }).eq('id', rule.id)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success('Configuración guardada')
      void queryClient.invalidateQueries({ queryKey: ['settings'] })
      void queryClient.invalidateQueries({ queryKey: ['price_rules'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const tariffs: PriceTariff[] = ['semana', 'fin_de_semana']

  return (
    <div>
      <PageHeader title="Configuración" description="Precios y recargo para llevar. Los cambios no alteran ventas ya cobradas." />
      <div className="grid gap-4 md:grid-cols-2">
        {(productsQuery.data ?? []).map((product) => (
          <article key={product.id} className="rounded-2xl border border-border bg-card p-4">
            <p className="flex items-center gap-2 text-lg font-semibold">
              <UtensilsCrossed className="size-5" aria-hidden="true" />
              {product.name}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {tariffs.map((tariff) => (
                <div key={tariff} className="grid gap-1.5">
                  <Label className="flex items-center gap-1.5">
                    <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
                    {tariffLabels[tariff]}
                  </Label>
                  <Input
                    className="max-w-36"
                    inputMode="decimal"
                    value={prices[`${product.id}:${tariff}`] ?? ''}
                    onChange={(event) => setPrices((current) => ({ ...current, [`${product.id}:${tariff}`]: event.target.value }))}
                  />
                </div>
              ))}
            </div>
          </article>
        ))}
        <article className="rounded-2xl border border-border bg-card p-4">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <SlidersHorizontal className="size-5" aria-hidden="true" />
            General
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5">
                <ShoppingBag className="size-4 text-muted-foreground" aria-hidden="true" />
                Recargo para llevar
              </Label>
              <Input className="max-w-36" inputMode="decimal" value={surcharge} onChange={(event) => setSurcharge(event.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5">
                <Package className="size-4 text-muted-foreground" aria-hidden="true" />
                Stock bajo (unidades)
              </Label>
              <Input className="max-w-36" inputMode="numeric" value={low} onChange={(event) => setLow(event.target.value)} />
            </div>
          </div>
        </article>
      </div>
      <Button className="mt-4 h-12 w-fit text-base" disabled={save.isPending} onClick={() => save.mutate()}>
        <Save /> {save.isPending ? 'Guardando…' : 'Guardar'}
      </Button>
    </div>
  )
}
