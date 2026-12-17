import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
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
import { domainImpactAccountLabel } from './domain-account-impact'
import type { DomainImpactEntry } from './domain-account-impact'

export interface DomainImpactDialogProps {
  open: boolean
  impacts: readonly DomainImpactEntry[]
  /** 原保存请求正在进行中：锁定两个按钮、Esc 与外部关闭，防止重复写入。 */
  pending: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  /** 关闭后恢复焦点；组件自身已阻止默认行为，把焦点交还给调用方。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 保存前的影响确认弹窗：列出会被清空账号的域名及各自的注册商账号 / DNS 账号，
 * 说明只清空账号关联、不删除域名或站点；取消与继续保存由调用方驱动。
 */
export function DomainImpactDialog({
  open,
  impacts,
  pending,
  onOpenChange,
  onConfirm,
  onCloseAutoFocus,
}: DomainImpactDialogProps) {
  // 本轮「继续保存」是否已经点过：防重复确认，并在 pending 更新前的瞬间挡住取消/Esc/关闭。
  // 它只属于当前确认轮次：关闭、重新打开或影响列表换成新一轮时清掉，不把上一轮的状态带进来。
  const confirmRequestedRef = useRef(false)

  useEffect(() => {
    confirmRequestedRef.current = false
  }, [open, impacts])

  if (impacts.length === 0) return null

  // 写入中（pending）或本轮刚点过确认、等待 pending 生效的瞬间，都锁住关闭与再次确认。
  // 每次事件现场读取，不在渲染时缓存成闭包快照，避免 effect 清 ref 后旧闭包仍锁着弹窗。
  const isCloseLocked = () => pending || confirmRequestedRef.current

  const handleOpenChange = (next: boolean) => {
    if (!next && isCloseLocked()) return
    onOpenChange(next)
  }

  const handleActionClick = (event: { preventDefault: () => void }) => {
    // 阻止 AlertDialogAction 自带的关闭行为，弹窗保持打开直到原保存请求结束。
    event.preventDefault()
    if (isCloseLocked()) return
    confirmRequestedRef.current = true
    onConfirm()
  }

  const handleCancelClick = (event: { preventDefault: () => void }) => {
    if (isCloseLocked()) event.preventDefault()
  }

  const handleEscapeKeyDown = (event: { preventDefault: () => void }) => {
    if (isCloseLocked()) event.preventDefault()
  }

  const handleCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    onCloseAutoFocus?.(event)
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:data-[size=default]:max-w-lg"
        onEscapeKeyDown={handleEscapeKeyDown}
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>保存会清空域名上的账号关联</AlertDialogTitle>
          <AlertDialogDescription>
            这次保存只清空下列域名上对应的注册商账号或 DNS 账号，不会删除域名，也不会删除站点。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-64 space-y-2 overflow-y-auto rounded-md border px-3 py-2 text-sm">
          {impacts.map((impact) => {
            const labels: string[] = []
            if (impact.registrarAccount) {
              labels.push(`注册商账号：${domainImpactAccountLabel(impact.registrarAccount)}`)
            }
            if (impact.dnsAccount) {
              labels.push(`DNS 账号：${domainImpactAccountLabel(impact.dnsAccount)}`)
            }
            return (
              <li key={impact.domainId} className="min-w-0 space-y-0.5">
                <p className="font-mono text-sm break-all">{impact.domainName}</p>
                <p className="text-xs text-muted-foreground wrap-anywhere">{labels.join('；')}</p>
              </li>
            )
          })}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel
            className={cn(pending && 'cursor-not-allowed opacity-50')}
            aria-disabled={pending ? true : undefined}
            onClick={handleCancelClick}
          >
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            className={cn(pending && 'cursor-not-allowed opacity-50')}
            aria-disabled={pending ? true : undefined}
            onClick={handleActionClick}
          >
            {pending ? '保存中…' : '继续保存'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
