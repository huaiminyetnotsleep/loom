import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import LoginPage from '@/pages/LoginPage'
import DomainsPage from '@/pages/DomainsPage'
import { paths } from './paths'

function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated, initialized } = useAuthStore()
  if (!initialized) return <p className="p-8 text-muted-foreground">加载中…</p>
  if (!isAuthenticated) return <Navigate to={paths.login} replace />
  return children
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path={paths.login} element={<LoginPage />} />
      <Route
        path={paths.home}
        element={
          <RequireAuth>
            <DomainsPage />
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to={paths.home} replace />} />
    </Routes>
  )
}
