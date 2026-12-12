import { Plus } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { listSiteCategories, siteCategoriesQueryKey } from '@/api'
import type { Ref } from 'react'
import { Button } from '@/components/ui/button'
import { ListSearchInput } from '@/components/shared/ListSearchInput'
import { ListFacetSelect } from '@/components/shared/ListFacetSelect'
import { ACTIVE_FILTER_OPTIONS, ListStatusSelect } from '@/components/shared/ListStatusSelect'
import { ListQueryErrorRow } from '@/components/shared/ListQueryErrorRow'
import type { SiteActiveFilter } from './site-list-query'

/** 分类下拉把「全部分类」与分类名区分开；分类名本身可能含任意字符。 */
const CATEGORY_PREFIX = 'category:'

export interface SiteToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  category: string | null
  onCategoryChange: (category: string | null) => void
  active: SiteActiveFilter
  onActiveChange: (active: SiteActiveFilter) => void
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
}

/** 站点页工具栏：搜索、分类筛选、启用筛选与新建入口。 */
export function SiteToolbar({
  searchInput,
  onSearchChange,
  category,
  onCategoryChange,
  active,
  onActiveChange,
  onCreate,
  createButtonRef,
}: SiteToolbarProps) {
  const categoriesQuery = useQuery({
    queryKey: siteCategoriesQueryKey,
    queryFn: listSiteCategories,
  })

  const categories = categoriesQuery.data?.categories ?? []

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <ListSearchInput
        id="site-search"
        label="搜索站点名称、网址或备注"
        placeholder="搜索站点名称、网址或备注"
        value={searchInput}
        onChange={onSearchChange}
      />

      <ListFacetSelect
        prefix={CATEGORY_PREFIX}
        options={categories}
        value={category}
        onChange={onCategoryChange}
        allLabel="全部分类"
        ariaLabel="分类筛选"
      />

      <ListStatusSelect options={ACTIVE_FILTER_OPTIONS} value={active} onChange={onActiveChange} />

      <Button
        ref={createButtonRef}
        className="h-9 shrink-0 touch-manipulation px-3.5 sm:ml-auto sm:h-8 sm:px-2.5"
        onClick={onCreate}
      >
        <Plus aria-hidden="true" />
        新建站点
      </Button>
      {categoriesQuery.isError && (
        <ListQueryErrorRow
          message="分类列表加载失败。"
          onRetry={() => void categoriesQuery.refetch()}
        />
      )}
    </div>
  )
}
