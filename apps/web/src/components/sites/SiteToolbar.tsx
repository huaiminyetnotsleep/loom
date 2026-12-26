import type { SiteCategory } from '@/api'
import { useRef } from 'react'
import type { Ref } from 'react'
import { ListFacetSelect } from '@/components/shared/ListFacetSelect'
import { STATUS_OPTIONS } from '@/components/shared/ListStatusTabs'
import { ListFilterPopover } from '@/components/shared/ListFilterPopover'
import { ListCreateButton, ListToolbar, ListToolbarField } from '@/components/shared/ListToolbar'
import type { ActiveFilterChip } from '@/components/shared/ListFilterChips'
import type { SiteActiveFilter } from './site-list-query'
import type { SiteView } from './site-view'
import { SiteViewToggle } from './SiteViewToggle'

/** 分类下拉把「全部分类」与分类名区分开；分类名本身可能含任意字符。 */
const CATEGORY_PREFIX = 'category:'

export interface SiteToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  onSearchCompositionChange: (composing: boolean) => void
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

/** 站点页工具栏：与域名、账号页保持一致的分段状态、搜索、筛选浮层、Chips、视图切换与新建入口。 */
export function SiteToolbar({
  searchInput,
  onSearchChange,
  onSearchCompositionChange,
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
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const chips: ActiveFilterChip[] = []
  if (category !== null) {
    chips.push({
      key: 'category',
      label: '分类',
      value: category,
      onRemove: () => onCategoryChange(null),
    })
  }

  return (
    <ListToolbar
      statusOptions={STATUS_OPTIONS}
      statusValue={active}
      onStatusChange={onActiveChange}
      searchId="site-search"
      searchLabel="搜索站点名称、网址或备注"
      searchPlaceholder="搜索站点名称、网址或备注"
      searchValue={searchInput}
      onSearchChange={onSearchChange}
      onSearchCompositionChange={onSearchCompositionChange}
      chips={chips}
      onClearAll={() => onCategoryChange(null)}
      filterButtonRef={filterTriggerRef}
    >
      <ListFilterPopover
        title="筛选"
        activeCount={chips.length}
        onReset={() => onCategoryChange(null)}
        triggerRef={filterTriggerRef}
      >
        <ListToolbarField label="分类">
          <ListFacetSelect
            prefix={CATEGORY_PREFIX}
            options={categories}
            value={category}
            onChange={onCategoryChange}
            allLabel="全部分类"
            ariaLabel="分类筛选"
          />
        </ListToolbarField>
      </ListFilterPopover>

      {desktopLayout && <SiteViewToggle view={view} onViewChange={onViewChange} />}

      <ListCreateButton onClick={onCreate} buttonRef={createButtonRef}>
        新建站点
      </ListCreateButton>
    </ListToolbar>
  )
}
