import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/auth/AuthProvider.tsx'
import { EmptyState, PageHeader } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Textarea } from '@/components/ui/textarea.tsx'
import { OrderEditDialog } from '@/features/orders/OrderEditDialog.tsx'
import { asNumber, dayBounds, errorMessage, formatDateTime, formatElapsed, formatTime, one, todayISO } from '@/lib/format.ts'
import { fetchSettings } from '@/lib/queries.ts'
import { rpc } from '@/lib/rpc.ts'
import { supabase } from '@/lib/supabase.ts'
import type { Order } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

function stoppedAt(order: Order, now: number) {
  if (order.status === 'completado' && order.completed_at) return new Date(order.completed_at).getTime()
  if (order.status === 'anulado' && order.voided_at) return new Date(order.voided_at).getTime()
  if (order.status !== 'pendiente' && order.updated_at) return new Date(order.updated_at).getTime()
  return now
}

function mapOrder(row: Order): Order {
  return {
    ...row,
    order_number: asNumber(row.order_number),
    order_items: (row.order_items ?? []).map((item) => ({ ...item, quantity: asNumber(item.quantity) })),
  }
}

export function KitchenPage() {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [now, setNow] = useState(0)
  const [history, setHistory] = useState(false)
  const [voiding, setVoiding] = useState<Order | null>(null)
  const [editing, setEditing] = useState<Order | null>(null)
  const [reason, setReason] = useState('')

  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })
  const ordersQuery = useQuery({
    queryKey: ['kitchen-orders', history],
    queryFn: async () => {
      const bounds = dayBounds(todayISO())
      let query = supabase
        .from('orders')
        .select('*, dining_tables(number), order_items(*), reservations(guest_name)')
        .gte('created_at', bounds.start)
        .lt('created_at', bounds.end)
        .order('created_at', { ascending: true })
      query = history ? query.in('status', ['completado', 'anulado']) : query.eq('status', 'pendiente')
      const { data, error } = await query
      if (error) throw new Error(error.message)
      return ((data ?? []) as Order[]).map(mapOrder)
    },
    refetchInterval: 15_000,
  })

  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    const channel = supabase
      .channel('kitchen-board')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
      })
      .subscribe()
    return () => {
      window.clearInterval(timer)
      void supabase.removeChannel(channel)
    }
  }, [queryClient])

  const voidOrder = useMutation({
    mutationFn: async () => {
      if (!voiding) return
      await rpc('void_order', { p_order_id: voiding.id, p_reason: reason })
    },
    onSuccess: () => {
      toast.success('Pedido anulado y stock devuelto')
      setVoiding(null)
      setReason('')
      void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const complete = useMutation({
    mutationFn: (id: string) => rpc('complete_order', { p_order_id: id }),
    onSuccess: () => {
      toast.success('Pedido completado')
      void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const green = settingsQuery.data?.kitchen_green_minutes ?? 10
  const yellow = settingsQuery.data?.kitchen_yellow_minutes ?? 20

  function tone(createdAt: string) {
    const minutes = Math.floor(((now || 0) - new Date(createdAt).getTime()) / 60_000)
    if (minutes < green) return 'border-emerald-400 bg-emerald-400/10'
    if (minutes < yellow) return 'border-amber-400 bg-amber-400/10'
    return 'border-destructive bg-destructive/10'
  }

  return (
    <div>
      <PageHeader
        title="Cocina"
        description="Cada nota es un pedido. Completar lo saca del tablero."
        action={
          <Button className="h-12" variant="outline" onClick={() => setHistory((value) => !value)}>
            {history ? 'Ver pendientes' : 'Ver historial'}
          </Button>
        }
      />
      {ordersQuery.isError ? <p className="mb-4 text-sm text-destructive">{errorMessage(ordersQuery.error)}</p> : null}
      {(ordersQuery.data ?? []).length === 0 && !ordersQuery.isError ? (
        <EmptyState title={history ? 'Sin historial hoy' : 'Nada pendiente'} detail="Los pedidos confirmados aparecen aquí al instante." />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {(ordersQuery.data ?? []).map((order) => {
            const table = one(order.dining_tables)
            const takeawayOnly = (order.order_items ?? []).every((item) => item.is_takeaway)
            const guestName = one(order.reservations)?.guest_name
            const reservationLabel = guestName
              ? `Reserva a nombre de ${guestName}`
              : order.notes?.startsWith('Reserva a nombre de ')
                ? order.notes
                : null
            return (
              <article key={order.id} className={cn('rounded-xl border p-2.5', history ? 'border-border bg-card' : tone(order.created_at))}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-heading text-lg leading-tight">
                      {table ? `Mesa ${table.number}` : takeawayOnly ? 'PARA LLEVAR' : 'Sin mesa'}
                    </p>
                    <p className="text-xs text-muted-foreground">#{order.order_number}</p>
                    {reservationLabel ? (
                      <p className="mt-0.5 text-sm font-semibold leading-tight">{reservationLabel}</p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="text-base font-semibold leading-tight">{formatElapsed(order.created_at, stoppedAt(order, now || Date.now()))}</p>
                    <p className="text-xs text-muted-foreground">Inicio {formatTime(order.created_at)}</p>
                  </div>
                </div>
                <ul className="mt-1.5 grid gap-1">
                  {(order.order_items ?? []).map((item) => (
                    <li key={item.id} className={cn('rounded-md px-2 py-1 text-sm', item.is_takeaway ? 'bg-primary/20 font-semibold' : 'bg-background/40')}>
                      {item.quantity} × {item.product_name}
                      {item.protein_name ? ` · ${item.protein_name}` : ''}
                      {item.is_takeaway ? ' · PARA LLEVAR' : ''}
                      {item.notes ? <span className="block text-xs font-normal text-muted-foreground">{item.notes}</span> : null}
                    </li>
                  ))}
                </ul>
                {order.status === 'pendiente' ? (
                  <div className="mt-2 grid gap-1.5">
                    {profile?.role === 'mesero' || profile?.role === 'admin' ? (
                      <Button variant="outline" className="h-12 w-full" onClick={() => setEditing(order)}>
                        Editar
                      </Button>
                    ) : null}
                    <Button className="h-12 w-full" disabled={complete.isPending} onClick={() => complete.mutate(order.id)}>
                      Completar
                    </Button>
                    {profile?.role === 'admin' ? (
                      <Button variant="outline" className="h-12" onClick={() => setVoiding(order)}>Anular</Button>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-1.5">
                    <p className="text-xs text-muted-foreground">
                      {order.status === 'completado' && order.completed_at
                        ? `Listo a las ${formatDateTime(order.completed_at)}`
                        : order.voided_at
                          ? `Anulado a las ${formatDateTime(order.voided_at)}`
                          : 'Anulado'}
                    </p>
                    {profile?.role === 'admin' && order.status !== 'anulado' ? (
                      <Button variant="outline" className="mt-1.5 h-8" onClick={() => setVoiding(order)}>Anular</Button>
                    ) : null}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
      {editing ? <OrderEditDialog key={editing.id} order={editing} onClose={() => setEditing(null)} /> : null}
      {voiding ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5">
            <p className="text-xl font-semibold">Anular pedido #{voiding.order_number}</p>
            <p className="mt-1 text-muted-foreground">Se devuelve el stock. Escribe el motivo.</p>
            <Textarea className="mt-3" value={reason} onChange={(event) => setReason(event.target.value)} />
            <div className="mt-4 flex gap-2">
              <Button variant="outline" className="h-12 flex-1" onClick={() => setVoiding(null)}>Cancelar</Button>
              <Button className="h-12 flex-1" disabled={voidOrder.isPending} onClick={() => voidOrder.mutate()}>Anular</Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
