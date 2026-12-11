import { Plus } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { listSiteCategories, siteCategoriesQueryKey } from '@/api'
import type { Ref } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ListSearchInput } from '@/components/shared/ListSearchInput'
import type { SiteActiveFilter } from './site-list-query'

const ACTIVE_OPTIONS: { value: SiteActiveFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '启用' },
  { value: 'inactive', label: '已停用' },
]

/** 分类下拉把「全部分类」与分类名区分开；分类名本身可能含任意字符。 */
const CATEGORY_PREFIX = 'category:'

const isSiteActiveFilter = (value: string): value is SiteActiveFilter =>
  value === 'all' || value === 'active' || value === 'inactive'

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
  // 当前筛选的分类可能已不在列表里（最后一个站点被改分类或删除）；补上以免触发器显示「全部分类」。
  const categoryOptions =
    category !== null && !categories.some((item) => item.name === category)
      ? [...categories, { name: category, count: 0 }]
      : categories

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <ListSearchInput
        id="site-search"
        label="搜索站点名称、网址或备注"
        placeholder="搜索站点名称、网址或备注"
        value={searchInput}
        onChange={onSearchChange}
      />

      <Select
        value={category === null ? 'all' : `${CATEGORY_PREFIX}${category}`}
        onValueChange={(value) =>
          onCategoryChange(
            value.startsWith(CATEGORY_PREFIX) ? value.slice(CATEGORY_PREFIX.length) : null,
          )
        }
      >
        <SelectTrigger
          className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-44 [&>span]:min-w-0 [&>span]:truncate"
          aria-label="分类筛选"
        >
          <SelectValue placeholder="全部分类" />
        </SelectTrigger>
        <SelectContent className="sm:max-w-80">
          <SelectItem value="all">全部分类</SelectItem>
          {categoryOptions.map(({ name, count }) => (
            <SelectItem key={name} value={`${CATEGORY_PREFIX}${name}`} title={name}>
              <span className="flex w-full min-w-0 items-center justify-between gap-3">
                <span className="min-w-0 truncate">{name}</span>
                {/* 数量只出现在下拉列表里；触发器中的复制内容用该选择器隐藏。 */}
                <span className="shrink-0 text-muted-foreground tabular-nums [&:is([data-slot=select-value]_*)]:hidden">
                  {count}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={active}
        onValueChange={(value) => {
          if (isSiteActiveFilter(value)) onActiveChange(value)
        }}
      >
        <SelectTrigger
          className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-36 [&>span]:min-w-0 [&>span]:truncate"
          aria-label="状态筛选"
        >
          <SelectValue placeholder="全部状态" />
        </SelectTrigger>
        <SelectContent>
          {ACTIVE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        ref={createButtonRef}
        className="h-9 shrink-0 touch-manipulation px-3.5 sm:ml-auto sm:h-8 sm:px-2.5"
        onClick={onCreate}
      >
        <Plus aria-hidden="true" />
        新建站点
      </Button>
      {categoriesQuery.isError && (
        <span className="flex w-full items-center gap-2 text-xs text-destructive" role="alert">
          分类列表加载失败。
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => void categoriesQuery.refetch()}
          >
            重试
          </Button>
        </span>
      )}
    </div>
  )
}
