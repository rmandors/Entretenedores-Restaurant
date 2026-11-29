import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import {
  CalendarClock,
  ChartColumn,
  ChefHat,
  ClipboardList,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  Settings,
  SlidersHorizontal,
  Users,
  UtensilsCrossed,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider.tsx'
import { BrandMark } from '@/components/brand.tsx'
import { OfflineGate } from '@/components/OfflineGate.tsx'
import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet.tsx'
import { roleLabels } from '@/lib/labels.ts'
import { viewRoleLabels, viewRoles } from '@/lib/owner.ts'
import type { AppRole } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const links: { to: string; label: string; icon: LucideIcon; roles: AppRole[] }[] = [
  { to: '/facturacion', label: 'Facturación', icon: UtensilsCrossed, roles: ['cajero', 'admin'] },
  { to: '/reservas', label: 'Reservas', icon: CalendarClock, roles: ['mesero', 'admin'] },
  { to: '/pedidos', label: 'Pedidos', icon: ClipboardList, roles: ['mesero', 'admin'] },
  { to: '/cocina', label: 'Cocina', icon: ChefHat, roles: ['mesero', 'admin'] },
  { to: '/ventas', label: 'Ventas', icon: ReceiptText, roles: ['admin'] },
  { to: '/indicadores', label: 'Indicadores', icon: ChartColumn, roles: ['admin'] },
  { to: '/inventario', label: 'Inventario', icon: Package, roles: ['admin'] },
  { to: '/admin/configuracion', label: 'Configuración', icon: SlidersHorizontal, roles: ['admin'] },
  { to: '/admin/usuarios', label: 'Usuarios', icon: Users, roles: ['admin'] },
]

function ViewMenu({
  role,
  variant,
  onChange,
}: {
  role: AppRole
  variant: 'text' | 'badge'
  onChange: (role: AppRole) => void
}) {
  const label = viewRoleLabels[role]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'cursor-pointer border-0 bg-transparent p-0 outline-none',
          variant === 'text'
            ? 'inline-flex items-center gap-1 text-xs text-muted-foreground'
            : 'sm:hidden',
        )}
        aria-label="Cambiar vista"
      >
        {variant === 'text' ? (
          <>
            <Settings className="size-3.5" aria-hidden="true" />
            {label}
          </>
        ) : (
          <Badge variant="secondary">
            <Settings className="size-3.5" aria-hidden="true" />
            {label}
          </Badge>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {viewRoles.filter((item) => item !== role).map((item) => (
          <DropdownMenuItem key={item} onSelect={() => onChange(item)}>
            {viewRoleLabels[item]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NavItems({ items, onNavigate }: { items: typeof links; onNavigate?: () => void }) {
  return (
    <nav className="grid gap-2">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex min-h-12 items-center gap-3 rounded-xl px-3 text-base font-medium transition-colors',
              isActive
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )
          }
        >
          <item.icon className="size-5" />
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}

export function AppShell() {
  const { profile, canSwitchView, setViewRole, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const visible = links.filter((item) => profile && item.roles.includes(profile.role))

  function changeView(role: AppRole) {
    setViewRole(role)
    const current = links.find((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`))
    if (current && !current.roles.includes(role)) {
      navigate(role === 'mesero' ? '/pedidos' : '/facturacion')
    }
  }

  return (
    <div className="flex min-h-svh flex-col">
      <OfflineGate />
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur">
        <div className="flex h-16 w-full items-center gap-3 px-4 md:px-5">
          <Button variant="ghost" size="icon" className="size-12 md:hidden" onClick={() => setOpen(true)}>
            <Menu />
            <span className="sr-only">Abrir menú</span>
          </Button>
          <button type="button" className="flex min-h-12 items-center gap-2" onClick={() => navigate(profile?.role === 'mesero' ? '/pedidos' : '/facturacion')}>
            <BrandMark className="size-9" />
            <span className="font-heading text-xl leading-none">Entretenedores</span>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden text-right sm:block">
              <p className="text-base font-medium leading-tight">{profile?.full_name}</p>
              {canSwitchView && profile ? (
                <ViewMenu role={profile.role} variant="text" onChange={changeView} />
              ) : (
                <p className="text-sm text-muted-foreground">{profile ? roleLabels[profile.role] : ''}</p>
              )}
            </div>
            {canSwitchView && profile ? (
              <ViewMenu role={profile.role} variant="badge" onChange={changeView} />
            ) : (
              <Badge variant="secondary" className="sm:hidden">
                {profile ? roleLabels[profile.role] : ''}
              </Badge>
            )}
            <Button
              variant="outline"
              size="icon-lg"
              onClick={() => void signOut()}
              aria-label="Cerrar sesión"
            >
              <LogOut />
            </Button>
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="sticky top-16 hidden h-[calc(100svh-4rem)] w-64 shrink-0 overflow-y-auto border-r border-border/80 px-4 py-5 md:block">
          <NavItems items={visible} />
        </aside>
        <main className="min-w-0 flex-1 px-4 py-5 md:px-6 md:py-6">
          <Outlet />
        </main>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-80">
          <SheetHeader>
            <SheetTitle className="font-heading text-xl">Entretenedores</SheetTitle>
          </SheetHeader>
          <NavItems items={visible} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  )
}
