import { Navigate, Outlet } from 'react-router'
import { FullScreenLoader } from '@/components/feedback.tsx'
import type { AppRole } from '@/lib/types.ts'
import { useAuth } from '@/auth/AuthProvider.tsx'

function homeFor(role: AppRole) {
  if (role === 'mesero') return '/pedidos'
  return '/facturacion'
}

export function RequireAuth() {
  const { session, profile, loading, configured } = useAuth()
  if (!configured) return <Navigate to="/login" replace />
  if (loading) return <FullScreenLoader />
  if (!session || !profile) return <Navigate to="/login" replace />
  return <Outlet />
}

export function RequireRole({ roles }: { roles: AppRole[] }) {
  const { profile, loading } = useAuth()
  if (loading) return <FullScreenLoader />
  if (!profile) return <Navigate to="/login" replace />
  if (!roles.includes(profile.role)) return <Navigate to={homeFor(profile.role)} replace />
  return <Outlet />
}

export function HomeRedirect() {
  const { profile, loading } = useAuth()
  if (loading || !profile) return <FullScreenLoader />
  return <Navigate to={homeFor(profile.role)} replace />
}
