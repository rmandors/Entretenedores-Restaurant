import { Navigate, Route, Routes } from 'react-router'
import { HomeRedirect, RequireAuth, RequireRole } from '@/auth/guards.tsx'
import { AppShell } from '@/components/layout/AppShell.tsx'
import { LoginPage } from '@/features/auth/LoginPage.tsx'
import { KitchenPage } from '@/features/kitchen/KitchenPage.tsx'
import { InventoryPage } from '@/features/inventory/InventoryPage.tsx'
import { KpisPage } from '@/features/kpis/KpisPage.tsx'
import { OrdersPage } from '@/features/orders/OrdersPage.tsx'
import { ReservationsPage } from '@/features/reservations/ReservationsPage.tsx'
import { PosPage } from '@/features/pos/PosPage.tsx'
import { SalesPage } from '@/features/sales/SalesPage.tsx'
import { SettingsPage } from '@/features/settings/SettingsPage.tsx'
import { UsersPage } from '@/features/users/UsersPage.tsx'

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<HomeRedirect />} />
          <Route element={<RequireRole roles={['cajero', 'admin']} />}>
            <Route path="/facturacion" element={<PosPage />} />
          </Route>
          <Route element={<RequireRole roles={['mesero', 'admin']} />}>
            <Route path="/reservas" element={<ReservationsPage />} />
            <Route path="/pedidos" element={<OrdersPage />} />
            <Route path="/cocina" element={<KitchenPage />} />
          </Route>
          <Route element={<RequireRole roles={['admin']} />}>
            <Route path="/ventas" element={<SalesPage />} />
            <Route path="/indicadores" element={<KpisPage />} />
            <Route path="/inventario" element={<InventoryPage />} />
            <Route path="/admin/configuracion" element={<SettingsPage />} />
            <Route path="/admin/usuarios" element={<UsersPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
