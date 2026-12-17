import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, ReactNode, Ref, RefObject } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  listAccountEmails,
  listAccountSites,
  listAccountTags,
} from '@/api'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ListSearchInput } from '@/components/shared/ListSearchInput'
import { ListFacetSelect } from '@/components/shared/ListFacetSelect'
import { ACTIVE_FILTER_OPTIONS, ListStatusSelect } from '@/components/shared/ListStatusSelect'
import { ListQueryErrorRow } from '@/components/shared/ListQueryErrorRow'
import type { AccountActiveFilter } from './account-list-query'

/** 标签下拉把「全部标签」与标签名区分开；标签名本身可能含任意字符。 */
const TAG_PREFIX = 'tag:'
/** 站点下拉按站点编号取值：取值是编号的字符串形式。 */
const SITE_PREFIX = 'site:'
/** 选中的站点已不在候选里（没了账号或被删）时的固定文案；下拉补位与摘要共用。 */
const SITE_MISSING_LABEL = '站点（已无账号）'
/** 邮箱下拉把「全部邮箱」与邮箱区分开；取值是候选邮箱的小写形式。 */
const EMAIL_PREFIX = 'email:'
/** 选中的邮箱已不在候选里（再没有账号用它）时的固定文案；下拉补位与摘要共用。 */
const EMAIL_MISSING_LABEL = '邮箱（已无账号）'

const ACTIVE_FILTER_LABEL: Record<Exclude<AccountActiveFilter, 'all'>, string> = {
  active: '启用',
  inactive: '已停用',
}

/**
 * 生效中的标签、站点、邮箱与状态筛选摘要；四者都未设置时为 null。
 * 站点部分由调用方按选中站点组装成「站点「名称」」；站点已无账号时是「站点（已无账号）」。
 * 搜索词不在这里提示：搜索框本身可见，也有自己的清除按钮。
 */
export function describeActiveFilters(
  tag: string | null,
  sitePart: string | null,
  emailPart: string | null,
  active: AccountActiveFilter,
): string | null {
  const parts: string[] = []
  if (tag !== null) parts.push(`标签「${tag}」`)
  if (sitePart !== null) parts.push(sitePart)
  if (emailPart !== null) parts.push(emailPart)
  if (active !== 'all') parts.push(ACTIVE_FILTER_LABEL[active])
  return parts.length > 0 ? `已筛选：${parts.join(' · ')}` : null
}

/** 折叠面板的 id，供窄屏筛选按钮的 aria-controls 引用。 */
const FILTERS_PANEL_ID = 'account-filters'

/** 生效中的筛选面数量（标签、站点、邮箱、状态），用于窄屏折叠按钮上的计数。 */
export function countActiveFilters(
  tag: string | null,
  site: number | null,
  email: string | null,
  active: AccountActiveFilter,
): number {
  return (
    (tag !== null ? 1 : 0) +
    (site !== null ? 1 : 0) +
    (email !== null ? 1 : 0) +
    (active !== 'all' ? 1 : 0)
  )
}

/**
 * 窄屏筛选面板的显示类：默认收起，展开时铺满一行（标签与状态各半行、邮箱与站点各占一行）；
 * lg 起用 contents 摊平，让四个下拉回到桌面工具栏的同一行，保持原有布局。
 */
