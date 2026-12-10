import { GlobalLoading } from '@/components/layout/GlobalLoading'
import { AppRoutes } from '@/routes'

export default function App() {
  return (
    <>
      <AppRoutes />
      <GlobalLoading />
    </>
  )
}
