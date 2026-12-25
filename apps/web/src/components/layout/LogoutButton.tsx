import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { LogOut } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useAuthStore } from '@/stores/auth'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { paths } from '@/routes/paths'

export function LogoutButton() {
  const navigate = useNavigate()
  const logout = useAuthStore((state) => state.logout)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      setConfirmOpen(false)
      navigate(paths.login)
    },
  })

  const handleOpenChange = (next: boolean) => {
    if (!next && logoutMutation.isPending) return
    if (!next) logoutMutation.reset()
    setConfirmOpen(next)
  }

  return (
    <>
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              aria-label="退出登录"
              onClick={() => {
                logoutMutation.reset()
                setConfirmOpen(true)
              }}
            >
              <LogOut aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            退出登录
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <AlertDialog open={confirmOpen} onOpenChange={handleOpenChange}>
        <AlertDialogContent
          onEscapeKeyDown={(event) => {
            if (logoutMutation.isPending) event.preventDefault()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>退出登录</AlertDialogTitle>
            <AlertDialogDescription>确定要退出当前登录状态吗？</AlertDialogDescription>
          </AlertDialogHeader>
          {logoutMutation.isError && <p className="text-sm text-destructive">退出失败，请重试</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={logoutMutation.isPending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={logoutMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                logoutMutation.mutate()
              }}
            >
              {logoutMutation.isPending ? '退出中…' : '确认退出'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
