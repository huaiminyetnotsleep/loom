import { SiteTable } from '@/components/sites/SiteTable'
import { SiteToolbar } from '@/components/sites/SiteToolbar'
import {
  SITES_DEFAULT_PAGE_SIZE,
  SITES_PAGE_SIZE_OPTIONS,
  hasActiveFilters,
} from '@/components/sites/site-list-query'
import { useSiteList } from '@/components/sites/use-site-list'
import { Pagination } from '@/components/shared/Pagination'
import { useGlobalLoading } from '@/stores/loading'
import { Button } from '@/components/ui/button'

export default function SitesPage() {
  const {
    state,
    searchInput,
    setSearchInput,
    setCategory,
    setActive,
    setPage,
    setPageSize,
    clearFilters,
    query,
  } = useSiteList()

  const sites = query.data?.sites ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.pageSize ?? SITES_DEFAULT_PAGE_SIZE
  const filtered = hasActiveFilters(state)
  // 页码超出总页数时先保持加载态，等待回落到最后一页，避免闪出错误的空状态。
  const correctingPage = sites.length === 0 && total > 0
  const loading = !query.isError && (query.isPending || correctingPage)
  useGlobalLoading(loading)

  return (
    <div className="w-full">
      <SiteToolbar
        searchInput={searchInput}
        onSearchChange={setSearchInput}
        category={state.category}
        onCategoryChange={setCategory}
        active={state.active}
        onActiveChange={setActive}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {query.data ? `共 ${total} 个站点` : ''}
      </p>
      {query.isError ? (
        <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <span>站点列表加载失败。</span>
          <Button type="button" variant="link" onClick={() => void query.refetch()}>
            重试
          </Button>
        </div>
      ) : loading ? (
        <div className="min-h-64" aria-busy="true" />
      ) : (
        <div className="animate-in fade-in-0 duration-200">
          {/* 窄屏卡片视图是任务 4 的内容；此前表格随容器横向滚动，两种断点共用一套表格。 */}
          <SiteTable sites={sites} filtered={filtered} onClearFilters={clearFilters} />
          {total > 0 && (
            <Pagination
              label="站点列表分页"
              page={state.page}
              pageSize={pageSize}
              total={total}
              onPageChange={setPage}
              pageSizeOptions={SITES_PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
            />
          )}
        </div>
      )}
    </div>
  )
}
