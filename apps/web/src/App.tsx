import { GlobalLoading } from '@/components/layout/GlobalLoading'
import { Toaster } from '@/components/ui/sonner'
import { AppRoutes } from '@/routes'

export default function App() {
  return (
    <>
      <AppRoutes />
      <GlobalLoading />
      <Toaster />
    </>
  )
}