export function accountFiltersPanelClassName(open: boolean): string {
  return cn(
    'order-4 flex w-full min-w-0 flex-wrap items-center gap-2 lg:contents',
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

/** 筛选面板内四个下拉的标识；键盘顺序跟随 DOM，必须与对应断点的视觉顺序一致。 */
export type AccountFiltersPanelControl = 'tag' | 'site' | 'email' | 'status'

/**
 * 窄屏视觉是标签与状态共第一行、邮箱与站点各自独占一行（< sm 依次铺满整行，
 * sm 到 lg 之间四个 w-44 下拉自动换行成「标签 · 状态 · 邮箱」加「站点」两行），
 * 桌面是标签、站点、邮箱、状态同一行；两种顺序不同，面板内同样按断点决定
 * DOM 顺序，与工具栏顶层保持同一做法。
 */
export function accountFiltersPanelOrder(desktopLayout: boolean): AccountFiltersPanelControl[] {
  return desktopLayout ? ['tag', 'site', 'email', 'status'] : ['tag', 'status', 'email', 'site']
}

/**
 * 断点切换后原筛选控件被隐藏时，焦点应转交的可见控件；null 表示不接管。
 * 窄屏收起面板时标签/站点/邮箱/状态不可见，转到「筛选」按钮；桌面隐藏筛选按钮时转到标签下拉。
 */
export function resolveToolbarFocusFallback({
  desktopLayout,
  filtersOpen,
  focused,
}: {
  desktopLayout: boolean
  filtersOpen: boolean
  focused: 'toggle' | 'tag' | 'site' | 'email' | 'status'
}): 'toggle' | 'tag' | null {
  if (focused === 'toggle') return desktopLayout ? 'tag' : null
  // 标签/站点/邮箱/状态只有在窄屏面板收起时才会被隐藏。
  return !desktopLayout && !filtersOpen ? 'toggle' : null
}

export interface AccountToolbarProps {
  searchInput: string
  onSearchChange: (value: string) => void
  tag: string | null
  onTagChange: (tag: string | null) => void
  /** 按站点筛选的站点编号；null 表示全部站点。 */
  site: number | null
  onSiteChange: (site: number | null) => void
  /** 按邮箱筛选的邮箱（小写取值）；null 表示全部邮箱。 */
  email: string | null
  onEmailChange: (email: string | null) => void
  active: AccountActiveFilter
  onActiveChange: (active: AccountActiveFilter) => void
  /** 清除标签、站点、邮箱与状态筛选；提供时在有筛选时显示摘要与清除入口。 */
  onClearFilters?: () => void
  onCreate: () => void
  /** 新建按钮的 ref；对话框关闭后恢复焦点的兜底目标。 */
  createButtonRef?: Ref<HTMLButtonElement>
  /** 邮箱筛选触发器的 ref；页面在点击表格/卡片里的邮箱后把焦点移到它身上。 */
  emailTriggerRef?: RefObject<HTMLButtonElement | null>
  /** 是否使用桌面（lg 及以上）布局；与页面共用同一个媒体查询结果。 */
  desktopLayout: boolean
}

/** 账号页工具栏：搜索、标签筛选、站点筛选、邮箱筛选、启用筛选与新建入口。 */
export function AccountToolbar({
  searchInput,
  onSearchChange,
  tag,
  onTagChange,
  site,
  onSiteChange,
  email,
  onEmailChange,
  active,
  onActiveChange,
  onClearFilters,
  onCreate,
  createButtonRef,
  emailTriggerRef,
  desktopLayout,
}: AccountToolbarProps) {
  const tagsQuery = useQuery({ queryKey: accountTagsQueryKey, queryFn: listAccountTags })
  // 有账号的站点候选：下拉选项带账号数，按站点编号取值。
  const sitesQuery = useQuery({ queryKey: accountSitesQueryKey, queryFn: listAccountSites })
  // 出现过的邮箱候选：下拉选项带账号数；取值统一用小写，与邮箱筛选的小写形态一致。
  const emailsQuery = useQuery({ queryKey: accountEmailsQueryKey, queryFn: listAccountEmails })

  const tags = tagsQuery.data?.tags ?? []
  const sites = sitesQuery.data?.sites ?? []
  const siteOptions = sites.map(({ id, name, count }) => ({ name, count, value: String(id) }))
  const selectedSite = site === null ? undefined : sites.find((item) => item.id === site)
  const siteValue = site === null ? null : String(site)
  // 选中的站点已不在候选里（没了账号或被删）：下拉补一项，摘要显示「站点（已无账号）」。
  const siteMissingLabel = site === null || selectedSite ? undefined : SITE_MISSING_LABEL
  const siteSummaryPart =
    site === null ? null : selectedSite ? `站点「${selectedSite.name}」` : SITE_MISSING_LABEL

  const emails = emailsQuery.data?.emails ?? []
  const emailOptions = emails.map(({ email: name, count }) => ({
    name,
    count,
    value: name.toLowerCase(),
  }))
  const selectedEmailOption =
    email === null ? undefined : emailOptions.find((option) => option.value === email)
  // 选中的邮箱已不在候选里（再没有账号用它）：下拉补一项，摘要显示「邮箱（已无账号）」。
  const emailMissingLabel = email === null || selectedEmailOption ? undefined : EMAIL_MISSING_LABEL
  const emailSummaryPart =
    email === null
      ? null
      : selectedEmailOption
        ? `邮箱「${selectedEmailOption.name}」`
        : EMAIL_MISSING_LABEL

  const activeFilterSummary = describeActiveFilters(tag, siteSummaryPart, emailSummaryPart, active)
  const activeFilterCount = countActiveFilters(tag, site, email, active)
  // 窄屏筛选默认收起；切换只改本地显示状态，不动查询条件，也不触发列表请求。
  const [filtersOpen, setFiltersOpen] = useState(false)

  const toggleButtonRef = useRef<HTMLButtonElement | null>(null)
  const tagTriggerRef = useRef<HTMLButtonElement | null>(null)
  const siteTriggerRef = useRef<HTMLButtonElement | null>(null)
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
          : lastFocused === siteTriggerRef.current
            ? 'site'
            : lastFocused === emailTriggerRef?.current
              ? 'email'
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

  // 面板内四个下拉保持同一个实例与 key；断点切换只重排 DOM，不重复挂载、不丢已选筛选条件，
  // 触发器 ref 照常有效（焦点回退依赖它们）。
  const panelControls: Record<AccountFiltersPanelControl, ReactNode> = {
    tag: (
      <ListFacetSelect
        key="tag"
        prefix={TAG_PREFIX}
        options={tags}
        value={tag}
        onChange={onTagChange}
        allLabel="全部标签"
        ariaLabel="标签筛选"
        triggerRef={tagTriggerRef}
        className="order-1 lg:order-2"
      />
    ),
    site: (
      <ListFacetSelect
        key="site"
        prefix={SITE_PREFIX}
        options={siteOptions}
        value={siteValue}
        onChange={(next) => onSiteChange(next === null ? null : Number(next))}
        allLabel="全部站点"
        ariaLabel="站点筛选"
        missingLabel={siteMissingLabel}
        triggerRef={siteTriggerRef}
        className="order-4 w-full sm:w-44 lg:order-3"
      />
    ),
    email: (
      <ListFacetSelect
        key="email"
        prefix={EMAIL_PREFIX}
        options={emailOptions}
        value={email}
        onChange={onEmailChange}
        allLabel="全部邮箱"
        ariaLabel="邮箱筛选"
        missingLabel={emailMissingLabel}
        triggerRef={emailTriggerRef}
        className="order-3 w-full sm:w-44 lg:order-4"
      />
    ),
    status: (
      <ListStatusSelect
        key="status"
        options={ACTIVE_FILTER_OPTIONS}
        value={active}
        onChange={onActiveChange}
        triggerRef={statusTriggerRef}
        className="order-2 lg:order-5"
      />
    ),
  }

  // 每块控件保持同一个实例与 key；断点切换只移动 DOM 位置，不重复挂载、不重新请求候选。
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
        className="order-3 h-9 shrink-0 touch-manipulation px-3.5 sm:ml-auto sm:h-8 sm:px-2.5 lg:order-7"
        onClick={onCreate}
      >
        <Plus aria-hidden="true" />
        新建账号
      </Button>
    ),
    panel: (
      <div key="panel" id={FILTERS_PANEL_ID} className={accountFiltersPanelClassName(filtersOpen)}>
        {accountFiltersPanelOrder(desktopLayout).map((control) => panelControls[control])}
      </div>
    ),
    summary: activeFilterSummary ? (
      // 窄屏收起时这里仍显示生效摘要与清除入口；lg 起回到桌面顺序（筛选之后、新建之前）。
      <div
        key="summary"
        role="status"
        className="order-5 flex w-full min-w-0 items-center gap-2 text-xs text-muted-foreground lg:order-6 lg:w-auto"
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
        <ListQueryErrorRow
          message="标签列表加载失败。"
          onRetry={() => void tagsQuery.refetch()}
          className="order-last"
        />
      )}

      {sitesQuery.isError && (
        <ListQueryErrorRow
          message="站点列表加载失败。"
          onRetry={() => void sitesQuery.refetch()}
          className="order-last"
        />
      )}

      {emailsQuery.isError && (
        <ListQueryErrorRow
          message="邮箱列表加载失败。"
          onRetry={() => void emailsQuery.refetch()}
          className="order-last"
        />
      )}
    </div>
  )
}
