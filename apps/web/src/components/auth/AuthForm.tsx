import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { readRememberedPassword } from '@/lib/remembered-password'
import { Checkbox } from '@/components/ui/checkbox'
import { useAuthStore } from '@/stores/auth'
import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { AUTH_USERNAME, readSubmittedValues } from './auth-form'
import type { AuthFormValues } from './auth-form'
import { PasswordInput } from './PasswordInput'

type RevealedField = 'password' | 'confirm' | 'setupToken'

const HIDDEN: Record<RevealedField, boolean> = {
  password: false,
  confirm: false,
  setupToken: false,
}

export function AuthForm({
  mode,
  onAuthSuccess,
  locked = false,
  initialMessage,
}: {
  mode: 'setup' | 'login'
  onAuthSuccess: () => void
  /** 登录成功庆典进行中：保持禁用，避免重挂载后的新实例重新可提交。 */
  locked?: boolean
  initialMessage?: string
}) {
  const login = useAuthStore((state) => state.login)
  const setup = useAuthStore((state) => state.setup)
  // 密码类输入框保持非受控：浏览器自动填充不触发 onChange，受控 value 会在
  // 后续重渲染（如点「显示密码」）时把已填充的内容清空。提交值只从 FormData 读取。
  const [revealed, setRevealed] = useState<Record<RevealedField, boolean>>(HIDDEN)
  // 只在挂载时读一次：登录模式回填上次勾选「记住密码」保存的值，初始化模式不回填。
  const [savedPassword] = useState(() => (mode === 'login' ? readRememberedPassword() : null))
  const [remember, setRemember] = useState(savedPassword !== null)
  const [message, setMessage] = useState<string | null>(initialMessage ?? null)

  const mutation = useMutation({
    mutationFn: async (values: AuthFormValues) =>
      mode === 'login'
        ? login(values.password, remember)
        : setup(values.setupToken, values.password, remember),
    onSuccess: () => onAuthSuccess(),
    onError: (error: unknown) => {
      setMessage(describeApiError(error, API_ERROR_TEXT, '操作失败'))
    },
  })

  // 庆典态：成功回调已触发、蛇正在吃 icon 并等待跳转，此时禁止重复提交
  const entering = mutation.isSuccess
  const busy = mutation.isPending || entering || locked

  const setRevealedField = (field: RevealedField) => (next: boolean) =>
    setRevealed((prev) => ({ ...prev, [field]: next }))

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setMessage(null)
    // 浏览器自动填充可能不触发 onChange，校验与提交都以真实 DOM 值为准。
    // 初始化令牌的必填由原生 required 校验负责，空值不会走到这里。
    const values = readSubmittedValues(new FormData(event.currentTarget))
    if (mode === 'setup' && values.password !== values.confirm) {
      setMessage('两次输入的密码不一致')
      return
    }
    // 提交瞬间恢复为 password 类型，避免个别浏览器因明文显示而跳过保存/更新密码提示。
    setRevealed(HIDDEN)
    mutation.mutate(values)
  }

  const actionLabel = mode === 'login' ? '登录' : '设置密码并进入'

  return (
    <Card className="w-full rounded-2xl border-border/75 bg-card/85 shadow-lg shadow-black/[0.04] backdrop-blur-xl dark:bg-card/80 dark:shadow-black/30">
      <CardHeader>
        <CardTitle>{mode === 'login' ? '登录 Loom' : '设置管理员密码'}</CardTitle>
        <CardDescription>
          {mode === 'login'
            ? '输入密码以管理你的域名'
            : '首次使用，请填入部署时配置的初始化令牌，并设置管理员密码（至少 12 个字符）'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          {/* 供浏览器/密码管理器识别的固定用户名：只能用 sr-only 隐藏，
              type="hidden" 或 display:none 会被密码管理器忽略。
              这里有意用原生 input 而非 components/ui 的 Input：后者的
              h-8/w-full 基础样式会与 sr-only 的宽高冲突。 */}
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={AUTH_USERNAME}
            readOnly
            tabIndex={-1}
            inert
            className="sr-only"
          />
          {mode === 'setup' && (
            <div className="space-y-1.5">
              <Label htmlFor="setup-token">初始化令牌</Label>
              <PasswordInput
                id="setup-token"
                name="setupToken"
                autoComplete="off"
                required
                revealed={revealed.setupToken}
                onRevealedChange={setRevealedField('setupToken')}
                label="初始化令牌"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="password">密码</Label>
            <PasswordInput
              id="password"
              name="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              autoFocus
              defaultValue={savedPassword ?? undefined}
              revealed={revealed.password}
              onRevealedChange={setRevealedField('password')}
              label="密码"
            />
          </div>
          {mode === 'setup' && (
            <div className="space-y-1.5">
              <Label htmlFor="confirm">确认密码</Label>
              <PasswordInput
                id="confirm"
                name="confirmPassword"
                autoComplete="new-password"
                required
                revealed={revealed.confirm}
                onRevealedChange={setRevealedField('confirm')}
                label="确认密码"
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Checkbox
                id="remember-password"
                checked={remember}
                onCheckedChange={(checked) => setRemember(checked === true)}
              />
              <Label htmlFor="remember-password">记住密码</Label>
            </div>
            {remember && (
              <p className="text-xs text-muted-foreground">
                密码会保存在此浏览器的本地存储中，请只在可信设备上使用。
              </p>
            )}
          </div>
          {message && <p className="text-sm text-destructive">{message}</p>}
          <Button type="submit" className="w-full" disabled={busy}>
            {entering || locked ? '进入中…' : mutation.isPending ? '提交中…' : actionLabel}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
