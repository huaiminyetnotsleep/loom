import { useAuthStore } from '@/stores/auth'
import { AuthForm } from '@/components/auth/AuthForm'

export default function LoginPage() {
  const { initialized, isSetup } = useAuthStore()

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <h1 className="mb-1 text-2xl font-semibold">Loom</h1>
      <p className="mb-6 text-sm text-muted-foreground">域名到期管理</p>
      <AuthForm mode={initialized && isSetup ? 'login' : 'setup'} />
    </main>
  )
}
