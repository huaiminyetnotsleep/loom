import { useAuthStore } from '@/stores/auth'
import { AuthForm } from '@/components/auth/AuthForm'
import { LoomIcon } from '@/components/layout/LoomIcon'

export default function LoginPage() {
  const { initialized, isSetup } = useAuthStore()

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <div className="mb-6 flex items-center gap-3">
        <LoomIcon className="size-10 shadow-sm" />
        <div>
          <h1 className="text-xl font-semibold leading-tight tracking-tight">Loom</h1>
          <p className="text-sm text-muted-foreground">域名到期管理</p>
        </div>
      </div>
      <AuthForm mode={initialized && isSetup ? 'login' : 'setup'} />
    </main>
  )
}
