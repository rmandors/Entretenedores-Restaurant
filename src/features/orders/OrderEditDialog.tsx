import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { OrderComposer } from '@/features/orders/OrderComposer.tsx'
import { errorMessage, todayISO } from '@/lib/format.ts'
import { fetchDailyInventory, fetchProducts, fetchProteins } from '@/lib/queries.ts'
import { rpc } from '@/lib/rpc.ts'
import type { CartLine, Order, OrderItem } from '@/lib/types.ts'

const editSchema = z.object({
  items: z.array(z.object({
    product_id: z.string().uuid(),
    quantity: z.number().int().min(1),
    protein_id: z.string().uuid().nullable(),
    is_takeaway: z.boolean(),
    notes: z.string().optional(),
  })).min(1),
})

function toLines(items: OrderItem[]): CartLine[] {
  return items.flatMap((item) => {
    if (!item.product_id) return []
    return [{
      key: item.id,
      productId: item.product_id,
      productName: item.product_name,
      proteinId: item.protein_id,
      proteinName: item.protein_name,
      quantity: item.quantity,
      isTakeaway: item.is_takeaway,
      notes: item.notes ?? '',
      requiresProtein: item.protein_id !== null,
    }]
  })
}

export function OrderEditDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [lines, setLines] = useState<CartLine[]>(() => toLines(order.order_items ?? []))
  const productsQuery = useQuery({ queryKey: ['products'], queryFn: fetchProducts })
  const proteinsQuery = useQuery({ queryKey: ['proteins'], queryFn: () => fetchProteins(true) })
  const inventoryQuery = useQuery({
    queryKey: ['daily_inventory', todayISO()],
    queryFn: () => fetchDailyInventory(todayISO()),
  })

  const reserved = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of order.order_items ?? []) {
      if (!item.protein_id) continue
      map.set(item.protein_id, (map.get(item.protein_id) ?? 0) + item.quantity)
    }
    return map
  }, [order.order_items])

  const remainingByProtein = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of inventoryQuery.data ?? []) map.set(row.protein_id, row.remaining_qty)
    return map
  }, [inventoryQuery.data])

  function leftover(proteinId: string, current = lines) {
    const stock = (remainingByProtein.get(proteinId) ?? 0) + (reserved.get(proteinId) ?? 0)
    const used = current.filter((line) => line.proteinId === proteinId).reduce((sum, line) => sum + line.quantity, 0)
    return stock - used
  }

  const save = useMutation({
    mutationFn: async () => {
      if (lines.length === 0) throw new Error('Para quitar todo el pedido, anúlalo')
      const payload = editSchema.parse({
        items: lines.map((line) => ({
          product_id: line.productId,
          quantity: line.quantity,
          protein_id: line.proteinId,
          is_takeaway: line.isTakeaway,
          notes: line.notes || undefined,
        })),
      })
      if (!order.table_id && payload.items.some((item) => !item.is_takeaway)) {
        throw new Error('Este pedido no tiene mesa. Lo que agregues tiene que ser para llevar')
      }
      await rpc('update_order', { p_order_id: order.id, p_items: payload.items })
    },
    onSuccess: () => {
      toast.success('Pedido actualizado')
      void queryClient.invalidateQueries({ queryKey: ['kitchen-orders'] })
      void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
      void queryClient.invalidateQueries({ queryKey: ['orders-open'] })
      onClose()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Editar pedido #{order.order_number}</DialogTitle>
          <DialogDescription>
            Agrega o quita platos. El stock cambia solo por la diferencia. Para cancelarlo entero, anúlalo.
          </DialogDescription>
        </DialogHeader>
        <OrderComposer
          lines={lines}
          onLinesChange={setLines}
          products={productsQuery.data ?? []}
          proteins={proteinsQuery.data ?? []}
          leftover={leftover}
        />
        <DialogFooter>
          <Button variant="outline" className="h-12" onClick={onClose}>Cancelar</Button>
          <Button className="h-12" disabled={lines.length === 0 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Guardando…' : 'Guardar cambios'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
