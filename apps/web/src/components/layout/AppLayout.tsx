import { Outlet } from 'react-router'
import { BasicLayout } from './BasicLayout'

export function AppLayout() {
  return (
    <BasicLayout>
      <Outlet />
    </BasicLayout>
  )
}
