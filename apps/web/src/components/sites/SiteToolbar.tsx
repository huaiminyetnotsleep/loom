import { Plus, Search, X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { listSiteCategories, siteCategoriesQueryKey } from '@/api'
import type { Ref } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { SiteActiveFilter } from './site-list-query'

const ACTIVE_OPTIONS: { value: SiteActiveFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '启用' },
  { value: 'inactive', label: '已停用' },
]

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

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="relative w-full min-w-0 sm:max-w-xs sm:flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Label htmlFor="site-search" className="sr-only">
          搜索站点名称、网址或备注
        </Label>
        <Input
          id="site-search"
          type="search"
          value={searchInput}
          maxLength={100}
          placeholder="搜索站点名称、网址或备注"
          className="h-9 pr-8 pl-8 sm:h-8"
          onChange={(event) => onSearchChange(event.target.value)}
        />
        {searchInput && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label="清除搜索"
            onClick={() => onSearchChange('')}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>

      <Select
        value={category === null ? 'all' : `category:${category}`}
        onValueChange={(value) => onCategoryChange(value === 'all' ? null : value.slice(9))}
      >
        <SelectTrigger
          className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-44 [&>span]:min-w-0 [&>span]:truncate"
          aria-label="分类筛选"
        >
          <SelectValue placeholder="全部分类" />
        </SelectTrigger>
        <SelectContent className="sm:max-w-80">
          <SelectItem value="all">全部分类</SelectItem>
          {categoriesQuery.data?.categories.map(({ name, count }) => (
            <SelectItem key={name} value={`category:${name}`} title={name}>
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
          const option = ACTIVE_OPTIONS.find((item) => item.value === value)
          if (option) onActiveChange(option.value)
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
