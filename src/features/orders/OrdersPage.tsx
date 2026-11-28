import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
import { EmptyState, PageHeader } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { dayBounds, errorMessage, todayISO } from '@/lib/format.ts'
import { fetchDailyInventory, fetchProducts, fetchProteins, fetchSettings, fetchTables } from '@/lib/queries.ts'
import { rpc } from '@/lib/rpc.ts'
import { supabase } from '@/lib/supabase.ts'
import type { CartLine, Order } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const orderSchema = z.object({
  table_id: z.string().uuid().nullable(),
  items: z.array(z.object({
    product_id: z.string().uuid(),
    quantity: z.number().int().min(1),
    protein_id: z.string().uuid().nullable(),
    is_takeaway: z.boolean(),
    notes: z.string().optional(),
  })).min(1),
})

export function OrdersPage() {
  const queryClient = useQueryClient()
  const [tableId, setTableId] = useState<string | null>(null)
  const [lines, setLines] = useState<CartLine[]>([])
  const [draftProduct, setDraftProduct] = useState<string | null>(null)
  const [draftProtein, setDraftProtein] = useState<string | null>(null)
  const [draftTakeaway, setDraftTakeaway] = useState(false)
  const [draftNotes, setDraftNotes] = useState('')

  const tablesQuery = useQuery({ queryKey: ['tables'], queryFn: fetchTables })
  const productsQuery = useQuery({ queryKey: ['products'], queryFn: fetchProducts })
  const proteinsQuery = useQuery({ queryKey: ['proteins'], queryFn: () => fetchProteins(true) })
  const inventoryQuery = useQuery({ queryKey: ['daily_inventory', todayISO()], queryFn: () => fetchDailyInventory(todayISO()) })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })
  const ordersQuery = useQuery({
    queryKey: ['orders-open'],
    queryFn: async () => {
      const bounds = dayBounds(todayISO())
      const { data, error } = await supabase
        .from('orders')
        .select('id, table_id, status')
        .eq('status', 'pendiente')
        .gte('created_at', bounds.start)
        .lt('created_at', bounds.end)
      if (error) throw new Error(error.message)
      return (data ?? []) as Pick<Order, 'id' | 'table_id' | 'status'>[]
    },
  })

  useEffect(() => {
    const channel = supabase
      .channel('orders-stock')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_inventory' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['orders-open'] })
      })
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [queryClient])

  const occupied = new Set((ordersQuery.data ?? []).map((order) => order.table_id).filter(Boolean))
  const low = settingsQuery.data?.low_stock_threshold ?? 5
  const allTakeaway = lines.length > 0 && lines.every((line) => line.isTakeaway)

  const remainingByProtein = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of inventoryQuery.data ?? []) map.set(row.protein_id, row.remaining_qty)
    return map
  }, [inventoryQuery.data])

  function addLine() {
    const product = productsQuery.data?.find((item) => item.id === draftProduct)
    if (!product) {
      toast.error('Elige un producto')
      return
    }
    if (product.requires_protein && !draftProtein) {
      toast.error('Elige la proteína')
      return
    }
    const protein = proteinsQuery.data?.find((item) => item.id === draftProtein)
    const remaining = draftProtein ? remainingByProtein.get(draftProtein) ?? 0 : 0
    if (product.requires_protein && remaining <= 0) {
      toast.error('Agotado')
      return
    }
    setLines((current) => [
      ...current,
      {
        key: crypto.randomUUID(),
        productId: product.id,
        productName: product.name,
        proteinId: product.requires_protein ? draftProtein : null,
        proteinName: product.requires_protein ? protein?.name ?? null : null,
        quantity: 1,
        isTakeaway: draftTakeaway,
        notes: draftNotes,
        requiresProtein: product.requires_protein,
      },
    ])
    setDraftNotes('')
  }

  const confirm = useMutation({
    mutationFn: async () => {
      const payload = orderSchema.parse({
        table_id: tableId,
        items: lines.map((line) => ({
          product_id: line.productId,
          quantity: line.quantity,
          protein_id: line.proteinId,
          is_takeaway: line.isTakeaway,
          notes: line.notes || undefined,
        })),
      })
      if (!payload.table_id && !payload.items.every((item) => item.is_takeaway)) {
        throw new Error('Elige una mesa')
      }
      return rpc('confirm_order', { p_table_id: payload.table_id, p_items: payload.items })
    },
    onSuccess: () => {
      toast.success('Pedido enviado a cocina')
      setLines([])
      setTableId(null)
      void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
      void queryClient.invalidateQueries({ queryKey: ['orders-open'] })
      void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div>
        <PageHeader title="Pedidos" description="Elige mesa, arma el pedido y confírmalo. El stock se descuenta al confirmar." />
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-5 md:grid-cols-5 lg:grid-cols-5">
          {(tablesQuery.data ?? []).map((table) => {
            const busy = occupied.has(table.id)
            return (
              <button
                key={table.id}
                type="button"
                onClick={() => setTableId(table.id)}
                className={cn(
                  'min-h-16 rounded-xl border text-lg font-semibold',
                  tableId === table.id && 'ring-2 ring-primary',
                  busy ? 'border-amber-400 bg-amber-400/15' : 'border-border bg-card',
                )}
              >
                {table.number}
                <span className="block text-sm font-normal">{busy ? 'Ocupada' : 'Libre'}</span>
              </button>
            )
          })}
        </div>
        {allTakeaway ? (
          <Button variant="outline" className="mt-3 h-12" onClick={() => setTableId(null)}>Pedido sin mesa (todo para llevar)</Button>
        ) : null}

        <div className="mt-6 grid gap-3 rounded-2xl border border-border bg-card p-4">
          <p className="text-lg font-medium">Agregar ítem</p>
          <div className="flex flex-wrap gap-2">
            {(productsQuery.data ?? []).map((product) => (
              <Button key={product.id} className="h-12" variant={draftProduct === product.id ? 'default' : 'outline'} onClick={() => { setDraftProduct(product.id); if (!product.requires_protein) setDraftProtein(null) }}>
                {product.name}
              </Button>
            ))}
          </div>
          {productsQuery.data?.find((item) => item.id === draftProduct)?.requires_protein ? (
            <div className="flex flex-wrap gap-2">
              {(proteinsQuery.data ?? []).map((protein) => {
                const remaining = remainingByProtein.get(protein.id) ?? 0
                const gone = remaining <= 0
                return (
                  <Button key={protein.id} className="h-12" disabled={gone} variant={draftProtein === protein.id ? 'default' : 'outline'} onClick={() => setDraftProtein(protein.id)}>
                    {protein.name} {gone ? '(Agotado)' : `(${remaining})`}
                  </Button>
                )
              })}
            </div>
          ) : null}
          <label className="flex min-h-12 items-center gap-2">
            <input type="checkbox" checked={draftTakeaway} onChange={(event) => setDraftTakeaway(event.target.checked)} />
            Para llevar
          </label>
          <Input value={draftNotes} onChange={(event) => setDraftNotes(event.target.value)} placeholder="Observaciones" />
          <Button className="h-12" onClick={addLine}>Agregar al pedido</Button>
        </div>

        {lines.length === 0 ? (
          <div className="mt-6"><EmptyState title="Pedido vacío" detail="Agrega productos antes de confirmar." /></div>
        ) : (
          <div className="mt-6 grid gap-2">
            {lines.map((line) => (
              <div key={line.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-3">
                <div>
                  <p className="text-lg">{line.quantity} × {line.productName}{line.proteinName ? ` · ${line.proteinName}` : ''}</p>
                  {line.isTakeaway ? <p className="text-primary">PARA LLEVAR</p> : null}
                  {line.notes ? <p className="text-muted-foreground">{line.notes}</p> : null}
                </div>
                <Button variant="outline" className="h-12" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>Quitar</Button>
              </div>
            ))}
            <Button className="h-14 text-lg" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
              {confirm.isPending ? 'Enviando…' : 'Confirmar pedido'}
            </Button>
          </div>
        )}
      </div>
      <aside className="rounded-3xl border border-border bg-card p-4">
        <p className="mb-3 text-lg font-semibold">Stock del día</p>
        <div className="grid gap-2">
          {(proteinsQuery.data ?? []).map((protein) => {
            const remaining = remainingByProtein.get(protein.id) ?? 0
            const tone = remaining <= 0 ? 'text-destructive' : remaining <= low ? 'text-amber-300' : 'text-emerald-300'
            return (
              <div key={protein.id} className="rounded-xl border border-border px-3 py-3">
                <p className="font-medium">{protein.name}</p>
                <p className={cn('text-2xl font-semibold', tone)}>{remaining <= 0 ? 'Agotado' : remaining}</p>
              </div>
            )
          })}
        </div>
      </aside>
    </div>
  )
}
