import { Plus, Search, X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { listTags, tagsQueryKey } from '@/api'
import type { Ref } from 'react'
import type { DomainListOrder, DomainListSort } from '@loom/contracts/domains'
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
import type { DomainStatusFilter } from './domain-list-query'

const STATUS_OPTIONS: { value: DomainStatusFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '正常' },
  { value: 'expiring_soon', label: '即将到期' },
  { value: 'expired', label: '已过期' },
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

export interface DomainToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  status: DomainStatusFilter
  onStatusChange: (status: DomainStatusFilter) => void
  tag: string | null
  onTagChange: (tag: string | null) => void
  sort: DomainListSort
  order: DomainListOrder
  onSortChange: (sort: DomainListSort, order: DomainListOrder) => void
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
}

/** 域名页工具栏：搜索、状态筛选、排序与新建入口。 */
export function DomainToolbar({
  searchInput,
  onSearchChange,
  status,
  onStatusChange,
  tag,
  onTagChange,
  sort,
  order,
  onSortChange,
  onCreate,
  createButtonRef,
}: DomainToolbarProps) {
  const sortValue = sortOptionValue({ sort, order })
  const tagsQuery = useQuery({ queryKey: tagsQueryKey, queryFn: listTags })

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="relative w-full min-w-0 sm:max-w-xs sm:flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Label htmlFor="domain-search" className="sr-only">
          搜索域名或备注
        </Label>
        <Input
          id="domain-search"
          type="search"
          value={searchInput}
          maxLength={100}
          placeholder="搜索域名或备注"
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
        value={status}
        onValueChange={(value) => {
          const option = STATUS_OPTIONS.find((item) => item.value === value)
          if (option) onStatusChange(option.value)
        }}
      >
        <SelectTrigger
          className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-36 [&>span]:min-w-0 [&>span]:truncate"
          aria-label="状态筛选"
        >
          <SelectValue placeholder="全部状态" />
        </SelectTrigger>
        <SelectContent>
          {STATUS_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={tag === null ? 'all' : `tag:${tag}`}
        onValueChange={(value) => onTagChange(value === 'all' ? null : value.slice(4))}
      >
        <SelectTrigger
          className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-40 [&>span]:min-w-0 [&>span]:truncate"
          aria-label="标签筛选"
        >
          <SelectValue placeholder="全部标签" />
        </SelectTrigger>
        <SelectContent className="sm:max-w-80">
          <SelectItem value="all">全部标签</SelectItem>
          {tagsQuery.data?.tags.map(({ name }) => (
            <SelectItem key={name} value={`tag:${name}`} title={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {tagsQuery.isError && (
        <span className="flex w-full items-center gap-2 text-xs text-destructive" role="alert">
          标签列表加载失败。
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => void tagsQuery.refetch()}
          >
            重试
          </Button>
        </span>
      )}

      <div className="flex w-full items-center gap-2 sm:contents">
        <Select
          value={sortValue}
          onValueChange={(value) => {
            const option = SORT_OPTIONS.find((item) => sortOptionValue(item) === value)
            if (option) onSortChange(option.sort, option.order)
          }}
        >
          <SelectTrigger
            className="h-9 min-w-0 flex-1 sm:h-8 sm:w-44 sm:flex-none [&>span]:min-w-0 [&>span]:truncate"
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

        <Button
          ref={createButtonRef}
          className="h-9 shrink-0 touch-manipulation px-3.5 sm:ml-auto sm:h-8 sm:px-2.5"
          onClick={onCreate}
        >
          <Plus aria-hidden="true" />
          新建域名
        </Button>
      </div>
    </div>
  )
}
