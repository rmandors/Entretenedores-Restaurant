import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { supabase } from '@/lib/supabase.ts'

export function OfflineGate() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [realtimeOk, setRealtimeOk] = useState(true)

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    const channel = supabase.channel('connection-watch')
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setRealtimeOk(status === 'SUBSCRIBED')
      }
    })
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      void supabase.removeChannel(channel)
    }
  }, [])

  if (online && realtimeOk) return null

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-background/95 p-6">
      <div className="max-w-md rounded-3xl border border-destructive/40 bg-card p-8 text-center">
        <WifiOff className="mx-auto size-12 text-destructive" aria-hidden="true" />
        <h2 className="font-heading mt-4 text-3xl">Sin conexión</h2>
        <p className="mt-3 text-lg text-muted-foreground">
          La app solo funciona en línea. Revisa el internet y espera a que vuelva para seguir cobrando o tomando pedidos.
        </p>
      </div>
    </div>
  )
}
