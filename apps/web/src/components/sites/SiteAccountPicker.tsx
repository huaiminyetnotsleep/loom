import type { Ref } from 'react'
import { X } from 'lucide-react'
import { SITE_ACCOUNTS_MAX_ITEMS } from '@loom/contracts/sites'
import type { AccountRow } from '@/api'
import { cn } from '@/lib/utils'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { addableSiteAccounts, siteAccountChips } from './site-form-accounts'

/** 账号整表查询的展示状态。 */
export type SiteAccountPickerStatus = 'loading' | 'error' | 'ready'

export interface SiteAccountPickerProps {
  /** 已选账号编号，保持选择顺序。 */
  accountIds: number[]
  /** 整表账号（含停用）；加载完成前可为空。 */
  accounts: readonly AccountRow[]
  status: SiteAccountPickerStatus
  /** 保存中：拦截增删与新建，不用原生 disabled 以免焦点丢失。 */
  busy?: boolean
  /** 账号整表手动重试进行中：无缓存初次失败重试期间错误条保持展示并拦截重复点击。 */
  retrying?: boolean
  /** 名单尚不可编辑（编辑时整表加载中、刷新失败或初始基准未建立）：同样拦截增删与新建。 */
  locked?: boolean
  onAdd: (accountId: number) => void
  onRemove: (accountId: number) => void
  onNewAccount: () => void
  onRetry: () => void
  /** 「新建账号」按钮的引用；嵌套账号弹窗关闭后焦点回到这里。 */
  newAccountButtonRef?: Ref<HTMLButtonElement>
}

/**
 * 站点表单的「账号」选择器：已选账号以可移除小块展示（停用的标注「已停用」，
 * 整表里缺失的以「账号 #编号」兜底），添加下拉只列未选且启用的账号。
 * 下拉受控值恒为 null：选中项只经回调上交，触发器每次选完都回到占位状态。
 */
export function SiteAccountPicker({
  accountIds,
  accounts,
  status,
  busy = false,
  retrying = false,
  locked = false,
  onAdd,
  onRemove,
  onNewAccount,
  onRetry,
  newAccountButtonRef,
}: SiteAccountPickerProps) {
  const selected = siteAccountChips(accountIds, accounts)
  const addable = addableSiteAccounts(accounts, accountIds)
  const blocked = busy || locked
  const atMax = accountIds.length >= SITE_ACCOUNTS_MAX_ITEMS
  const newAccountDisabled = blocked || atMax
  const noAccounts = status === 'ready' && accounts.length === 0
  const allActiveSelected = accounts.some((account) => account.is_active) && addable.length === 0
  const queryFailed = status === 'error'
  // 手动重试期间可能因无缓存而回到 loading（isError 短暂变 false），仍保持错误条；
  // 一旦整表就绪则让位给正常内容，不把成功后的瞬间误标成失败。
  const showQueryError = queryFailed || (retrying && status !== 'ready')

  const placeholder =
    status === 'loading'
      ? '加载中…'
      : noAccounts
        ? '还没有账号'
        : allActiveSelected && !atMax
          ? '账号都已选中'
          : '添加账号'

  const describedBy =
    [showQueryError ? 'site-form-accounts-error' : null, atMax ? 'site-form-accounts-max' : null]
      .filter((id): id is string => id !== null)
      .join(' ') || undefined

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="site-form-accounts">账号（选填）</Label>
        <Button
          ref={newAccountButtonRef}
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={newAccountDisabled || undefined}
          aria-describedby={describedBy}
          className={cn('h-7 px-2.5 text-xs', newAccountDisabled && 'opacity-50')}
          onClick={() => {
            if (newAccountDisabled) return
            onNewAccount()
          }}
        >
          新建账号
        </Button>
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/50">
        {selected.map((chip) => (
          <span
            key={chip.id}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground"
          >
            <span className="break-all">{chip.label}</span>
            {chip.inactive && <span className="text-muted-foreground">已停用</span>}
            <button
              type="button"
              aria-disabled={blocked || undefined}
              className={cn(
                '-mr-0.5 rounded-sm p-0.5 text-muted-foreground hover:text-foreground',
                blocked && 'opacity-50',
              )}
              aria-label={`移除账号 ${chip.label}`}
              onClick={() => {
                if (blocked) return
                onRemove(chip.id)
              }}
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </span>
        ))}
        <FilterableSelect
          id="site-form-accounts"
          ariaLabel="添加账号"
          ariaInvalid={showQueryError || undefined}
          ariaDescribedBy={describedBy}
          className="h-8 min-w-24 flex-1 border-0 px-1 shadow-none focus-visible:ring-0 sm:h-7"
          options={addable.map((account) => ({
            value: String(account.id),
            label: account.label,
          }))}
          value={null}
          onValueChange={(next) => {
            if (blocked || atMax || status !== 'ready') return
            const accountId = Number(next)
            if (Number.isSafeInteger(accountId) && accountId > 0) onAdd(accountId)
          }}
          // 加载中、失败、没有候选与到达上限都不可添加；保存中或名单未就绪同样不可操作。
          disabled={blocked || status !== 'ready' || addable.length === 0 || atMax}
          placeholder={placeholder}
        />
      </div>
      {atMax && (
        <p id="site-form-accounts-max" className="text-xs text-muted-foreground">
          最多 {SITE_ACCOUNTS_MAX_ITEMS} 个账号
        </p>
      )}
      {showQueryError && (
        <div id="site-form-accounts-error">
          <QueryErrorState
            variant="compact"
            title="账号列表加载失败。"
            onRetry={onRetry}
            retrying={retrying}
          />
        </div>
      )}
    </div>
  )
}
