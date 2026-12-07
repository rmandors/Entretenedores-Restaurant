import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ClipboardPen, Drumstick, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState, PageHeader } from '@/components/feedback.tsx'
import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Textarea } from '@/components/ui/textarea.tsx'
import { asNumber, errorMessage, formatDateTime, one, todayISO } from '@/lib/format.ts'
import { movementLabels } from '@/lib/labels.ts'
import { isOtrosProtein } from '@/lib/proteins.ts'
import { fetchDailyInventory, fetchProteins, fetchSettings } from '@/lib/queries.ts'
import { rpc } from '@/lib/rpc.ts'
import { supabase } from '@/lib/supabase.ts'
import type { DailyInventory, InventoryMovement, Protein } from '@/lib/types.ts'

type Row = {
  protein: Protein
  stock: DailyInventory | undefined
  remaining: number
  initial: number
}

const movementPageSize = 10

function tone(remaining: number, lowAt: number) {
  if (remaining <= 0) return 'out'
  if (remaining <= lowAt) return 'low'
  return 'ok'
}

function barWidth(remaining: number, initial: number, lowAt: number) {
  const cap = Math.max(initial, lowAt * 4, 1)
  return Math.max(0, Math.min(100, (Math.max(remaining, 0) / cap) * 100))
}

export function InventoryPage() {
  const queryClient = useQueryClient()
  const date = todayISO()
  const [name, setName] = useState('')
  const [draft, setDraft] = useState<Row | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [movementPage, setMovementPage] = useState(0)

  const proteinsQuery = useQuery({ queryKey: ['proteins-all'], queryFn: () => fetchProteins(false) })
  const inventoryQuery = useQuery({ queryKey: ['daily_inventory', date], queryFn: () => fetchDailyInventory(date) })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })
  const movementsQuery = useQuery({
    queryKey: ['inventory_movements', date],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inventory_movements')
        .select('*, proteins(name), profiles(full_name)')
        .eq('business_date', date)
        .in('reason', ['pedido', 'ajuste', 'devolucion'])
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return ((data ?? []) as InventoryMovement[]).map((row) => ({ ...row, change: asNumber(row.change) }))
    },
  })

  const movements = movementsQuery.data ?? []
  const movementPageCount = Math.max(1, Math.ceil(movements.length / movementPageSize))
  const movementCurrent = Math.min(movementPage, movementPageCount - 1)
  const visibleMovements = movements.slice(movementCurrent * movementPageSize, movementCurrent * movementPageSize + movementPageSize)

  const lowAt = settingsQuery.data?.low_stock_threshold ?? 5
  const rows: Row[] = (proteinsQuery.data ?? []).map((protein) => {
    const stock = inventoryQuery.data?.find((item) => item.protein_id === protein.id)
    return {
      protein,
      stock,
      remaining: stock?.remaining_qty ?? 0,
      initial: stock?.initial_qty ?? 0,
    }
  })
  const active = rows.filter((row) => row.protein.active)
  const available = active.filter((row) => tone(row.remaining, lowAt) === 'ok')
  const low = active.filter((row) => tone(row.remaining, lowAt) === 'low')
  const out = active.filter((row) => tone(row.remaining, lowAt) === 'out')

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
    void queryClient.invalidateQueries({ queryKey: ['inventory_movements'] })
    void queryClient.invalidateQueries({ queryKey: ['proteins-all'] })
    void queryClient.invalidateQueries({ queryKey: ['proteins'] })
  }

  const addProtein = useMutation({
    mutationFn: async () => {
      const trimmed = name.trim()
      const { error } = await supabase.from('proteins').insert({
        name: trimmed,
        sort_order: isOtrosProtein(trimmed) ? 10000 : 99,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Proteína agregada')
      setName('')
      refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const removeProtein = useMutation({
    mutationFn: async (proteinId: string) => {
      const { error } = await supabase.from('proteins').update({ active: false }).eq('id', proteinId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Proteína eliminada')
      setRemoving(null)
      refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const adjust = useMutation({
    mutationFn: async () => {
      if (!draft) return
      const next = Number(amount)
      if (!Number.isFinite(next) || next < 0) throw new Error('Cantidad inválida')
      const consumed = Math.max(draft.initial - draft.remaining, 0)
      const initial = next + consumed
      if (next === draft.remaining && initial === draft.initial) return
      await rpc('set_daily_inventory', {
        p_protein_id: draft.protein.id,
        p_date: date,
        p_initial: initial,
        p_note: note.trim() || null,
      })
    },
    onSuccess: () => {
      toast.success('Stock actualizado')
      setDraft(null)
      refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  function openCount(row: Row) {
    setDraft(row)
    setAmount(String(row.remaining))
    setNote('')
  }

  return (
    <div>
      <PageHeader
        title="Inventario"
        description="Unidades de proteína de hoy. El stock baja al confirmar un pedido."
        action={
          <div className="flex gap-2">
            <Input className="w-44" value={name} onChange={(event) => setName(event.target.value)} placeholder="Nueva proteína" />
            <Button className="h-11" disabled={!name.trim() || addProtein.isPending} onClick={() => addProtein.mutate()}>
              <Plus /> Agregar
            </Button>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <StockCount count={available.length} label="Disponible" className="border-emerald-500/45 bg-emerald-500/15 text-emerald-100" />
        <StockCount count={low.length} label="Stock bajo" className="border-amber-400/55 bg-amber-400/15 text-amber-100" />
        <StockCount count={out.length} label="Agotado" className="border-red-500/50 bg-red-500/15 text-red-100" />
      </div>
      {proteinsQuery.isError ? <p className="mb-3 text-sm text-destructive">{errorMessage(proteinsQuery.error)}</p> : null}
      {active.length === 0 ? <EmptyState title="Sin proteínas" detail="Agrega pollo, lomo u otra proteína." /> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {active.map((row) => {
          const level = tone(row.remaining, lowAt)
          return (
            <article key={row.protein.id} className="rounded-2xl border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-2 font-heading text-xl">
                    <Drumstick className="size-5 text-muted-foreground" aria-hidden="true" />
                    {row.protein.name}
                  </p>
                  <p className="text-xs text-muted-foreground">Unidades · inicial {row.initial}</p>
                </div>
                {level === 'out' ? <Badge variant="destructive">Agotado</Badge> : null}
                {level === 'low' ? (
                  <Badge variant="outline" className="border-amber-400/55 bg-amber-400/30 text-amber-100">Stock bajo</Badge>
                ) : null}
              </div>
              <p className="mt-4 font-heading text-3xl">{row.remaining}</p>
              <p className="text-xs text-muted-foreground">Stock bajo desde {lowAt} u</p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className={level === 'out' ? 'h-full bg-destructive' : level === 'low' ? 'h-full bg-amber-400' : 'h-full bg-emerald-500'}
                  style={{ width: `${barWidth(row.remaining, row.initial, lowAt)}%` }}
                />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Button variant="outline" className="h-10" onClick={() => openCount(row)}>
                  <ClipboardPen /> Contar
                </Button>
                <Button variant="destructive" className="h-10" onClick={() => setRemoving(row)}>
                  <Trash2 /> Eliminar
                </Button>
              </div>
            </article>
          )
        })}
      </div>

      <h2 className="font-heading mt-8 mb-3 text-2xl">Movimientos</h2>
      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[36rem] text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Cuándo</th>
              <th className="px-3 py-2 font-medium">Proteína</th>
              <th className="px-3 py-2 font-medium">Cambio</th>
              <th className="px-3 py-2 font-medium">Motivo</th>
              <th className="px-3 py-2 font-medium">Quién</th>
            </tr>
          </thead>
          <tbody>
            {visibleMovements.map((movement) => (
              <tr key={movement.id} className="border-t border-border">
                <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(movement.created_at)}</td>
                <td className="px-3 py-2">{one(movement.proteins)?.name ?? '—'}</td>
                <td className={movement.change < 0 ? 'px-3 py-2 text-destructive' : 'px-3 py-2 text-emerald-300'}>
                  {movement.change > 0 ? '+' : ''}{movement.change}
                </td>
                <td className="px-3 py-2">
                  {movementLabels[movement.reason]}
                  {movement.note ? <span className="block text-xs text-muted-foreground">{movement.note}</span> : null}
                </td>
                <td className="px-3 py-2">{one(movement.profiles)?.full_name ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {movementPageCount > 1 ? (
        <div className="mt-3 flex items-center justify-center gap-3">
          <Button type="button" variant="outline" className="size-10" disabled={movementCurrent === 0} onClick={() => setMovementPage(movementCurrent - 1)} aria-label="Página anterior">
            <ChevronLeft />
          </Button>
          <span className="min-w-16 text-center text-sm text-muted-foreground">{movementCurrent + 1} de {movementPageCount}</span>
          <Button type="button" variant="outline" className="size-10" disabled={movementCurrent >= movementPageCount - 1} onClick={() => setMovementPage(movementCurrent + 1)} aria-label="Página siguiente">
            <ChevronRight />
          </Button>
        </div>
      ) : null}

      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) setDraft(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Actualizar conteo</DialogTitle>
            <DialogDescription>Deja {draft?.protein.name ?? 'la proteína'} en las unidades que hay ahora.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="stock-amount">Stock contado</Label>
              <Input id="stock-amount" className="max-w-36" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="stock-note">Nota</Label>
              <Textarea id="stock-note" value={note} onChange={(event) => setNote(event.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>Cancelar</Button>
            <Button disabled={adjust.isPending || amount.trim() === ''} onClick={() => adjust.mutate()}>
              {adjust.isPending ? 'Guardando…' : 'Guardar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eliminar proteína</DialogTitle>
            <DialogDescription>
              {removing
                ? `${removing.protein.name} sale del inventario y de los pedidos. El historial se conserva.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>Cancelar</Button>
            <Button
              variant="destructive"
              disabled={removeProtein.isPending || !removing}
              onClick={() => { if (removing) removeProtein.mutate(removing.protein.id) }}
            >
              {removeProtein.isPending ? 'Eliminando…' : <><Trash2 /> Eliminar</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function StockCount({ count, label, className }: { count: number; label: string; className: string }) {
  return (
    <p className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium ${className}`}>
      <span className="font-heading text-lg leading-none">{count}</span>
      {label}
    </p>
  )
}
