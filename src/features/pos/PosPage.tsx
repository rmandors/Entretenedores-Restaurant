import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRightLeft, Banknote, Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { EmptyState, PageHeader } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Textarea } from '@/components/ui/textarea.tsx'
import { asNumber, errorMessage, formatMoney, roundMoney, todayISO } from '@/lib/format.ts'
import { paymentLabels } from '@/lib/labels.ts'
import { applyDiscount, lineTotal, tariffForDate } from '@/lib/pricing.ts'
import { fetchPriceRules, fetchProducts, fetchProteins, fetchSettings } from '@/lib/queries.ts'
import { rpc } from '@/lib/rpc.ts'
import type { DiscountKind, PaymentMethod, Product, Protein } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const saleSchema = z.object({
  items: z.array(z.object({
    product_id: z.string().uuid(),
    quantity: z.number().int().min(1),
    is_takeaway: z.boolean(),
    protein_id: z.string().uuid().nullable().optional(),
  })).min(1),
})

type Line = {
  key: string
  productId: string
  name: string
  quantity: number
  isTakeaway: boolean
  proteinId: string | null
  proteinName: string | null
}

function registerAsksProtein(code: Product['code']) {
  return code === 'porcion' || code === 'medio'
}

const payments: { method: PaymentMethod; icon: typeof Banknote }[] = [
  { method: 'efectivo', icon: Banknote },
  { method: 'transferencia', icon: ArrowRightLeft },
]

