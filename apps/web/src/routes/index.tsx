import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import { useGlobalLoading } from '@/stores/loading'
import { AppLayout } from '@/components/layout/AppLayout'
import { SystemSettingsGate } from '@/components/system-settings/SystemSettingsGate'
import LoginPage from '@/pages/LoginPage'
import DomainsPage from '@/pages/DomainsPage'
import SitesPage from '@/pages/SitesPage'
import AccountsPage from '@/pages/AccountsPage'
import OperationLogsPage from '@/pages/OperationLogsPage'
import TaskLogsPage from '@/pages/TaskLogsPage'
import NotificationsPage from '@/pages/NotificationsPage'
import SystemSettingsPage from '@/pages/SystemSettingsPage'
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
            <SystemSettingsGate>
              <AppLayout />
            </SystemSettingsGate>
          </RequireAuth>
        }
      >
        <Route path={paths.home} element={<DomainsPage />} />
        <Route path={paths.sites} element={<SitesPage />} />
        <Route path={paths.accounts} element={<AccountsPage />} />
        <Route path={paths.operationLogs} element={<OperationLogsPage />} />
        <Route path={paths.taskLogs} element={<TaskLogsPage />} />
        <Route path={paths.notifications} element={<NotificationsPage />} />
        <Route path={paths.systemSettings} element={<SystemSettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to={paths.home} replace />} />
    </Routes>
  )
}
