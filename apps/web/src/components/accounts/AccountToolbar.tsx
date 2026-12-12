import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, ReactNode, Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountTagsQueryKey, listAccountTags } from '@/api'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'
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

const ACTIVE_FILTER_LABEL: Record<Exclude<AccountActiveFilter, 'all'>, string> = {
  active: '启用',
  inactive: '已停用',
}

/**
 * 生效中的标签与状态筛选摘要；两者都未设置时为 null。
 * 搜索词不在这里提示：搜索框本身可见，也有自己的清除按钮。
 */
export function describeActiveFilters(
  tag: string | null,
  active: AccountActiveFilter,
): string | null {
  const parts: string[] = []
  if (tag !== null) parts.push(`标签「${tag}」`)
  if (active !== 'all') parts.push(ACTIVE_FILTER_LABEL[active])
  return parts.length > 0 ? `已筛选：${parts.join(' · ')}` : null
}

/** 折叠面板的 id，供窄屏筛选按钮的 aria-controls 引用。 */
const FILTERS_PANEL_ID = 'account-filters'

/** 生效中的筛选面数量（标签、状态），用于窄屏折叠按钮上的计数。 */
export function countActiveFilters(tag: string | null, active: AccountActiveFilter): number {
  return (tag !== null ? 1 : 0) + (active !== 'all' ? 1 : 0)
}

/**
 * 窄屏筛选面板的显示类：默认收起，展开时铺满一行；lg 起用 contents 摊平，
 * 让标签与状态下拉回到桌面工具栏的同一行，保持原有布局。
 */
export function accountFiltersPanelClassName(open: boolean): string {
  return cn(
    'order-4 w-full min-w-0 items-center gap-2 lg:contents',
    // 收起时用 hidden 而不是卸载：控件不重复挂载，展开不会重置条件或触发请求。
    open ? 'flex' : 'hidden',
  )
}

/** 工具栏各块在 DOM 中的顺序；键盘顺序跟随 DOM，必须与对应断点的视觉顺序一致。 */
export type AccountToolbarBlock = 'search' | 'toggle' | 'create' | 'panel' | 'summary'

/**
 * 桌面视觉是搜索 → 标签/状态 → 摘要 → 新建，窄屏视觉是搜索 → 筛选按钮 → 新建 → 筛选面板 → 摘要。
 * 两种顺序不同，单靠 CSS order 只会错开视觉与 Tab 顺序，因此按断点决定 DOM 顺序。
 */
export function accountToolbarOrder(desktopLayout: boolean): AccountToolbarBlock[] {
  return desktopLayout
    ? ['search', 'toggle', 'panel', 'summary', 'create']
    : ['search', 'toggle', 'create', 'panel', 'summary']
}

/**
 * 断点切换后原筛选控件被隐藏时，焦点应转交的可见控件；null 表示不接管。
 * 窄屏收起面板时标签/状态不可见，转到「筛选」按钮；桌面隐藏筛选按钮时转到标签下拉。
 */
export function resolveToolbarFocusFallback({
  desktopLayout,
  filtersOpen,
  focused,
}: {
  desktopLayout: boolean
  filtersOpen: boolean
  focused: 'toggle' | 'tag' | 'status'
}): 'toggle' | 'tag' | null {
  if (focused === 'toggle') return desktopLayout ? 'tag' : null
  // 标签/状态只有在窄屏面板收起时才会被隐藏。
  return !desktopLayout && !filtersOpen ? 'toggle' : null
}

export interface AccountToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  tag: string | null
  onTagChange: (tag: string | null) => void
  active: AccountActiveFilter
  onActiveChange: (active: AccountActiveFilter) => void
  /** 清除标签与状态筛选；提供时在有筛选时显示摘要与清除入口。 */
  onClearFilters?: () => void
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
  /** 是否使用桌面（lg 及以上）布局；与页面共用同一个媒体查询结果。 */
  desktopLayout: boolean
}

