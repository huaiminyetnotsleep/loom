import { AccountTable } from '@/components/accounts/AccountTable'
import { AccountToolbar } from '@/components/accounts/AccountToolbar'
import {
  ACCOUNTS_DEFAULT_PAGE_SIZE,
  ACCOUNTS_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
} from '@/components/accounts/account-list-query'
import { useAccountList } from '@/components/accounts/use-account-list'
import { Pagination } from '@/components/shared/Pagination'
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

  return (
    <div className="w-full">
      <AccountToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        tag={state.tag}
        onTagChange={setTag}
        active={state.active}
        onActiveChange={setActive}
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
          {/* 当前任务只有桌面表格；窄屏卡片视图与行操作属于后续任务。 */}
          <AccountTable accounts={accounts} filtered={filtered} onClearFilters={clearFilters} />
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
    </div>
  )
}
