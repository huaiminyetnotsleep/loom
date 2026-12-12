import { useRef, useState } from 'react'
import type { AccountRow } from '@/api'
import { AccountTable } from '@/components/accounts/AccountTable'
import { AccountToolbar } from '@/components/accounts/AccountToolbar'
import { AccountFormDialog } from '@/components/accounts/AccountFormDialog'
import {
  ACCOUNTS_DEFAULT_PAGE_SIZE,
  ACCOUNTS_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
} from '@/components/accounts/account-list-query'
import { useAccountList } from '@/components/accounts/use-account-list'
import { Pagination } from '@/components/shared/Pagination'
import { focusFirstVisible } from '@/lib/focus'
import { useGlobalLoading } from '@/stores/loading'
import { Button } from '@/components/ui/button'

export default function AccountsPage() {
  const {
    state,
    searchInput,
    setSearchInput,
    setTag,
    setActive,
    setPage,
    setPageSize,
    clearFilters,
    query,
  } = useAccountList()

  const accounts = query.data?.accounts ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? ACCOUNTS_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 页码超出总页数时先保持加载态，等待回落到最后一页，避免闪出错误的空状态。
  const correctingPage = accounts.length === 0 && total > 0
  const loading = !query.isError && (query.isPending || correctingPage)
  useGlobalLoading(loading)

  // 表单为谁打开：null + 关闭 = 没打开；null + 打开 = 新建；某个账号 = 编辑。
  const [formAccount, setFormAccount] = useState<AccountRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  // 打开对话框时拥有焦点的元素，关闭后把焦点还给它；原元素随列表刷新消失时退回新建按钮。
  const openerRef = useRef<HTMLElement | null>(null)
  const createButtonRef = useRef<HTMLButtonElement | null>(null)

  const captureOpener = () => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  const openCreate = () => {
    captureOpener()
    setFormAccount(null)
    setFormOpen(true)
  }

  const openEdit = (account: AccountRow) => {
    captureOpener()
    setFormAccount(account)
    setFormOpen(true)
  }

  // 状态驱动的对话框没有触发器，Radix 关闭后不会自动恢复焦点，这里手动恢复。
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    // 跨断点后原操作按钮可能隐藏，退回新建按钮。
    focusFirstVisible(openerRef.current, createButtonRef.current)
  }

  // 行内「以此新建」、删除与启停属于后续任务；表单保存后的列表刷新由弹窗内部的缓存失效完成。

  return (
    <div className="w-full">
      <AccountToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        tag={state.tag}
        onTagChange={setTag}
        active={state.active}
        onActiveChange={setActive}
        onCreate={openCreate}
        createButtonRef={createButtonRef}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 个账号` : ''}
      </p>
      {query.isError ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <span>账号列表加载失败。</span>
          <Button type="button" variant="link" onClick={() => void query.refetch()}>
            重试
          </Button>
        </div>
      ) : loading ? (
        <div className="min-h-64" aria-busy="true" />
      ) : (
        <div className="animate-in fade-in-0 duration-200">
          {/* 当前任务只有桌面表格；窄屏卡片视图与删除、启停属于后续任务。 */}
          <AccountTable
            accounts={accounts}
            filtered={filtered}
            onClearFilters={clearFilters}
            onEdit={openEdit}
          />
          {total > 0 && (
            <Pagination
              label="账号列表分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={ACCOUNTS_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
            />
          )}
        </div>
      )}
      <AccountFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        account={formAccount}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  )
}
