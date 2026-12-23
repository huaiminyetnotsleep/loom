import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountListQueryKey, listAccounts, type AccountRow, type SiteRow } from '@/api'
import { accountDisplayLabel } from '@/components/accounts/account-label'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/** 清单一次拉取的最大条数：与服务端单页上限一致，超过时底部提示仅显示前 100 个。 */
const ACCOUNTS_DIALOG_PAGE_SIZE = 100

/** 加载骨架的占位行数：比常见清单略多，能在弹窗高度内铺开。 */
const ACCOUNTS_DIALOG_SKELETON_ROWS = 5

export interface SiteAccountsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 打开弹窗的站点；父级在关闭时清空，关闭动画期间沿用最后一次打开的值。 */
  site: SiteRow | null
  /** 关闭动画结束后恢复焦点；与页面其它弹窗使用同一约定。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 计算下一步展示的站点：打开时跟随最新 props；关闭时保持上一次的值。
 * 调用方在关闭的同时会把 site 清空，关闭动画期间继续展示最后一次打开的
 * 标题，不闪成空标题或空白。
 */
export function nextDisplaySite(
  open: boolean,
  site: SiteRow | null,
  prev: SiteRow | null,
): SiteRow | null {
  if (!open) return prev
  return site
}

/** 一条账号行：展示名称与登录账号不同时分成两行，已停用的账号带小标记。 */
function AccountItem({ account }: { account: AccountRow }) {
  const label = accountDisplayLabel(account)
  return (
    <li className="flex items-center justify-between gap-2 py-2">
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{label ?? account.identifier}</span>
        {label !== null && (
          <span className="truncate text-xs text-muted-foreground" title={account.identifier}>
            {account.identifier}
          </span>
        )}
      </span>
      {!account.is_active && <Badge variant="secondary">已停用</Badge>}
    </li>
  )
}

/**
 * 站点账号清单弹窗：按站点取一页账号（挂在账号列表缓存键前缀下，账号增删改后
 * 随前缀失效自动刷新），只在打开时请求。加载失败给出可重试错误行，清单超过
 * 单页上限时提示截断；关闭方式（关闭按钮、Esc、遮罩）由 Dialog 统一处理。
 */
export function SiteAccountsDialog({
  open,
  onOpenChange,
  site,
  onCloseAutoFocus,
}: SiteAccountsDialogProps) {
  const [display, setDisplay] = useState<SiteRow | null>(site)
  const next = nextDisplaySite(open, site, display)
  if (next !== display) {
    // 渲染期更新（React 官方模式，与 NotesDialog 相同）：打开期间 props 变化立即同步到展示状态。
    setDisplay(next)
  }
  const siteId = display?.id

  const query = useQuery({
    // 缓存键挂在账号列表前缀下：账号增删改后由页面失效该前缀，弹窗内容自动更新。
    queryKey: accountListQueryKey({ site: siteId, pageSize: ACCOUNTS_DIALOG_PAGE_SIZE }),
    queryFn: () => listAccounts({ site: siteId, pageSize: ACCOUNTS_DIALOG_PAGE_SIZE }),
    // 只在弹窗打开且有站点时请求；关闭后的键留在缓存里，重开同一站点先展示缓存再刷新。
    enabled: open && siteId !== undefined,
  })

  const queryRetry = useQueryRetry(query, siteId)
  const accounts = query.data?.accounts
  const total = query.data?.total
  const truncated = accounts !== undefined && total !== undefined && total > accounts.length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="break-all">{`${display?.name ?? ''} 的账号`}</DialogTitle>
          <DialogDescription className="sr-only">查看该站点下的账号清单</DialogDescription>
        </DialogHeader>
        {queryRetry.showError ? (
          <QueryErrorState
            variant="compact"
            title="账号加载失败。"
            onRetry={queryRetry.retry}
            retrying={queryRetry.retrying}
          />
        ) : query.isPending ? (
          <div role="status" aria-busy="true" className="space-y-2.5">
            <p className="sr-only">加载中…</p>
            {Array.from({ length: ACCOUNTS_DIALOG_SKELETON_ROWS }, (_, row) => (
              <Skeleton key={row} className="h-8 w-full" />
            ))}
          </div>
        ) : !accounts || accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">这个站点下还没有账号</p>
        ) : (
          <>
            <ul className="max-h-[60vh] divide-y overflow-y-auto">
              {accounts.map((account) => (
                <AccountItem key={account.id} account={account} />
              ))}
            </ul>
            {truncated && (
              <p className="text-xs text-muted-foreground">
                仅显示前 {ACCOUNTS_DIALOG_PAGE_SIZE} 个，共 {total} 个
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
