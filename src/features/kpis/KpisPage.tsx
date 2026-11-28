import { useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { PageHeader } from '@/components/feedback.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { addDays, asNumber, errorMessage, formatDay, formatMoney, todayISO } from '@/lib/format.ts'
import { paymentLabels } from '@/lib/labels.ts'
import { rpc } from '@/lib/rpc.ts'
import type { Kpis, PaymentMethod } from '@/lib/types.ts'

const axis = 'oklch(0.78 0.03 80)'
const grid = 'oklch(0.85 0.06 80 / 14%)'
const gold = 'oklch(0.84 0.08 85)'
const wine = 'oklch(0.55 0.12 20)'

const tooltipStyle = {
  contentStyle: {
    background: 'oklch(0.24 0.035 22)',
    border: '1px solid oklch(0.85 0.06 80 / 18%)',
    borderRadius: 12,
    fontSize: 13,
  },
  labelStyle: { color: 'oklch(0.96 0.02 90)', fontWeight: 600 },
  itemStyle: { color: 'oklch(0.78 0.03 80)' },
} as const

const LUNCH_START_MIN = 11 * 60 + 30
const LUNCH_END_MIN = 15 * 60 + 30
const LUNCH_TICKS = ['11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30']

function clockLabel(minuteOfDay: number) {
  const hour = Math.floor(minuteOfDay / 60)
  const minute = minuteOfDay % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function fillPeakMinutes(rows: Kpis['by_hour']) {
  const byMinute = new Map(rows.map((row) => [row.minute ?? row.hour * 60, row]))
  const filled = []
  for (let minute = LUNCH_START_MIN; minute <= LUNCH_END_MIN; minute += 5) {
    const row = byMinute.get(minute)
    filled.push({
      hour: Math.floor(minute / 60),
      minute,
      label: clockLabel(minute),
      sales_count: row?.sales_count ?? 0,
      revenue: row?.revenue ?? 0,
    })
  }
  return filled
}

function parseKpis(data: unknown): Kpis {
  const row = data as Kpis
  return {
    sales_count: asNumber(row.sales_count),
    revenue: asNumber(row.revenue),
    discounts: asNumber(row.discounts),
    avg_ticket: asNumber(row.avg_ticket),
    by_product: (row.by_product ?? []).map((item) => ({ ...item, quantity: asNumber(item.quantity), revenue: asNumber(item.revenue) })),
    by_day: (row.by_day ?? []).map((item) => ({ ...item, revenue: asNumber(item.revenue), sales_count: asNumber(item.sales_count) })),
    by_hour: (row.by_hour ?? []).map((item) => ({
      ...item,
      hour: asNumber(item.hour),
      minute: asNumber(item.minute),
      sales_count: asNumber(item.sales_count),
      revenue: asNumber(item.revenue),
    })),
    by_payment: (row.by_payment ?? []).map((item) => ({ ...item, revenue: asNumber(item.revenue), sales_count: asNumber(item.sales_count) })),
    takeaway_share: {
      takeaway_qty: asNumber(row.takeaway_share?.takeaway_qty),
      dine_in_qty: asNumber(row.takeaway_share?.dine_in_qty),
    },
    protein_usage: (row.protein_usage ?? []).map((item) => ({ ...item, quantity: asNumber(item.quantity) })),
    avg_prep_minutes: asNumber(row.avg_prep_minutes),
    by_user: (row.by_user ?? []).map((item) => ({ ...item, revenue: asNumber(item.revenue), sales_count: asNumber(item.sales_count) })),
    compare: {
      sold_qty: asNumber(row.compare?.sold_qty),
      ordered_qty: asNumber(row.compare?.ordered_qty),
    },
  }
}

type RangePreset = 'hoy' | 'semana' | 'mes' | 'rango'

export function KpisPage() {
  const today = todayISO()
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [preset, setPreset] = useState<RangePreset>('hoy')

  const kpisQuery = useQuery({
    queryKey: ['kpis', from, to],
    queryFn: async () => parseKpis(await rpc('get_kpis', { p_from: from, p_to: to })),
  })

  const data = kpisQuery.data
  const takeaway = data?.takeaway_share.takeaway_qty ?? 0
  const dineIn = data?.takeaway_share.dine_in_qty ?? 0
  const takeawayTotal = takeaway + dineIn
  const takeawayPct = takeawayTotal === 0 ? 0 : Math.round((100 * takeaway) / takeawayTotal)
  const days = (data?.by_day ?? []).map((row) => ({ ...row, label: formatDay(row.day) }))
  const peak = fillPeakMinutes(data?.by_hour ?? [])
  const paymentMax = Math.max(0, ...(data?.by_payment ?? []).map((row) => row.revenue))
  const proteinMax = Math.max(0, ...(data?.protein_usage ?? []).map((row) => row.quantity))

  return (
    <div>
      <PageHeader title="Indicadores" description="Ventas completadas del rango. Pedidos y caja no están vinculados." />
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex rounded-xl bg-secondary p-1">
          <Button
            type="button"
            variant={preset === 'hoy' ? 'default' : 'ghost'}
            className="h-11 px-5"
            onClick={() => { setPreset('hoy'); setFrom(today); setTo(today) }}
          >
            Hoy
          </Button>
          <Button
            type="button"
            variant={preset === 'semana' ? 'default' : 'ghost'}
            className="h-11 px-5"
            onClick={() => { setPreset('semana'); setFrom(addDays(today, -6)); setTo(today) }}
          >
            7 días
          </Button>
          <Button
            type="button"
            variant={preset === 'mes' ? 'default' : 'ghost'}
            className="h-11 px-5"
            onClick={() => { setPreset('mes'); setFrom(addDays(today, -29)); setTo(today) }}
          >
            30 días
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44">
            <Label htmlFor="kpi-from">Desde</Label>
            <Input
              id="kpi-from"
              className="h-11"
              type="date"
              value={from}
              onChange={(event) => { setPreset('rango'); setFrom(event.target.value) }}
            />
          </div>
          <div className="w-44">
            <Label htmlFor="kpi-to">Hasta</Label>
            <Input
              id="kpi-to"
              className="h-11"
              type="date"
              value={to}
              onChange={(event) => { setPreset('rango'); setTo(event.target.value) }}
            />
          </div>
        </div>
      </div>
      {kpisQuery.isError ? <p className="mb-4 text-sm text-destructive">{errorMessage(kpisQuery.error)}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Ventas" value={formatMoney(data?.revenue ?? 0)} hint={`${data?.sales_count ?? 0} tickets`} />
        <Stat label="Ticket promedio" value={formatMoney(data?.avg_ticket ?? 0)} />
        <Stat label="Descuentos" value={formatMoney(data?.discounts ?? 0)} />
        <Stat label="Para llevar" value={`${takeawayPct}%`} hint={`${takeaway} llevar · ${dineIn} mesa`} />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Stat label="Prep. promedio" value={`${Math.round(data?.avg_prep_minutes ?? 0)} min`} compact />
        <Stat label="Ítems en caja" value={String(data?.compare.sold_qty ?? 0)} compact />
        <Stat label="Ítems pedidos" value={String(data?.compare.ordered_qty ?? 0)} compact />
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-5">
        <ChartCard title="Por día" className="xl:col-span-3">
          {days.length === 0 ? <EmptyChart /> : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={days}>
                  <CartesianGrid stroke={grid} vertical={false} />
                  <XAxis dataKey="label" stroke={axis} fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke={axis} fontSize={12} tickLine={false} axisLine={false} width={48} />
                  <Tooltip formatter={(value) => formatMoney(asNumber(value))} {...tooltipStyle} />
                  <Line type="monotone" dataKey="revenue" name="Ventas" stroke={gold} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
        <ChartCard title="Hora pico" className="xl:col-span-2">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={peak}>
                <CartesianGrid stroke={grid} vertical={false} />
                <XAxis dataKey="label" ticks={LUNCH_TICKS} stroke={axis} fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke={axis} fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} width={32} />
                <Tooltip formatter={(value) => [`${asNumber(value)} ventas`, 'Hora']} {...tooltipStyle} />
                <Line type="monotone" dataKey="sales_count" name="Ventas" stroke={wine} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard title="Por producto">
          {(data?.by_product ?? []).length === 0 ? <EmptyChart /> : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.by_product ?? []} layout="vertical" margin={{ left: 8, right: 8 }}>
                  <CartesianGrid stroke={grid} horizontal={false} />
                  <XAxis type="number" stroke={axis} fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} />
                  <YAxis type="category" dataKey="name" stroke={axis} fontSize={12} tickLine={false} axisLine={false} width={110} />
                  <Tooltip formatter={(value) => [`${asNumber(value)} u`, 'Cantidad']} {...tooltipStyle} />
                  <Bar dataKey="quantity" name="Cantidad" fill={gold} radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
        <ChartCard title="Método de pago">
          {(data?.by_payment ?? []).length === 0 ? <EmptyChart /> : (
            <ul className="grid gap-4">
              {(data?.by_payment ?? []).map((row) => (
                <ShareRow
                  key={row.method}
                  label={paymentLabels[row.method as PaymentMethod] ?? row.method}
                  value={`${formatMoney(row.revenue)} · ${row.sales_count}`}
                  share={paymentMax === 0 ? 0 : (row.revenue / paymentMax) * 100}
                />
              ))}
            </ul>
          )}
        </ChartCard>
        <ChartCard title="Proteínas">
          {(data?.protein_usage ?? []).length === 0 ? <EmptyChart /> : (
            <ul className="grid gap-4">
              {(data?.protein_usage ?? []).map((row) => (
                <ShareRow
                  key={row.name}
                  label={row.name}
                  value={`${row.quantity} u`}
                  share={proteinMax === 0 ? 0 : (row.quantity / proteinMax) * 100}
                />
              ))}
            </ul>
          )}
        </ChartCard>
        <ChartCard title="Por usuario">
          {(data?.by_user ?? []).length === 0 ? <EmptyChart /> : (
            <ul>
              {(data?.by_user ?? []).map((row) => (
                <li key={row.name} className="flex items-center justify-between gap-3 border-t border-border py-2.5 text-sm first:border-t-0 first:pt-0">
                  <span>{row.name}</span>
                  <span className="tabular-nums text-muted-foreground">{formatMoney(row.revenue)} · {row.sales_count}</span>
                </li>
              ))}
            </ul>
          )}
        </ChartCard>
      </div>
    </div>
  )
}

function Stat({ label, value, hint, compact }: { label: string; value: string; hint?: string; compact?: boolean }) {
  return (
    <article className="rounded-2xl border border-border bg-card px-4 py-3.5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`font-heading mt-1 tabular-nums ${compact ? 'text-2xl' : 'text-3xl'}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </article>
  )
}

function ChartCard({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-border bg-card p-4 ${className ?? ''}`}>
      <h2 className="mb-3 text-sm font-medium tracking-wide text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  )
}

function ShareRow({ label, value, share }: { label: string; value: string; share: number }) {
  return (
    <li className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, share))}%` }} />
      </div>
    </li>
  )
}

function EmptyChart() {
  return <p className="py-10 text-center text-sm text-muted-foreground">Sin datos en este rango.</p>
}
