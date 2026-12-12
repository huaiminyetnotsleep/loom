import { useQuery } from '@tanstack/react-query'
import { accountTagsQueryKey, listAccountTags } from '@/api'
import type { Ref } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ListSearchInput } from '@/components/shared/ListSearchInput'
import type { AccountActiveFilter } from './account-list-query'

const ACTIVE_OPTIONS: { value: AccountActiveFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '启用' },
  { value: 'inactive', label: '已停用' },
]

/** 标签下拉把「全部标签」与标签名区分开；标签名本身可能含任意字符。 */
const TAG_PREFIX = 'tag:'

const isAccountActiveFilter = (value: string): value is AccountActiveFilter =>
  value === 'all' || value === 'active' || value === 'inactive'

export interface AccountToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  tag: string | null
  onTagChange: (tag: string | null) => void
  active: AccountActiveFilter
  onActiveChange: (active: AccountActiveFilter) => void
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
}

/** 账号页工具栏：搜索、标签筛选、启用筛选与新建入口。 */
export function AccountToolbar({
  searchInput,
  onSearchChange,
  tag,
  onTagChange,
  active,
  onActiveChange,
  onCreate,
  createButtonRef,
}: AccountToolbarProps) {
  const tagsQuery = useQuery({ queryKey: accountTagsQueryKey, queryFn: listAccountTags })

  const tags = tagsQuery.data?.tags ?? []
  // 当前筛选的标签可能已不在账号里（最后一个带该标签的账号被改标签或删除）；补上以免触发器显示「全部标签」。
  const tagOptions =
    tag !== null && !tags.some((item) => item.name === tag)
      ? [...tags, { name: tag, count: 0 }]
      : tags

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <ListSearchInput
        id="account-search"
        label="搜索账号名称、登录账号、邮箱或备注"
        placeholder="搜索名称、登录账号、邮箱或备注"
        value={searchInput}
        onChange={onSearchChange}
      />

      <Select
        value={tag === null ? 'all' : `${TAG_PREFIX}${tag}`}
        onValueChange={(value) =>
          onTagChange(value.startsWith(TAG_PREFIX) ? value.slice(TAG_PREFIX.length) : null)
        }
      >
        <SelectTrigger
          className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-44 [&>span]:min-w-0 [&>span]:truncate"
          aria-label="标签筛选"
        >
          <SelectValue placeholder="全部标签" />
        </SelectTrigger>
        <SelectContent className="sm:max-w-80">
          <SelectItem value="all">全部标签</SelectItem>
          {tagOptions.map(({ name, count }) => (
            <SelectItem key={name} value={`${TAG_PREFIX}${name}`} title={name}>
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
          if (isAccountActiveFilter(value)) onActiveChange(value)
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
        新建账号
      </Button>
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
    </div>
  )
}
