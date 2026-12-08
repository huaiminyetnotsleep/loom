import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useMutation } from '@tanstack/react-query'
import { useAuthStore } from '@/stores/auth'
import { describeApiError } from '@/lib/api-errors'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { paths } from '@/routes/paths'

const errorText: Record<string, string> = {
  invalid_credentials: '密码错误',
  locked_out: '失败次数过多，请 15 分钟后再试',
  already_setup: '已初始化，请直接登录',
  invalid_setup_token: '初始化令牌错误或未填写，请核对部署时设置的 LOOM_SETUP_TOKEN',
  setup_token_unconfigured: '服务端未配置初始化令牌，请在部署环境设置 LOOM_SETUP_TOKEN 后重启',
}

export function AuthForm({ mode }: { mode: 'setup' | 'login' }) {
  const navigate = useNavigate()
  const login = useAuthStore((state) => state.login)
  const setup = useAuthStore((state) => state.setup)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [setupToken, setSetupToken] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async () => (mode === 'login' ? login(password) : setup(setupToken, password)),
    onSuccess: () => navigate(paths.home),
    onError: (error: unknown) => {
      setMessage(describeApiError(error, errorText, '操作失败'))
    },
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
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

  return (
    <Card className="w-full">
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
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? '提交中…' : mode === 'login' ? '登录' : '设置密码并进入'}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
