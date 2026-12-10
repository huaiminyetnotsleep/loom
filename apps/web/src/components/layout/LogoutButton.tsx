import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import { Button } from '@/components/ui/button'
import { paths } from '@/routes/paths'

export function LogoutButton() {
  const navigate = useNavigate()
  const logout = useAuthStore((state) => state.logout)
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => navigate(paths.login),
  })

  return (
    <Button
      variant="outline"
      disabled={logoutMutation.isPending}
      onClick={() => logoutMutation.mutate()}
    >
      {logoutMutation.isError
        ? '退出失败，请重试'
        : logoutMutation.isPending
          ? '退出中…'
          : '退出登录'}
    </Button>
  )
}
