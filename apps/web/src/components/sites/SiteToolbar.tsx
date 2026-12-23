import { Plus } from 'lucide-react'
import type { SiteCategory } from '@/api'
import type { Ref } from 'react'
import { Button } from '@/components/ui/button'
import { ListSearchInput } from '@/components/shared/ListSearchInput'
import { ListFacetSelect } from '@/components/shared/ListFacetSelect'
import { ACTIVE_FILTER_OPTIONS, ListStatusSelect } from '@/components/shared/ListStatusSelect'
import type { SiteActiveFilter } from './site-list-query'
import type { SiteView } from './site-view'
import { SiteViewToggle } from './SiteViewToggle'

/** 分类下拉把「全部分类」与分类名区分开；分类名本身可能含任意字符。 */
const CATEGORY_PREFIX = 'category:'

export interface SiteToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  category: string | null
  onCategoryChange: (category: string | null) => void
  active: SiteActiveFilter
  onActiveChange: (active: SiteActiveFilter) => void
  /** 页面统一查询的分类筛选候选；工具栏不自行请求。 */
  categories: SiteCategory[]
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
  /** 桌面端当前视图。 */
  view: SiteView
  /** 桌面端切换视图；窄屏不会调用。 */
  onViewChange: (view: SiteView) => void
  /** 是否达到 lg（min-width: 64rem）及以上的桌面布局，与页面视图选择共用同一个媒体查询结果。 */
  desktopLayout: boolean
}

/** 站点页工具栏：搜索、分类筛选、启用筛选、桌面视图切换与新建入口。 */
export function SiteToolbar({
  searchInput,
  onSearchChange,
  category,
  onCategoryChange,
  active,
  onActiveChange,
  categories,
  onCreate,
  createButtonRef,
  view,
  onViewChange,
  desktopLayout,
}: SiteToolbarProps) {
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

      {desktopLayout && <SiteViewToggle view={view} onViewChange={onViewChange} />}

      <Button
        ref={createButtonRef}
        className="h-9 shrink-0 touch-manipulation px-3.5 sm:ml-auto sm:h-8 sm:px-2.5 lg:ml-0"
        onClick={onCreate}
      >
        <Plus aria-hidden="true" />
        新建站点
      </Button>
    </div>
  )
}
