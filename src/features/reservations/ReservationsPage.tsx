import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
import { EmptyState, PageHeader } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { OrderComposer } from '@/features/orders/OrderComposer.tsx'
import { asNumber, dayBounds, errorMessage, formatTime, todayISO } from '@/lib/format.ts'
import { reservationStatusLabels } from '@/lib/labels.ts'
import { fetchDailyInventory, fetchProducts, fetchProteins, fetchSettings, fetchTables } from '@/lib/queries.ts'
import { rpc } from '@/lib/rpc.ts'
import { supabase } from '@/lib/supabase.ts'
import type { CartLine, Order, Reservation } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const itemsSchema = z.array(z.object({
  product_id: z.string().uuid(),
  quantity: z.number().int().min(1),
  protein_id: z.string().uuid().nullable(),
  is_takeaway: z.boolean(),
  notes: z.string().optional(),
})).min(1)

function mapReservation(row: Reservation): Reservation {
  return {
    ...row,
    reservation_items: (row.reservation_items ?? []).map((item) => ({
      ...item,
      quantity: asNumber(item.quantity),
    })),
  }
}

export function ReservationsPage() {
  const queryClient = useQueryClient()
  const [guestName, setGuestName] = useState('')
  const [lines, setLines] = useState<CartLine[]>([])
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [tableId, setTableId] = useState<string | null>(null)

  const tablesQuery = useQuery({ queryKey: ['tables'], queryFn: fetchTables })
  const productsQuery = useQuery({ queryKey: ['products'], queryFn: fetchProducts })
  const proteinsQuery = useQuery({ queryKey: ['proteins'], queryFn: () => fetchProteins(true) })
  const inventoryQuery = useQuery({ queryKey: ['daily_inventory', todayISO()], queryFn: () => fetchDailyInventory(todayISO()) })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })
  const reservationsQuery = useQuery({
    queryKey: ['reservations'],
    queryFn: async () => {
      const bounds = dayBounds(todayISO())
      const { data, error } = await supabase
        .from('reservations')
        .select('*, reservation_items(*), dining_tables(number)')
        .gte('created_at', bounds.start)
        .lt('created_at', bounds.end)
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return ((data ?? []) as Reservation[]).map(mapReservation)
    },
  })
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
      .channel('reservations-board')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['reservations'] })
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reservation_items' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['reservations'] })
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
  const pending = (reservationsQuery.data ?? []).filter((row) => row.status === 'pendiente')
  const low = settingsQuery.data?.low_stock_threshold ?? 5
  const remainingByProtein = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of inventoryQuery.data ?? []) map.set(row.protein_id, row.remaining_qty)
    return map
  }, [inventoryQuery.data])

  function leftover(proteinId: string, current = lines) {
    const stock = remainingByProtein.get(proteinId) ?? 0
    const used = current.filter((line) => line.proteinId === proteinId).reduce((sum, line) => sum + line.quantity, 0)
    return stock - used
  }

  const createReservation = useMutation({
    mutationFn: async () => {
      const items = itemsSchema.parse(lines.map((line) => ({
        product_id: line.productId,
        quantity: line.quantity,
        protein_id: line.proteinId,
        is_takeaway: line.isTakeaway,
        notes: line.notes || undefined,
      })))
      return rpc('create_reservation', { p_guest_name: guestName, p_items: items })
    },
    onSuccess: () => {
      toast.success('Reserva guardada y stock descontado')
      setGuestName('')
      setLines([])
      void queryClient.invalidateQueries({ queryKey: ['reservations'] })
      void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const sendReservation = useMutation({
    mutationFn: async () => {
      if (!sendingId) throw new Error('Elige una reserva')
      const reservation = pending.find((row) => row.id === sendingId)
      const allTakeaway = (reservation?.reservation_items ?? []).every((item) => item.is_takeaway)
      if (!tableId && !allTakeaway) throw new Error('Elige una mesa')
      return rpc('send_reservation', { p_reservation_id: sendingId, p_table_id: tableId })
    },
    onSuccess: () => {
      toast.success('Pedido enviado a cocina')
      setSendingId(null)
      setTableId(null)
      void queryClient.invalidateQueries({ queryKey: ['reservations'] })
      void queryClient.invalidateQueries({ queryKey: ['orders-open'] })
      void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
      void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const cancelReservation = useMutation({
    mutationFn: (id: string) => rpc('cancel_reservation', { p_reservation_id: id }),
    onSuccess: () => {
      toast.success('Reserva cancelada y stock devuelto')
      setSendingId(null)
      void queryClient.invalidateQueries({ queryKey: ['reservations'] })
      void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="grid gap-8">
      <section>
        <PageHeader title="Reservas" description="Arma el pedido a nombre de alguien. El stock se descuenta al guardar. Cuando llegue, asígnale mesa y mándalo a cocina." />
        <div className="mb-4 max-w-md">
          <Label htmlFor="guest-name">A nombre de</Label>
          <Input
            id="guest-name"
            className="h-12"
            value={guestName}
            onChange={(event) => setGuestName(event.target.value)}
            placeholder="Nombre del cliente"
          />
        </div>
        <OrderComposer
          lines={lines}
          onLinesChange={setLines}
          products={productsQuery.data ?? []}
          proteins={proteinsQuery.data ?? []}
          leftover={leftover}
          enforceStock
        />
        {lines.length > 0 ? (
          <Button className="mt-4 h-14 w-full max-w-md text-lg" disabled={createReservation.isPending} onClick={() => createReservation.mutate()}>
            {createReservation.isPending ? 'Guardando…' : 'Guardar reserva'}
          </Button>
        ) : null}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Pendientes de hoy</h2>
        {reservationsQuery.isError ? <p className="mb-3 text-sm text-destructive">{errorMessage(reservationsQuery.error)}</p> : null}
        {pending.length === 0 && !reservationsQuery.isError ? (
          <EmptyState title="Sin reservas pendientes" detail="Las reservas de hoy aparecen aquí hasta que lleguen o se cancelen." />
        ) : (
          <div className="grid gap-3">
            {pending.map((reservation) => {
              const selected = sendingId === reservation.id
              const allTakeaway = (reservation.reservation_items ?? []).every((item) => item.is_takeaway)
              return (
                <article key={reservation.id} className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xl font-semibold">{reservation.guest_name}</p>
                      <p className="text-sm text-muted-foreground">{formatTime(reservation.created_at)} · {reservationStatusLabels[reservation.status]}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant={selected ? 'default' : 'outline'}
                        className="h-11"
                        onClick={() => {
                          setSendingId(selected ? null : reservation.id)
                          setTableId(null)
                        }}
                      >
                        {selected ? 'Cerrar' : 'Llegó'}
                      </Button>
                      <Button variant="outline" className="h-11" disabled={cancelReservation.isPending} onClick={() => cancelReservation.mutate(reservation.id)}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                  <ul className="mt-3 text-sm">
                    {(reservation.reservation_items ?? []).map((item) => (
                      <li key={item.id}>
                        {item.quantity} × {item.product_name}
                        {item.protein_name ? ` · ${item.protein_name}` : ''}
                        {item.is_takeaway ? ' · para llevar' : ''}
                      </li>
                    ))}
                  </ul>
                  {selected ? (
                    <div className="mt-4 grid gap-3">
                      <p className="text-sm text-muted-foreground">Asigna una mesa y envía a cocina.</p>
                      <div className="grid grid-cols-5 gap-2">
                        {(tablesQuery.data ?? []).map((table) => {
                          const busy = occupied.has(table.id)
                          return (
                            <button
                              key={table.id}
                              type="button"
                              onClick={() => setTableId(table.id)}
                              className={cn(
                                'min-h-12 rounded-xl border text-sm font-semibold',
                                tableId === table.id && 'ring-2 ring-primary',
                                busy ? 'border-amber-400 bg-amber-400/15' : 'border-border bg-background',
                              )}
                            >
                              {table.number}
                            </button>
                          )
                        })}
                      </div>
                      {allTakeaway ? (
                        <Button variant="outline" className="h-11" onClick={() => setTableId(null)}>Sin mesa (todo para llevar)</Button>
                      ) : null}
                      <Button className="h-12" disabled={sendReservation.isPending} onClick={() => sendReservation.mutate()}>
                        {sendReservation.isPending ? 'Enviando…' : 'Enviar a cocina'}
                      </Button>
                    </div>
                  ) : null}
                </article>
              )
            })}
          </div>
        )}
      </section>
      </div>
      <aside className="self-start rounded-3xl border border-border bg-card p-4">
        <p className="mb-3 text-lg font-semibold">Stock del día</p>
        <div className="grid gap-2">
          {(proteinsQuery.data ?? []).map((protein) => {
            const remaining = leftover(protein.id)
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
