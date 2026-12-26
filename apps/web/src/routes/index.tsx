import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import { useGlobalLoading } from '@/stores/loading'
import { AppLayout } from '@/components/layout/AppLayout'
import LoginPage from '@/pages/LoginPage'
import DomainsPage from '@/pages/DomainsPage'
import SitesPage from '@/pages/SitesPage'
import AccountsPage from '@/pages/AccountsPage'
import OperationLogsPage from '@/pages/OperationLogsPage'
import NotificationsPage from '@/pages/NotificationsPage'
import { paths } from './paths'

function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated, initialized } = useAuthStore()
  useGlobalLoading(!initialized, { solid: true })
  if (!initialized) return null
  if (!isAuthenticated) return <Navigate to={paths.login} replace />
  return children
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path={paths.login} element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route path={paths.home} element={<DomainsPage />} />
        <Route path={paths.sites} element={<SitesPage />} />
        <Route path={paths.accounts} element={<AccountsPage />} />
        <Route path={paths.operationLogs} element={<OperationLogsPage />} />
        <Route path={paths.notifications} element={<NotificationsPage />} />
      </Route>
      <Route path="*" element={<Navigate to={paths.home} replace />} />
    </Routes>
  )
}
