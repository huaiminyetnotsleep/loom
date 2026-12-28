import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import { batchDeleteDomains, domainsQueryKey, tagsQueryKey } from '@/api'
import { usePendingSubmit } from '@/components/shared/use-pending-submit'
import type { SelectedDomain } from '@/components/domains/domain-selection'
import { describeDomainBatchDeleteError } from './domain-errors'
import { invalidateDomainSites } from './invalidate-domain-sites'
import { notifyDomainsBatchDeleted } from './domain-toast'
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

export interface DomainBatchDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 本轮要删除的记录；打开瞬间由页面的 key 重挂载传入当时的勾选。 */
  items: SelectedDomain[]
  /** 全部删除成功并完成缓存刷新后回调；携带本轮实际删除的目标，页面只移除这些勾选。 */
  onAllDeleted: (deleted: readonly SelectedDomain[]) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给操作栏的删除按钮。 */
  onCloseAutoFocus?: (event: Event) => void
  /**
   * 打开确认框时的有效性上下文 key；与 currentContextKey 任一提供时启用守卫：
   * 尚未提交时两者不等或为空会拦截提交并请求关闭；提交后上下文失效只锁存本轮
   * 失效状态，不再关闭在途确认框，结算失败后禁止重试旧目标。
   */
  openedContextKey?: string | null
  /** 当前时刻重新计算的有效性上下文 key。 */
  currentContextKey?: string | null
  /** 首次发起删除请求时同步通知页面；页面据此不再按上下文变化提前卸载本框。 */
  onSubmitted?: () => void
}

/** 提交后上下文失效时的明确提示：错误结果保留，但禁止继续重试旧目标。 */
export const INVALIDATED_BATCH_DELETE_MESSAGE = '当前选择或日期已变化，请关闭后重新选择后再删除。'

/**
 * 批量删除确认框：按打开瞬间的勾选固定本轮快照（id、名称），整批一次请求原子
 * 删除。失败时确认框不关：上下文仍有效时可重试原目标（整批要么全删要么不删）；
 * 提交后上下文发生失效时锁存失效状态，结算失败后保留错误并提示关闭后重新选择，
 * 不再允许重试旧目标。快照冲突（过期）时域名列表已自动失效刷新。进行中的交互
 * 由 usePendingSubmit 统一提供。
 */
