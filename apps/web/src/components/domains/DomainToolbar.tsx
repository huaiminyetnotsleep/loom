import { useRef } from 'react'
import type { Ref } from 'react'
import type {
  DomainListOrder,
  DomainListSort,
  DomainSitesDto,
  DomainTagsDto,
} from '@loom/contracts/domains'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ListFacetSelect } from '@/components/shared/ListFacetSelect'
import { ListFilterPopover } from '@/components/shared/ListFilterPopover'
import { ListCreateButton, ListToolbar, ListToolbarField } from '@/components/shared/ListToolbar'
import type { ActiveFilterChip } from '@/components/shared/ListFilterChips'
import type { DomainStatusFilter } from './domain-list-query'

const STATUS_OPTIONS: { value: DomainStatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'expiring_soon', label: '即将到期' },
  { value: 'expired', label: '已过期' },
  { value: 'active', label: '正常' },
]

interface SortOption {
  label: string
  sort: DomainListSort
  order: DomainListOrder
}

const sortOptionValue = ({ sort, order }: Pick<SortOption, 'sort' | 'order'>) => `${sort}:${order}`

const SORT_OPTIONS: SortOption[] = [
  { label: '默认排序', sort: 'id', order: 'asc' },
  { label: '到期日：近 → 远', sort: 'expires_on', order: 'asc' },
  { label: '到期日：远 → 近', sort: 'expires_on', order: 'desc' },
  { label: '域名：A → Z', sort: 'name', order: 'asc' },
  { label: '域名：Z → A', sort: 'name', order: 'desc' },
]

const DEFAULT_SORT_VALUE = sortOptionValue({ sort: 'id', order: 'asc' })

export interface DomainToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  onSearchCompositionChange: (composing: boolean) => void
  status: DomainStatusFilter
  onStatusChange: (status: DomainStatusFilter) => void
  tag: string | null
  onTagChange: (tag: string | null) => void
  /** 站点筛选（注册商或 DNS 是该站点的域名）；null 表示「全部站点」。 */
  site: number | null
  onSiteChange: (site: number | null) => void
  sort: DomainListSort
  order: DomainListOrder
  onSortChange: (sort: DomainListSort, order: DomainListOrder) => void
  /** 页面统一查询的标签筛选候选；工具栏不自行请求。 */
  tags: DomainTagsDto['tags']
  /** 页面统一查询的有域名站点候选；工具栏不自行请求。 */
  sites: DomainSitesDto['sites']
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
}

/** 域名页工具栏：与站点、账号页保持一致的分段状态、搜索、筛选浮层、Chips 与新建入口。 */
export function DomainToolbar({
  searchInput,
  onSearchChange,
  onSearchCompositionChange,
  status,
  onStatusChange,
  tag,
  onTagChange,
  site,
  onSiteChange,
  sort,
  order,
  onSortChange,
  tags,
  sites,
  onCreate,
  createButtonRef,
}: DomainToolbarProps) {
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const sortValue = sortOptionValue({ sort, order })
  const isCustomSort = sortValue !== DEFAULT_SORT_VALUE
  const activeSortOption = SORT_OPTIONS.find((item) => sortOptionValue(item) === sortValue)
  const siteOptions = sites.map((item) => ({
    name: item.name,
    count: item.count,
    value: String(item.id),
  }))
  const selectedSite = site === null ? undefined : sites.find((item) => item.id === site)

  const chips: ActiveFilterChip[] = []
  if (tag !== null) {
    chips.push({ key: 'tag', label: '标签', value: tag, onRemove: () => onTagChange(null) })
  }
  if (site !== null) {
    chips.push({
      key: 'site',
      label: '站点',
      value: selectedSite ? selectedSite.name : `#${site}`,
      onRemove: () => onSiteChange(null),
    })
  }
  if (isCustomSort && activeSortOption) {
    chips.push({
      key: 'sort',
      label: '排序',
      value: activeSortOption.label,
      onRemove: () => onSortChange('id', 'asc'),
    })
  }

  const clearPopoverFilters = () => {
    onTagChange(null)
    onSiteChange(null)
    onSortChange('id', 'asc')
  }

  return (
    <ListToolbar
      statusOptions={STATUS_OPTIONS}
      statusValue={status}
      onStatusChange={onStatusChange}
      searchId="domain-search"
      searchLabel="搜索域名或备注"
      searchPlaceholder="搜索域名或备注"
      searchValue={searchInput}
      onSearchChange={onSearchChange}
      onSearchCompositionChange={onSearchCompositionChange}
      chips={chips}
      onClearAll={clearPopoverFilters}
      filterButtonRef={filterTriggerRef}
    >
      <ListFilterPopover
        title="筛选与排序"
        activeCount={chips.length}
        onReset={clearPopoverFilters}
        triggerRef={filterTriggerRef}
      >
        <ListToolbarField label="标签">
          <ListFacetSelect
            prefix="tag:"
            options={tags.map((item) => ({ name: item.name, count: item.count }))}
            value={tag}
            onChange={onTagChange}
            allLabel="全部标签"
            ariaLabel="标签筛选"
          />
        </ListToolbarField>

        <ListToolbarField label="站点">
          <ListFacetSelect
            prefix="site:"
            options={siteOptions}
            value={site === null ? null : String(site)}
            onChange={(value) => onSiteChange(value === null ? null : Number(value))}
            allLabel="全部站点"
            ariaLabel="站点筛选"
            missingLabel="站点（已无域名）"
          />
        </ListToolbarField>

        <ListToolbarField label="排序">
          <Select
            value={sortValue}
            onValueChange={(value) => {
              const option = SORT_OPTIONS.find((item) => sortOptionValue(item) === value)
              if (option) onSortChange(option.sort, option.order)
            }}
          >
            <SelectTrigger
              className="h-8 w-full [&>span]:min-w-0 [&>span]:truncate"
              aria-label="排序方式"
            >
              <SelectValue placeholder="默认排序" />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((option) => (
                <SelectItem key={sortOptionValue(option)} value={sortOptionValue(option)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ListToolbarField>
      </ListFilterPopover>

      <ListCreateButton onClick={onCreate} buttonRef={createButtonRef}>
        新建域名
      </ListCreateButton>
    </ListToolbar>
  )
}
