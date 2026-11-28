import type { AppRole } from '@/lib/types.ts'

export const protectedEmail = (import.meta.env.VITE_OWNER_EMAIL ?? 'raymond-admin@entretenedores.com')
  .trim()
  .toLowerCase()

export const viewRoleLabels: Record<AppRole, string> = {
  cajero: 'Cajero',
  mesero: 'Mesero',
  admin: 'Administrador',
}

export const viewRoles = Object.keys(viewRoleLabels) as AppRole[]

const viewRoleKey = 'entretenedores-view-role'

export function isProtectedAccount(email: string | null | undefined) {
  return email?.trim().toLowerCase() === protectedEmail
}

export function canSwitchViews(account: { role: AppRole; email: string } | null) {
  return Boolean(account && (account.role === 'admin' || isProtectedAccount(account.email)))
}

export function readStoredViewRole(): AppRole | null {
  const stored = localStorage.getItem(viewRoleKey)
  if (stored === 'cajero' || stored === 'mesero' || stored === 'admin') return stored
  return null
}

export function storeViewRole(role: AppRole) {
  localStorage.setItem(viewRoleKey, role)
}
