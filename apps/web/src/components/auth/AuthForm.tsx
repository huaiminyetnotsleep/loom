import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useAuthStore } from '@/stores/auth'
import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function AuthForm({
  mode,
  onAuthSuccess,
}: {
  mode: 'setup' | 'login'
  onAuthSuccess: () => void
}) {
  const login = useAuthStore((state) => state.login)
  const setup = useAuthStore((state) => state.setup)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [setupToken, setSetupToken] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async () => (mode === 'login' ? login(password) : setup(setupToken, password)),
    onSuccess: () => onAuthSuccess(),
    onError: (error: unknown) => {
      setMessage(describeApiError(error, API_ERROR_TEXT, '操作失败'))
    },
  })

  // 庆典态：成功回调已触发、蛇正在吃 icon 并等待跳转，此时禁止重复提交
  const entering = mutation.isSuccess

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (mutation.isPending || entering) return
    setMessage(null)
    if (mode === 'setup' && !setupToken) {
      setMessage('请填写初始化令牌')
      return
    }
    if (mode === 'setup' && password !== confirm) {
      setMessage('两次输入的密码不一致')
      return
    }
    mutation.mutate()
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
          {mode === 'setup' && (
            <div className="space-y-1.5">
              <Label htmlFor="setup-token">初始化令牌</Label>
              <Input
                id="setup-token"
                type="password"
                value={setupToken}
                onChange={(event) => setSetupToken(event.target.value)}
                required
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="password">密码</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              autoFocus
            />
          </div>
          {mode === 'setup' && (
            <div className="space-y-1.5">
              <Label htmlFor="confirm">确认密码</Label>
              <Input
                id="confirm"
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                required
              />
            </div>
          )}
          {message && <p className="text-sm text-destructive">{message}</p>}
          <Button type="submit" className="w-full" disabled={mutation.isPending || entering}>
            {entering ? '进入中…' : mutation.isPending ? '提交中…' : actionLabel}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
