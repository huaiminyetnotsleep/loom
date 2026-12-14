import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import { useGlobalLoading } from '@/stores/loading'
import { AuthBackground } from '@/components/auth/AuthBackground'
import { AuthForm } from '@/components/auth/AuthForm'
import { LoomIcon } from '@/components/layout/LoomIcon'
import { ThemeToggle } from '@/components/theme/ThemeToggle'
import { cn } from '@/lib/utils'
import { paths } from '@/routes/paths'

type LoginPhase = 'idle' | 'celebrating' | 'destroyed'

export default function LoginPage() {
  const { initialized, isSetup } = useAuthStore()
  const navigate = useNavigate()
  // 认证状态未就绪时由全局加载遮罩接管，不先渲染表单（浏览器会误判为注册页）。
  useGlobalLoading(!initialized, { solid: true })
  /** 登录成功庆典：蛇吃掉品牌 icon 并爆炸之后才进入系统。 */
  const [phase, setPhase] = useState<LoginPhase>('idle')
  const handleAuthSuccess = useCallback(() => setPhase('celebrating'), [])
  const handleIconDestroyed = useCallback(() => setPhase('destroyed'), [])
  const handleCelebrationDone = useCallback(
    () => navigate(paths.home, { replace: true }),
    [navigate],
  )

  if (!initialized) return null

  const mode = isSetup ? 'login' : 'setup'

  return (
    <AuthBackground
      topRight={<ThemeToggle />}
      celebrate={phase !== 'idle'}
      onIconDestroyed={handleIconDestroyed}
      onCelebrationDone={handleCelebrationDone}
    >
      <main className="relative z-10 flex w-full flex-col gap-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div
            data-login-brand-icon
            className={cn(
              'transition-all duration-300',
              phase === 'destroyed' && 'scale-0 opacity-0',
            )}
          >
            <LoomIcon className="size-12" />
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold tracking-tight">Loom</h1>
            <p className="text-sm text-muted-foreground">域名到期管理</p>
          </div>
        </div>
        <AuthForm
          key={mode}
          mode={mode}
          onAuthSuccess={handleAuthSuccess}
          locked={phase !== 'idle'}
        />
      </main>
    </AuthBackground>
  )
}
