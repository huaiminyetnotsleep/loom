import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountRow } from '@/api'
import {
  accountsQueryKey,
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  updateAccount,
} from '@/api'
import { ApiError } from '@/api/client'
import { focusFirstVisible } from '@/lib/focus'
import { describeAccountError } from './account-errors'
import { invalidateSiteCounts } from './invalidate-site-counts'
import { notifyAccountToggleFailed, notifyAccountToggled } from './account-toast'
import type { AccountActiveFilter } from './account-list-query'

/** 启用开关一次切换的载荷。 */
export interface ToggleActiveVariables {
  account: AccountRow
  /** 切换后的启用状态。 */
  active: boolean
}

export interface UseAccountToggleOptions {
  /** 当前行随状态筛选消失时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: { current: HTMLElement | null } | undefined
  /** 当前的启用筛选；决定切换后这一行会不会在刷新中消失。 */
  activeFilter: AccountActiveFilter
  /** PATCH 成功后用返回的最新记录更新详情快照；失败不调用。 */
  onPatched?: (account: AccountRow) => void
}

/**
 * 用 PATCH 返回的最新记录更新详情快照；详情已关闭（null）或已切到其他账号时保持原样，
 * 避免晚到的响应把抽屉重新打开或把别的账号数据串进来。
 */
export function applyPatchedAccount(
  snapshot: AccountRow | null,
  updated: AccountRow,
): AccountRow | null {
  if (snapshot === null || snapshot.id !== updated.id) return snapshot
  return updated
}

/**
 * 切换后这一行会不会从当前筛选结果里消失，同时这一行是否仍持有焦点。
 * 只有两者同时成立才需要把焦点移到兜底控件：用户可能已经把焦点移到搜索框、
 * 其他行或弹窗，这时抢焦点会打断操作；筛选也可能在请求期间被改成「全部状态」。
 */
export function shouldRestoreToggleFocus(
  activeFilter: AccountActiveFilter,
  nextActive: boolean,
  rowHasFocus: boolean,
): boolean {
  if (!rowHasFocus) return false
  return (activeFilter === 'active' && !nextActive) || (activeFilter === 'inactive' && nextActive)
}

/** 当前焦点所在账号行的 id；焦点在搜索框、弹窗或 body 时返回 null。 */
function focusedAccountRowId(): string | null {
  if (typeof document === 'undefined') return null
  const row = document.activeElement?.closest('[data-account-row]')
  return row?.getAttribute('data-account-row') ?? null
}

/**
 * 账号启停：请求由页面统一发出，PATCH 只传 is_active；
 * 进行中忽略同一行的重复切换，其他行不受影响，结果统一用 toast 提示。
 */
export function useAccountToggle({
  fallbackFocusRef,
  activeFilter,
  onPatched,
}: UseAccountToggleOptions) {
  const queryClient = useQueryClient()
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<number>>(() => new Set())

  // 请求返回时用的是届时最新的筛选，而不是发起请求时的那个；切换筛选不应被旧响应带偏。
  const activeFilterRef = useRef(activeFilter)
  activeFilterRef.current = activeFilter

  // 进行中的拦截用 ref 同步判断：同一时刻的两次触发都发生在重新渲染之前，
  // 只看 togglingIds 这个 state 拦不住，ref 的 Set 原地增删则即时生效。
  const togglingIdsRef = useRef<Set<number>>(new Set())

  const mutation = useMutation({
    mutationFn: async ({ account, active }: ToggleActiveVariables) => {
      const updated = await updateAccount(account.id, { is_active: active })
      // PATCH 返回成功记录后立即更新详情快照：按「启用」筛选停用后行会消失，
      // 详情仍要显示新状态并能据此重新启用。
      onPatched?.(updated)
      // 刷新前判断：这一行会消失（按当前筛选）且焦点仍在它身上时，先把焦点移到稳定控件，
      // 否则刷新移除该行后焦点会落到 body。
      if (
        shouldRestoreToggleFocus(
          activeFilterRef.current,
          active,
          focusedAccountRowId() === String(account.id),
        )
      ) {
        focusFirstVisible(fallbackFocusRef?.current)
      }
      await queryClient.invalidateQueries({ queryKey: accountsQueryKey })
      return updated
    },
    onSuccess: (_data, variables) => {
      notifyAccountToggled(variables.account, variables.active)
    },
    onError: (error: unknown, variables) => {
      // 401 由全局会话过期处理接管，不再叠加启停失败的 toast。
      if (error instanceof ApiError && error.status === 401) return
      // 404 说明该账号已被删除：刷新列表与账号站点、标签、邮箱候选，移除残留行；其站点关联随之
      // 消失，站点列表的账号数一并标记过期；500 与网络错误不动缓存（启停成功不改站点数）。
      if (error instanceof ApiError && error.status === 404) {
        // 焦点仍在本行时先移到稳定控件，否则刷新移除该行后焦点会落到 body。
        if (focusedAccountRowId() === String(variables.account.id)) {
          focusFirstVisible(fallbackFocusRef?.current)
        }
        void queryClient.invalidateQueries({ queryKey: accountsQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountTagsQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountSitesQueryKey })
        void queryClient.invalidateQueries({ queryKey: accountEmailsQueryKey })
        void invalidateSiteCounts(queryClient)
      }
      notifyAccountToggleFailed(
        variables.account,
        variables.active,
        describeAccountError(error, '操作失败'),
      )
    },
    onSettled: (_data, _error, variables) => {
      togglingIdsRef.current.delete(variables.account.id)
      setTogglingIds((prev) => {
        const next = new Set(prev)
        next.delete(variables.account.id)
        return next
      })
    },
  })

  const toggleActive = (account: AccountRow) => {
    if (togglingIdsRef.current.has(account.id)) return
    togglingIdsRef.current.add(account.id)
    setTogglingIds((prev) => new Set(prev).add(account.id))
    mutation.mutate({ account, active: !account.is_active })
  }

  return { togglingIds, toggleActive }
}
