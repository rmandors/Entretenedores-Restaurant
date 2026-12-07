import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import type { CartLine, Product, Protein } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

export function OrderComposer({
  lines,
  onLinesChange,
  products,
  proteins,
  leftover,
  enforceStock = true,
}: {
  lines: CartLine[]
  onLinesChange: (update: CartLine[] | ((current: CartLine[]) => CartLine[])) => void
  products: Product[]
  proteins: Protein[]
  leftover: (proteinId: string, current?: CartLine[]) => number
  enforceStock?: boolean
}) {
  const [draftProduct, setDraftProduct] = useState<string | null>(null)
  const [draftProtein, setDraftProtein] = useState<string | null>(null)
  const [draftTakeaway, setDraftTakeaway] = useState(false)
  const dineIn = lines.filter((line) => !line.isTakeaway)
  const takeaway = lines.filter((line) => line.isTakeaway)
  const dineInQty = dineIn.reduce((sum, line) => sum + line.quantity, 0)
  const takeawayQty = takeaway.reduce((sum, line) => sum + line.quantity, 0)

  function bumpLine(product: Product, proteinId: string | null, proteinName: string | null) {
    if (enforceStock && product.requires_protein && proteinId && leftover(proteinId) <= 0) {
      toast.error('Agotado')
      return
    }
    onLinesChange((current) => {
      const existing = current.find((line) => (
        line.productId === product.id
        && line.proteinId === proteinId
        && line.isTakeaway === draftTakeaway
      ))
      if (existing) {
        if (enforceStock && proteinId && leftover(proteinId, current) <= 0) {
          toast.error('Agotado')
          return current
        }
        return current.map((line) => line.key === existing.key ? { ...line, quantity: line.quantity + 1 } : line)
      }
      return [
        ...current,
        {
          key: crypto.randomUUID(),
          productId: product.id,
          productName: product.name,
          proteinId,
          proteinName,
          quantity: 1,
          isTakeaway: draftTakeaway,
          notes: '',
          requiresProtein: product.requires_protein,
        },
      ]
    })
  }

  function onProduct(product: Product) {
    setDraftProduct(product.id)
    setDraftProtein(null)
    if (!product.requires_protein) bumpLine(product, null, null)
  }

  function onProtein(protein: Protein) {
    setDraftProtein(protein.id)
    const product = products.find((item) => item.id === draftProduct)
    if (!product?.requires_protein) {
      toast.error('Elige completo, medio, fuerte o porción')
      return
    }
    bumpLine(product, protein.id, protein.name)
  }

  function changeQty(key: string, delta: number) {
    onLinesChange((current) => current.flatMap((line) => {
      if (line.key !== key) return [line]
      const next = line.quantity + delta
      if (next <= 0) return []
      if (enforceStock && delta > 0 && line.proteinId && leftover(line.proteinId, current) <= 0) {
        toast.error('Agotado')
        return [line]
      }
      return [{ ...line, quantity: next }]
    }))
  }

  return (
    <div>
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
        {products.map((product) => (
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
      {proteins.length > 0 ? (
        <div className="mt-3">
          <p className="mb-2 text-sm text-muted-foreground">Proteína (completo, medio, fuerte y porción)</p>
          <div className="flex flex-wrap gap-2">
            {proteins.map((protein) => {
              const remaining = leftover(protein.id)
              const gone = enforceStock && remaining <= 0
              return (
                <Button
                  key={protein.id}
                  className="h-12"
                  disabled={gone}
                  variant={draftProtein === protein.id ? 'default' : 'outline'}
                  onClick={() => onProtein(protein)}
                >
                  {protein.name} {gone ? '(Agotado)' : `(${remaining})`}
                </Button>
              )
            })}
          </div>
        </div>
      ) : null}
      {lines.length === 0 ? (
        <div className="mt-6">
          <EmptyState title="Pedido vacío" detail="Elige para servir o para llevar y toca un producto." />
        </div>
      ) : (
        <div className="mt-6 grid gap-4">
          <TicketGroup title="Para servir" empty="Nada para servir" lines={dineIn} onQty={changeQty} />
          <TicketGroup title="Para llevar" empty="Nada para llevar" lines={takeaway} onQty={changeQty} />
        </div>
      )}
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
  lines: CartLine[]
  onQty: (key: string, delta: number) => void
}) {
  const count = lines.reduce((sum, line) => sum + line.quantity, 0)
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-3 text-sm font-medium tracking-wide text-muted-foreground uppercase">
        {title} · {count}
      </h2>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="grid gap-2">
          {lines.map((line) => (
            <div key={line.key} className="flex flex-wrap items-center gap-3 rounded-xl bg-muted/50 px-3 py-2">
              <div className="min-w-32 flex-1">
                <p className="font-medium">{line.productName}{line.proteinName ? ` · ${line.proteinName}` : ''}</p>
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
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