export function DomainBatchDeleteDialog({
  open,
  onOpenChange,
  items,
  onAllDeleted,
  onCloseAutoFocus,
  openedContextKey,
  currentContextKey,
  onSubmitted,
}: DomainBatchDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 本轮要删除的记录；页面用 key 在每次打开时重挂载，这里不再跟随外部勾选变化。
  const [target, setTarget] = useState<SelectedDomain[]>(items)
  const [message, setMessage] = useState<string | null>(null)
  // 本次提交已成功结算：成功即本轮终点，退场动画期间仍挂载的 DOM 不再显示任何错误。
  const [succeeded, setSucceeded] = useState(false)
  const submittedRef = useRef(false)
  const invalidatedRef = useRef(false)
  const succeededRef = useRef(false)
  // 若父层没有按 key 重挂载而是在同一实例上重新打开（open false → true），
  // 视为全新一轮，清掉上一轮的成功、失效与错误，连同目标快照。
  const wasOpenRef = useRef(open)
  const reopened = open && !wasOpenRef.current
  wasOpenRef.current = open
  if (reopened) {
    submittedRef.current = false
    invalidatedRef.current = false
    succeededRef.current = false
    if (target !== items) setTarget(items)
    if (message !== null) setMessage(null)
    if (succeeded) setSucceeded(false)
  }
  const roundTarget = reopened ? items : target
  const roundMessage = reopened ? null : message
  const roundSucceeded = reopened ? false : succeeded
  const contextGuarded = openedContextKey !== undefined || currentContextKey !== undefined
  const contextValidNow =
    !contextGuarded ||
    (openedContextKey !== null &&
      openedContextKey !== undefined &&
      currentContextKey === openedContextKey)
  // 一旦提交后发生过上下文失效就锁存，哪怕之后日期/筛选又切回原值也不能重试旧目标。
  // 成功结算、以及关闭退场（页面会清掉 openedContextKey）都不算上下文失效：
  // 退场中的成功轮次由 succeeded 压制；手动关闭时保留关闭前的失效状态，不新造提示。
  if (open && submittedRef.current && !succeededRef.current && !contextValidNow) {
    invalidatedRef.current = true
  }
  const contextInvalidated = invalidatedRef.current && !succeededRef.current

  const mutation = useMutation({
    mutationFn: async (batch: SelectedDomain[]) => {
      const { deletedCount } = await batchDeleteDomains(batch)
      // 与单条删除一致：等域名列表和标签缓存刷新完成，再结算界面状态；
      // 被删域名的关联随之消失，「有域名的站点」下拉一并失效重取。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
        invalidateDomainSites(queryClient),
      ])
      return { deletedCount }
    },
    onSuccess: ({ deletedCount }) => {
      // 全部成功：先标记成功结算（压制退场期间的一切错误与重复提交，即使提交中途
      // 上下文已失效），再提示、只移除本轮实际删除的勾选并关闭确认框。
      succeededRef.current = true
      invalidatedRef.current = false
      setSucceeded(true)
      setMessage(null)
      notifyDomainsBatchDeleted(deletedCount)
      onAllDeleted(roundTarget)
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 快照冲突说明界面数据已过期：失效域名列表缓存（domains 前缀，含全部分页
      // 参数）让列表回到服务端当前数据。整批未被删除，标签计数不受影响，
      // 不连带刷新；其余失败不刷新，保持可重试。
      if (error instanceof ApiError && error.code === 'batch_conflict') {
        void queryClient.invalidateQueries({ queryKey: domainsQueryKey })
      }
      // 404 说明目标已被别处删除，其关联随之消失：「有域名的站点」一并失效。
      if (error instanceof ApiError && error.status === 404) {
        void invalidateDomainSites(queryClient)
      }
      setMessage(describeDomainBatchDeleteError(error))
    },
  })

  // 尚未提交时上下文失效：拦截并关闭；提交后由本框冻结目标直到结算，期间上下文变化
  // 只锁存失效状态，不撤销在途请求或关闭确认框。失败后上下文仍有效才允许原规则重试。
  const pending = usePendingSubmit(mutation.isPending, (end) => {
    if (!contextValidNow) {
      end()
      if (!submittedRef.current) onOpenChange(false)
      return
    }
    if (contextInvalidated) {
      end()
      return
    }
    if (!submittedRef.current) {
      submittedRef.current = true
      onSubmitted?.()
    }
    mutation.mutate(roundTarget, { onSettled: end })
  })
  const actionBlocked = contextInvalidated || roundSucceeded
  const actionProps = {
    ...pending.actionProps,
    'aria-disabled': pending.actionProps['aria-disabled'] || actionBlocked || undefined,
    className:
      [pending.actionProps.className, actionBlocked ? 'opacity-50' : undefined]
        .filter(Boolean)
        .join(' ') || undefined,
    onClick: (event: { preventDefault: () => void }) => {
      if (contextInvalidated || roundSucceeded || succeededRef.current) {
        event.preventDefault()
        return
      }
      pending.actionProps.onClick(event)
    },
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {roundTarget.length > 0 && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          // Esc 拦截由 pending 提供；点遮罩不需要拦：Radix 的 AlertDialogContent
          // 硬编码 preventDefault，任何时刻都关不掉本框（详见 use-pending-submit）。
          onEscapeKeyDown={pending.onEscapeKeyDown}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>删除选中的 {roundTarget.length} 个域名？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除 {roundTarget.length} 个域名，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-40 overflow-y-auto rounded-md border px-3 py-2">
            <ul className="space-y-1 text-sm">
              {roundTarget.map((item) => (
                <li key={item.id} className="font-mono break-all">
                  {item.name}
                </li>
              ))}
            </ul>
          </div>
          {roundMessage && (
            <p role="alert" className="text-sm text-destructive">
              {roundMessage}
            </p>
          )}
          {contextInvalidated && (
            <p role="alert" className="text-sm text-destructive">
              {INVALIDATED_BATCH_DELETE_MESSAGE}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel {...pending.cancelProps}>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" {...actionProps}>
              {mutation.isPending ? '删除中…' : '删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}
