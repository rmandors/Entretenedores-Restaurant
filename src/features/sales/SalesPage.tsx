import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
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
import { addDays, asNumber, dayBounds, errorMessage, formatDateTime, formatMoney, one, todayISO } from '@/lib/format.ts'
import { paymentLabels, saleStatusLabels } from '@/lib/labels.ts'
import { rpc } from '@/lib/rpc.ts'
import { supabase } from '@/lib/supabase.ts'
import type { Sale } from '@/lib/types.ts'

type RangePreset = 'hoy' | 'semana' | 'mes' | 'rango'
const pageSize = 10

function mapSale(row: Sale): Sale {
  return {
    ...row,
    sale_number: asNumber(row.sale_number),
    subtotal: asNumber(row.subtotal),
    discount: asNumber(row.discount),
    total: asNumber(row.total),
    sale_items: (row.sale_items ?? []).map((item) => ({
      ...item,
      quantity: asNumber(item.quantity),
      unit_price: asNumber(item.unit_price),
      takeaway_surcharge: asNumber(item.takeaway_surcharge),
      line_total: asNumber(item.line_total),
    })),
  }
}

export function SalesPage() {
  const queryClient = useQueryClient()
  const today = todayISO()
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [preset, setPreset] = useState<RangePreset>('hoy')
  const [page, setPage] = useState(0)
  const [voiding, setVoiding] = useState<Sale | null>(null)
  const [reason, setReason] = useState('')

  const salesQuery = useQuery({
    queryKey: ['sales', from, to],
    queryFn: async () => {
      const start = dayBounds(from).start
      const end = dayBounds(to).end
      const { data, error } = await supabase
        .from('sales')
        .select('*, profiles!sales_created_by_fkey(full_name), sale_items(*)')
        .gte('created_at', start)
        .lt('created_at', end)
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return ((data ?? []) as Sale[]).map(mapSale)
    },
  })

  const sales = salesQuery.data ?? []
  const pageCount = Math.max(1, Math.ceil(sales.length / pageSize))
  const current = Math.min(page, pageCount - 1)
  const visible = sales.slice(current * pageSize, current * pageSize + pageSize)

  function setRange(next: RangePreset, nextFrom: string, nextTo: string) {
    setPreset(next)
    setFrom(nextFrom)
    setTo(nextTo)
    setPage(0)
  }

  const voidSale = useMutation({
    mutationFn: async () => {
      if (!voiding) return
      await rpc('void_sale', { p_sale_id: voiding.id, p_reason: reason })
    },
    onSuccess: () => {
      toast.success('Venta anulada')
      setVoiding(null)
      setReason('')
      void queryClient.invalidateQueries({ queryKey: ['sales'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const csv = useMemo(() => {
    const rows = [['Numero', 'Fecha', 'Cajero', 'Pago', 'Descuento', 'Total', 'Estado', 'Nota', 'Items']]
    for (const sale of salesQuery.data ?? []) {
      const items = (sale.sale_items ?? [])
        .map((item) => `${item.quantity} ${item.product_name}${item.protein_name ? ` ${item.protein_name}` : ''}${item.is_takeaway ? ' (llevar)' : ''}`)
        .join('; ')
      rows.push([
        String(sale.sale_number),
        formatDateTime(sale.created_at),
        one(sale.profiles)?.full_name ?? '',
        paymentLabels[sale.payment_method],
        String(sale.discount),
        String(sale.total),
        saleStatusLabels[sale.status],
        sale.notes ?? '',
        items,
      ])
    }
    return rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\n')
  }, [salesQuery.data])

  function downloadCsv() {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `ventas-${from}-${to}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <PageHeader
        title="Ventas"
        description="Historial interno. Anular no borra el registro."
        action={<Button className="h-12" variant="outline" onClick={downloadCsv}>Exportar CSV</Button>}
      />
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex rounded-xl bg-secondary p-1">
          <Button
            type="button"
            variant={preset === 'hoy' ? 'default' : 'ghost'}
            className="h-11 px-5"
            onClick={() => setRange('hoy', today, today)}
          >
            Hoy
          </Button>
          <Button
            type="button"
            variant={preset === 'semana' ? 'default' : 'ghost'}
            className="h-11 px-5"
            onClick={() => setRange('semana', addDays(today, -6), today)}
          >
            7 días
          </Button>
          <Button
            type="button"
            variant={preset === 'mes' ? 'default' : 'ghost'}
            className="h-11 px-5"
            onClick={() => setRange('mes', addDays(today, -29), today)}
          >
            30 días
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44">
            <Label htmlFor="sales-from">Desde</Label>
            <Input
              id="sales-from"
              className="h-11"
              type="date"
              value={from}
              onChange={(event) => setRange('rango', event.target.value, to)}
            />
          </div>
          <div className="w-44">
            <Label htmlFor="sales-to">Hasta</Label>
            <Input
              id="sales-to"
              className="h-11"
              type="date"
              value={to}
              onChange={(event) => setRange('rango', from, event.target.value)}
            />
          </div>
        </div>
      </div>
      {sales.length === 0 ? (
        <EmptyState title="Sin ventas" detail="Prueba otro rango de fechas." />
      ) : (
        <div className="grid gap-3">
          {visible.map((sale) => (
            <article key={sale.id} className="rounded-2xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xl font-semibold">Venta {sale.sale_number} · {formatMoney(sale.total)}</p>
                  <p className="text-muted-foreground">{formatDateTime(sale.created_at)} · {one(sale.profiles)?.full_name} · {paymentLabels[sale.payment_method]}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={sale.status === 'anulada' ? 'destructive' : 'secondary'}>{saleStatusLabels[sale.status]}</Badge>
                  {sale.status === 'completada' ? (
                    <Button variant="outline" className="h-12" onClick={() => setVoiding(sale)}>Anular</Button>
                  ) : null}
                </div>
              </div>
              <ul className="mt-3 text-base">
                {(sale.sale_items ?? []).map((item) => (
                  <li key={item.id}>
                    {item.quantity} × {item.product_name}{item.protein_name ? ` · ${item.protein_name}` : ''}{item.is_takeaway ? ' · para llevar' : ''} · {formatMoney(item.line_total)}
                  </li>
                ))}
              </ul>
              {sale.discount > 0 ? <p className="mt-2">Descuento {formatMoney(sale.discount)}{sale.discount_reason ? ` · ${sale.discount_reason}` : ''}</p> : null}
              {sale.notes ? <p className="mt-2 text-muted-foreground">{sale.notes}</p> : null}
            </article>
          ))}
          {pageCount > 1 ? (
            <div className="mt-2 flex items-center justify-center gap-3">
              <Button type="button" variant="outline" className="size-10" disabled={current === 0} onClick={() => setPage(current - 1)} aria-label="Página anterior">
                <ChevronLeft />
              </Button>
              <span className="min-w-16 text-center text-sm text-muted-foreground">{current + 1} de {pageCount}</span>
              <Button type="button" variant="outline" className="size-10" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)} aria-label="Página siguiente">
                <ChevronRight />
              </Button>
            </div>
          ) : null}
        </div>
      )}
      <Dialog open={Boolean(voiding)} onOpenChange={(open) => { if (!open) setVoiding(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular venta</DialogTitle>
            <DialogDescription>El registro queda marcado como anulado. Escribe el motivo.</DialogDescription>
          </DialogHeader>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo" />
          <DialogFooter>
            <Button variant="outline" className="h-12" onClick={() => setVoiding(null)}>Cancelar</Button>
            <Button className="h-12" disabled={voidSale.isPending} onClick={() => voidSale.mutate()}>Anular</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