/** 账号页工具栏：搜索、标签筛选、启用筛选与新建入口。 */
export function AccountToolbar({
  searchInput,
  onSearchChange,
  tag,
  onTagChange,
  active,
  onActiveChange,
  onClearFilters,
  onCreate,
  createButtonRef,
  desktopLayout,
}: AccountToolbarProps) {
  const tagsQuery = useQuery({ queryKey: accountTagsQueryKey, queryFn: listAccountTags })

  const tags = tagsQuery.data?.tags ?? []
  // 当前筛选的标签可能已不在账号里（最后一个带该标签的账号被改标签或删除）；补上以免触发器显示「全部标签」。
  const tagOptions =
    tag !== null && !tags.some((item) => item.name === tag)
      ? [...tags, { name: tag, count: 0 }]
      : tags
  const activeFilterSummary = describeActiveFilters(tag, active)
  const activeFilterCount = countActiveFilters(tag, active)
  // 窄屏筛选默认收起；切换只改本地显示状态，不动查询条件，也不触发列表请求。
  const [filtersOpen, setFiltersOpen] = useState(false)

  const toggleButtonRef = useRef<HTMLButtonElement | null>(null)
  const tagTriggerRef = useRef<HTMLButtonElement | null>(null)
  const statusTriggerRef = useRef<HTMLButtonElement | null>(null)
  // 断点切换会重排 DOM，焦点可能先丢给 body；记录最后一个工具栏控件，切换后按需放回。
  const lastFocusedControlRef = useRef<HTMLElement | null>(null)
  const previousDesktopLayoutRef = useRef(desktopLayout)

  const rememberFocus = (event: FocusEvent<HTMLDivElement>) => {
    lastFocusedControlRef.current = event.target
  }

  // 用户主动把焦点移到工具栏外（输入框、弹窗、页面其他控件）时清掉记录；
  // 控件因断点切换被隐藏或移出 DOM 时保留记录，交给下面的布局切换逻辑处理。
  const forgetFocusAfterLeaving = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (event.target.getClientRects().length > 0) lastFocusedControlRef.current = null
  }

  useEffect(() => {
    if (previousDesktopLayoutRef.current === desktopLayout) return
    previousDesktopLayoutRef.current = desktopLayout

    const lastFocused = lastFocusedControlRef.current
    if (lastFocused === null || !lastFocused.isConnected) return

    const activeElement = document.activeElement
    // 只有焦点丢给 body 或仍停在原控件上时才接管；用户已经移到别的控件/输入框/弹窗时保持现状。
    if (
      activeElement !== null &&
      activeElement !== document.body &&
      activeElement !== lastFocused
    ) {
      return
    }

    if (lastFocused.getClientRects().length > 0) {
      // DOM 按断点重排可能让浏览器丢掉焦点；原控件仍可见时放回原处。
      lastFocused.focus()
      return
    }

    const focusedKind =
      lastFocused === toggleButtonRef.current
        ? 'toggle'
        : lastFocused === tagTriggerRef.current
          ? 'tag'
          : lastFocused === statusTriggerRef.current
            ? 'status'
            : null
    if (focusedKind === null) return

    const fallback = resolveToolbarFocusFallback({
      desktopLayout,
      filtersOpen,
      focused: focusedKind,
    })
    if (fallback === 'toggle') toggleButtonRef.current?.focus()
    if (fallback === 'tag') tagTriggerRef.current?.focus()
  }, [desktopLayout, filtersOpen])

  // 每块控件保持同一个实例与 key；断点切换只移动 DOM 位置，不重复挂载、不重新请求标签。
  const blocks: Record<AccountToolbarBlock, ReactNode> = {
    search: (
      <ListSearchInput
        key="search"
        id="account-search"
        label="搜索账号名称、登录账号、邮箱或备注"
        placeholder="搜索名称、登录账号、邮箱或备注"
        value={searchInput}
        onChange={onSearchChange}
      />
    ),
    toggle: (
      <Button
        key="toggle"
        ref={toggleButtonRef}
        type="button"
        variant="outline"
        className="order-2 h-9 shrink-0 touch-manipulation gap-1.5 px-3 lg:hidden"
        aria-expanded={filtersOpen}
        aria-controls={FILTERS_PANEL_ID}
        aria-label={activeFilterCount > 0 ? `筛选，${activeFilterCount} 项已生效` : '筛选'}
        onClick={() => setFiltersOpen((open) => !open)}
      >
        <SlidersHorizontal aria-hidden="true" />
        筛选
        {activeFilterCount > 0 && (
          // 收起时也能从按钮上看到有几项筛选在生效；名称由按钮的 aria-label 统一给出。
          <span
            aria-hidden="true"
            className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-5 font-medium text-primary-foreground tabular-nums"
          >
            {activeFilterCount}
          </span>
        )}
      </Button>
    ),
    create: (
      <Button
        key="create"
        ref={createButtonRef}
        className="order-3 h-9 shrink-0 touch-manipulation px-3.5 sm:ml-auto sm:h-8 sm:px-2.5 lg:order-5"
        onClick={onCreate}
      >
        <Plus aria-hidden="true" />
        新建账号
      </Button>
    ),
    panel: (
      <div key="panel" id={FILTERS_PANEL_ID} className={accountFiltersPanelClassName(filtersOpen)}>
        <Select
          value={tag === null ? 'all' : `${TAG_PREFIX}${tag}`}
          onValueChange={(value) =>
            onTagChange(value.startsWith(TAG_PREFIX) ? value.slice(TAG_PREFIX.length) : null)
          }
        >
          <SelectTrigger
            ref={tagTriggerRef}
            className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-44 lg:order-2 [&>span]:min-w-0 [&>span]:truncate"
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
            ref={statusTriggerRef}
            className="h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-36 lg:order-3 [&>span]:min-w-0 [&>span]:truncate"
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
      </div>
    ),
    summary: activeFilterSummary ? (
      // 窄屏收起时这里仍显示生效摘要与清除入口；lg 起回到原有桌面顺序（筛选之后、新建之前）。
      <div
        key="summary"
        role="status"
        className="order-5 flex w-full min-w-0 items-center gap-2 text-xs text-muted-foreground lg:order-4 lg:w-auto"
      >
        <span className="min-w-0 truncate" title={activeFilterSummary}>
          {activeFilterSummary}
        </span>
        {onClearFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            // 移动端把点击热区做到 40px 高，避免只能点到一小段文字；桌面沿用紧凑高度。
            className="h-10 shrink-0 touch-manipulation px-2.5 text-xs text-muted-foreground hover:text-foreground lg:h-8"
            onClick={onClearFilters}
          >
            清除筛选
          </Button>
        )}
      </div>
    ) : null,
  }

  return (
    <div
      className="mb-4 flex flex-wrap items-center gap-2"
      onFocus={rememberFocus}
      onBlur={forgetFocusAfterLeaving}
    >
      {accountToolbarOrder(desktopLayout).map((block) => blocks[block])}

      {tagsQuery.isError && (
        <span
          className="order-last flex w-full items-center gap-2 text-xs text-destructive"
          role="alert"
        >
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