export function PosPage() {
  const queryClient = useQueryClient()
  const [lines, setLines] = useState<Line[]>([])
  const [payment, setPayment] = useState<PaymentMethod>('efectivo')
  const [discountKind, setDiscountKind] = useState<DiscountKind>('monto')
  const [discountValue, setDiscountValue] = useState('')
  const [discountReason, setDiscountReason] = useState('')
  const [note, setNote] = useState('')
  const [draftTakeaway, setDraftTakeaway] = useState(false)
  const [draftProduct, setDraftProduct] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState<{ number: number; total: number } | null>(null)

  const productsQuery = useQuery({ queryKey: ['products'], queryFn: fetchProducts })
  const proteinsQuery = useQuery({ queryKey: ['proteins'], queryFn: () => fetchProteins(true) })
  const pricesQuery = useQuery({ queryKey: ['price_rules'], queryFn: fetchPriceRules })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })

  const tariff = tariffForDate(todayISO())
  const surcharge = settingsQuery.data?.takeaway_surcharge ?? 0.5

  const priced = useMemo(() => {
    return lines.map((line) => {
      const rule = pricesQuery.data?.find((item) => item.product_id === line.productId && item.tariff === tariff)
      const unit = asNumber(rule?.unit_price)
      const charged = roundMoney(unit + (line.isTakeaway ? surcharge : 0))
      const total = lineTotal(unit, line.quantity, surcharge, line.isTakeaway)
      return { ...line, unit: charged, total }
    })
  }, [lines, pricesQuery.data, surcharge, tariff])

  const subtotal = priced.reduce((sum, line) => sum + line.total, 0)
  const kind = discountKind
  const value = asNumber(discountValue)
  const { discount, total } = applyDiscount(subtotal, kind, value)
  const dineIn = priced.filter((line) => !line.isTakeaway)
  const takeaway = priced.filter((line) => line.isTakeaway)
  const dineInQty = dineIn.reduce((sum, line) => sum + line.quantity, 0)
  const takeawayQty = takeaway.reduce((sum, line) => sum + line.quantity, 0)
  const draft = productsQuery.data?.find((item) => item.id === draftProduct) ?? null

  function bumpLine(product: Product, proteinId: string | null, proteinName: string | null) {
    setConfirmed(null)
    setLines((current) => {
      const existing = current.find((line) => (
        line.productId === product.id
        && line.proteinId === proteinId
        && line.isTakeaway === draftTakeaway
      ))
      if (existing) {
        return current.map((line) => line.key === existing.key ? { ...line, quantity: line.quantity + 1 } : line)
      }
      return [...current, {
        key: crypto.randomUUID(),
        productId: product.id,
        name: product.name,
        quantity: 1,
        isTakeaway: draftTakeaway,
        proteinId,
        proteinName,
      }]
    })
  }

  function onProduct(product: Product) {
    setDraftProduct(product.id)
    if (registerAsksProtein(product.code)) return
    bumpLine(product, null, null)
  }

  function onProtein(protein: Protein) {
    const product = productsQuery.data?.find((item) => item.id === draftProduct)
    if (!product || !registerAsksProtein(product.code)) {
      toast.error('Elige medio o porción')
      return
    }
    bumpLine(product, protein.id, protein.name)
    setDraftProduct(null)
  }

  function changeQty(key: string, delta: number) {
    setLines((current) => current.flatMap((line) => {
      if (line.key !== key) return [line]
      const next = line.quantity + delta
      return next <= 0 ? [] : [{ ...line, quantity: next }]
    }))
  }

  const register = useMutation({
    mutationFn: async () => {
      const payload = saleSchema.parse({
        items: lines.map((line) => ({
          product_id: line.productId,
          quantity: line.quantity,
          is_takeaway: line.isTakeaway,
          protein_id: line.proteinId,
        })),
      })
      return rpc<{ sale_number: number; total: number }>('register_sale', {
        p_items: payload.items,
        p_payment_method: payment,
        p_discount_kind: discount > 0 ? discountKind : null,
        p_discount_value: discount > 0 ? value : 0,
        p_discount_reason: discount > 0 ? discountReason : null,
        p_cash_received: payment === 'efectivo' ? total : null,
        p_notes: note.trim() || null,
      })
    },
    onSuccess: (data) => {
      toast.success('Venta registrada')
      setConfirmed({ number: asNumber(data.sale_number), total: asNumber(data.total) })
      setLines([])
      setDiscountKind('monto')
      setDiscountValue('')
      setDiscountReason('')
      setNote('')
      void queryClient.invalidateQueries({ queryKey: ['daily_inventory'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  if (confirmed) {
    return (
      <div className="mx-auto max-w-lg py-10 text-center">
        <h1 className="font-heading text-4xl">Venta {confirmed.number}</h1>
        <p className="mt-4 text-3xl font-semibold">{formatMoney(confirmed.total)}</p>
        <p className="mt-2 text-muted-foreground">Quedó registrada. No es factura del SRI.</p>
        <Button className="mt-8 h-14 w-full text-lg" onClick={() => setConfirmed(null)}>Nueva venta</Button>
      </div>
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]">
      <div>
        <PageHeader title="Facturación" description={`Tarifa de hoy: ${tariff === 'semana' ? 'lunes a viernes' : 'fin de semana'}.`} />
        <div className="mb-3 flex rounded-xl bg-secondary p-1">
          <Button
            type="button"
            variant={!draftTakeaway ? 'default' : 'ghost'}
            className="h-11 flex-1"
            onClick={() => setDraftTakeaway(false)}
          >
            Para servir{dineInQty > 0 ? ` · ${dineInQty}` : ''}
          </Button>
          <Button
            type="button"
            variant={draftTakeaway ? 'default' : 'ghost'}
            className="h-11 flex-1"
            onClick={() => setDraftTakeaway(true)}
          >
            Para llevar{takeawayQty > 0 ? ` · ${takeawayQty}` : ''}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(productsQuery.data ?? []).map((product) => (
            <button
              key={product.id}
              type="button"
              className={cn(
                'min-h-12 rounded-xl border bg-card px-3 py-2 text-left text-base font-semibold',
                draftProduct === product.id ? 'border-primary ring-2 ring-primary' : 'border-border',
              )}
              onClick={() => onProduct(product)}
            >
              {product.name}
            </button>
          ))}
        </div>
        {draft && registerAsksProtein(draft.code) ? (
          <div className="mt-3">
            <p className="mb-2 text-sm text-muted-foreground">Proteína de {draft.name.toLowerCase()}</p>
            <div className="flex flex-wrap gap-2">
              {(proteinsQuery.data ?? []).map((protein) => (
                <Button key={protein.id} className="h-12" variant="outline" onClick={() => onProtein(protein)}>
                  {protein.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {lines.length === 0 ? (
          <div className="mt-6">
            <EmptyState title="Sin productos" detail="Elige para servir o para llevar y toca un producto." />
          </div>
        ) : (
          <div className="mt-6 grid gap-4">
            <TicketGroup
              title="Para servir"
              empty="Nada para servir"
              lines={dineIn}
              onQty={changeQty}
            />
            <TicketGroup
              title="Para llevar"
              empty="Nada para llevar"
              lines={takeaway}
              onQty={changeQty}
            />
          </div>
        )}
      </div>
      <aside className="rounded-3xl border border-border bg-card p-5">
        <div className="grid gap-2">
          <div className="flex gap-2">
            <Button
              type="button"
              variant={discountKind === 'monto' ? 'default' : 'outline'}
              className="h-11 flex-1"
              onClick={() => setDiscountKind('monto')}
            >
              Descuento $
            </Button>
            <Button
              type="button"
              variant={discountKind === 'porcentaje' ? 'default' : 'outline'}
              className="h-11 flex-1"
              onClick={() => setDiscountKind('porcentaje')}
            >
              Descuento %
            </Button>
          </div>
          <Input
            className="h-11"
            inputMode="decimal"
            placeholder={discountKind === 'monto' ? '0.00' : '0'}
            value={discountValue}
            onChange={(event) => setDiscountValue(event.target.value)}
          />
          {discount > 0 ? (
            <Input
              className="h-11"
              value={discountReason}
              onChange={(event) => setDiscountReason(event.target.value)}
              placeholder="Motivo del descuento"
            />
          ) : null}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {payments.map(({ method, icon: Icon }) => (
            <Button
              key={method}
              type="button"
              variant={payment === method ? 'default' : 'outline'}
              className="h-auto min-h-14 w-full min-w-0 flex-col gap-1 whitespace-normal px-1 py-2 text-xs leading-tight"
              onClick={() => setPayment(method)}
            >
              <Icon />
              {paymentLabels[method]}
            </Button>
          ))}
        </div>
        <div className="mt-3 grid gap-1.5">
          <Label htmlFor="sale-note">Nota (opcional)</Label>
          <Textarea
            id="sale-note"
            className="min-h-20"
            maxLength={300}
            placeholder="Algo para recordar de esta venta"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <dl className="mt-4 grid gap-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatMoney(subtotal)}</dd></div>
          <div className="flex justify-between text-muted-foreground"><dt>Descuento</dt><dd>-{formatMoney(discount)}</dd></div>
          <div className="flex justify-between font-heading text-2xl"><dt>Total</dt><dd>{formatMoney(total)}</dd></div>
        </dl>
        <Button className="mt-4 h-14 w-full text-lg" disabled={lines.length === 0 || register.isPending} onClick={() => register.mutate()}>
          {register.isPending ? 'Registrando…' : 'Cobrar'}
        </Button>
      </aside>
    </div>
  )
}

function TicketGroup({
  title,
  empty,
  lines,
  onQty,
}: {
  title: string
  empty: string
  lines: Array<Line & { unit: number; total: number }>
  onQty: (key: string, delta: number) => void
}) {
  const count = lines.reduce((sum, line) => sum + line.quantity, 0)
  const amount = lines.reduce((sum, line) => sum + line.total, 0)
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
          {title} · {count}
        </h2>
        {count > 0 ? <p className="text-sm tabular-nums text-muted-foreground">{formatMoney(amount)}</p> : null}
      </div>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="grid gap-2">
          {lines.map((line) => (
            <div key={line.key} className="flex flex-wrap items-center gap-3 rounded-xl bg-muted/50 px-3 py-2">
              <div className="min-w-32 flex-1">
                <p className="font-medium">{line.name}{line.proteinName ? ` · ${line.proteinName}` : ''}</p>
                <p className="text-xs text-muted-foreground">{formatMoney(line.unit)} c/u</p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" className="size-11" size="icon" onClick={() => onQty(line.key, -1)}>
                  <Minus /><span className="sr-only">Quitar</span>
                </Button>
                <span className="w-8 text-center text-lg">{line.quantity}</span>
                <Button variant="outline" className="size-11" size="icon" onClick={() => onQty(line.key, 1)}>
                  <Plus /><span className="sr-only">Agregar</span>
                </Button>
              </div>
              <p className="w-20 text-right font-semibold">{formatMoney(line.total)}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
