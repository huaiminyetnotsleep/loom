import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import { useGlobalLoading } from '@/stores/loading'
import { AuthBackground } from '@/components/auth/AuthBackground'
import { AuthForm } from '@/components/auth/AuthForm'
import { LoomIcon } from '@/components/layout/LoomIcon'
import { ThemeToggle } from '@/components/theme/ThemeToggle'
import { readRememberedPassword } from '@/lib/remembered-password'
import { loginWithRememberedPassword, shouldAttemptRememberedLogin } from '@/lib/remembered-login'
import { cn } from '@/lib/utils'
import { paths } from '@/routes/paths'

type LoginPhase = 'idle' | 'celebrating' | 'destroyed'

export default function LoginPage() {
  const { initialized, isSetup, authStateUnavailable, isAuthenticated, login } = useAuthStore()
  const navigate = useNavigate()
  // 组件是否仍挂载。StrictMode 的模拟卸载会把它置为 false，随后重新挂载的
  // effect 会再置回 true，因此不需要取消自动登录请求。
  const aliveRef = useRef(true)
  // 每个挂载只尝试一次自动登录；StrictMode 重跑 effect 时不会重复请求。
  const attemptedRef = useRef(false)
  // 保存的密码只在挂载时读一次，用于决定是否自动登录、失败后是否清除。
  const [savedPassword] = useState(readRememberedPassword)
  const [autoLoginFailure, setAutoLoginFailure] = useState<string | null>(null)
  /** 登录成功庆典：蛇吃掉品牌 icon 并爆炸之后才进入系统。 */
  const [phase, setPhase] = useState<LoginPhase>('idle')

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // 有保存的密码且会话已过期：先用它恢复会话，成功直接进入系统（跳过庆典），
  // 期间不渲染登录表单。失败后才把表单露出来并带上原因。
  const autoLoginPending =
    shouldAttemptRememberedLogin({
      initialized,
      isSetup,
      authStateUnavailable,
      isAuthenticated,
      savedPassword,
    }) && autoLoginFailure === null

  useEffect(() => {
    if (!autoLoginPending || savedPassword === null || attemptedRef.current) return
    attemptedRef.current = true
    void loginWithRememberedPassword(savedPassword, login).then((result) => {
      if (!aliveRef.current) return
      if (result.status === 'success') {
        navigate(paths.home, { replace: true })
        return
      }
      setAutoLoginFailure(result.message)
    })
  }, [autoLoginPending, savedPassword, login, navigate])

  // 认证状态未就绪或自动登录进行中，都由全局加载遮罩接管，不先渲染表单
  // （浏览器会误判为注册页）。
  useGlobalLoading(!initialized || autoLoginPending, { solid: true })

  const handleAuthSuccess = useCallback(() => setPhase('celebrating'), [])
  const handleIconDestroyed = useCallback(() => setPhase('destroyed'), [])
  const handleCelebrationDone = useCallback(
    () => navigate(paths.home, { replace: true }),
    [navigate],
  )

  if (!initialized || autoLoginPending) return null

  const mode = isSetup || (authStateUnavailable && savedPassword !== null) ? 'login' : 'setup'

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
          initialMessage={autoLoginFailure ?? undefined}
          onAuthSuccess={handleAuthSuccess}
          locked={phase !== 'idle'}
        />
      </main>
    </AuthBackground>
  )
}
