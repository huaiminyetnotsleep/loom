import type { Ref } from 'react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { accountRowLabel } from '@/components/accounts/account-label'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import { FilterableSelect } from '@/components/shared/FilterableSelect'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import type { AccountRow, SiteListRow } from '@/api'
import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import {
  canQuickCreateAccount,
  getLinkAccountId,
  getLinkSiteId,
  isSelectedSiteDeleted,
  keepAccountAfterSiteChange,
} from './domain-form'
import type { DomainFormValues, DomainLinkGroup } from './domain-form'
import type { DomainLinkFieldPath } from './domain-errors'

/** 站点或账号下拉的一个选项：id 加显示文案（停用的带标注）。 */
interface LinkOption {
  id: number
  label: string
}

/** 「无」选项的固定取值；下拉的受控值在其与编号字符串之间切换。 */
const NONE_VALUE = 'none'

/**
 * 合并控件尾部的「+」：无独立边框的幽灵图标按钮，绝对定位在触发器尾部（宽高 28px，
 * 上/下/右各内缩 2px，圆角与触发器外圆角同心），左侧一条 1px 淡分隔线。
 * 触发器右侧内边距 pr-9（36px）让下拉箭头止于分隔线左侧。
 */
const PLUS_BUTTON_CLASSES =
  'absolute inset-y-0.5 right-0.5 text-muted-foreground before:absolute before:inset-y-1 before:left-0 before:w-px before:bg-border active:translate-y-0!'

/** 禁用态（aria-disabled + 点击拦截）：只淡化图标与分隔线（不整体 opacity，焦点环保持完整），并去掉悬停底色。 */
const PLUS_BUTTON_DISABLED_CLASSES =
  'cursor-not-allowed [&_svg]:text-muted-foreground/50 before:opacity-50 hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent'

const GROUPS: {
  key: DomainLinkGroup
  title: string
  siteAriaLabel: string
  accountAriaLabel: string
  newSiteAriaLabel: string
  newAccountAriaLabel: string
  sitePath: DomainLinkFieldPath
  accountPath: DomainLinkFieldPath
}[] = [
  {
    key: 'registrar',
    title: '注册商',
    siteAriaLabel: '注册商站点',
    accountAriaLabel: '注册商账号',
    newSiteAriaLabel: '新建注册商站点',
    newAccountAriaLabel: '新建注册商账号',
    sitePath: 'registrar_site_id',
    accountPath: 'registrar_account_id',
  },
  {
    key: 'dns',
    title: 'DNS',
    siteAriaLabel: 'DNS 站点',
    accountAriaLabel: 'DNS 账号',
    newSiteAriaLabel: '新建 DNS 站点',
    newAccountAriaLabel: '新建 DNS 账号',
    sitePath: 'dns_site_id',
    accountPath: 'dns_account_id',
  },
]

/** 站点候选：只列启用的站点，保持整表顺序。 */
export function activeSiteOptions(sites: readonly SiteListRow[]): LinkOption[] {
  return sites.filter((site) => site.is_active).map((site) => ({ id: site.id, label: site.name }))
}

/** 域名自带的账号概要的显示名：与行标签同规则，名称缺失或与登录账号一致时用登录账号。 */
function accountRefLabel(account: Pick<DomainAccountRef, 'name' | 'identifier'>): string {
  return account.name && account.name !== account.identifier ? account.name : account.identifier
}

/**
 * 在候选末尾补上当前已选但不在候选里的站点。候选可用时：整表里找到的必然已停用
 * （候选只列启用站点），标注「已停用」；整表里也没有（已被删除，与快捷新建账号的
 * 拦截共用 isSelectedSiteDeleted 判定）的标「已删除」，有域名自带概要名的用概要名，
 * 否则用编号兜底。候选还没加载完或加载失败时改用域名自带的概要名原样显示，不加
 * 停用/删除标注。
 */
export function withSelectedSitePadded(
  options: LinkOption[],
  sites: readonly SiteListRow[],
  currentId: number | null,
  summary: DomainSiteRef | null,
  candidatesReady: boolean,
): LinkOption[] {
  if (currentId === null || options.some((option) => option.id === currentId)) return options
  if (!candidatesReady) {
    const label = summary?.id === currentId ? summary.name : `站点 #${currentId}`
    return [...options, { id: currentId, label }]
  }
  if (isSelectedSiteDeleted(sites, currentId, candidatesReady)) {
    const label =
      summary?.id === currentId ? `${summary.name}（已删除）` : `站点 #${currentId}（已删除）`
    return [...options, { id: currentId, label }]
  }
  const current = sites.find((site) => site.id === currentId)
  if (!current) return options
  return [...options, { id: current.id, label: `${current.name}（已停用）` }]
}

/** 账号候选：挂了该站点的账号加上一个站点都没挂的账号，只列启用的。 */
export function accountOptionsForSite(
  accounts: readonly AccountRow[],
  siteId: number | null,
): LinkOption[] {
  if (siteId === null) return []
  return accounts
    .filter(
      (account) =>
        account.is_active && (account.site_ids.length === 0 || account.site_ids.includes(siteId)),
    )
    .map((account) => ({ id: account.id, label: accountRowLabel(account) }))
}

/**
 * 在候选末尾补上当前已选但不在候选里的账号。候选可用时：整表里找到的按启停标注
 * 「已停用」，整表里也没有（已被删除）的标「已删除」（有域名自带概要名的用概要
 * 名，否则用编号兜底）。候选还没加载完或加载失败时改用域名自带的概要名原样显示，
 * 不加标注。
 */
export function withSelectedAccountPadded(
  options: LinkOption[],
  accounts: readonly AccountRow[],
  currentId: number | null,
  summary: DomainAccountRef | null,
  candidatesReady: boolean,
): LinkOption[] {
  if (currentId === null || options.some((option) => option.id === currentId)) return options
  if (!candidatesReady) {
    const label = summary?.id === currentId ? accountRefLabel(summary) : `账号 #${currentId}`
    return [...options, { id: currentId, label }]
  }
  const current = accounts.find((account) => account.id === currentId)
  if (!current) {
    const label =
      summary?.id === currentId
        ? `${accountRefLabel(summary)}（已删除）`
        : `账号 #${currentId}（已删除）`
    return [...options, { id: currentId, label }]
  }
  // 账号候选还按「挂了该站点」过滤：启用但没挂当前站点的账号也走这里，不加标注。
  const label = current.is_active
    ? accountRowLabel(current)
    : `${accountRowLabel(current)}（已停用）`
  return [...options, { id: current.id, label }]
}

/** 同一区域的站点与账号候选失败文案：同时失败合并成一条，都未失败返回 null。 */
function candidateFailureTitle(sitesError: boolean, accountsError: boolean): string | null {
  if (sitesError && accountsError) return '站点与账号候选加载失败。'
  if (sitesError) return '站点候选加载失败。'
  if (accountsError) return '账号候选加载失败。'
  return null
}

/** 下拉选项：固定「无」在前，候选编号转字符串作为取值。 */
function toSelectOptions(options: readonly LinkOption[]) {
  return [
    { value: NONE_VALUE, label: '无' },
    ...options.map((option) => ({ value: String(option.id), label: option.label })),
  ]
}

/** 下拉尾部合并的「+」：幽灵图标按钮加悬停提示，禁用时用 aria-disabled 并在回调里拦截。 */
function PlusButton({
  buttonRef,
  ariaLabel,
  disabled,
  tooltip,
  onClick,
}: {
  buttonRef?: Ref<HTMLButtonElement>
  ariaLabel: string
  disabled: boolean
  tooltip: string
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={ariaLabel}
          aria-disabled={disabled || undefined}
          className={cn(PLUS_BUTTON_CLASSES, disabled && PLUS_BUTTON_DISABLED_CLASSES)}
          onClick={() => {
            if (disabled) return
            onClick()
          }}
        >
          <Plus aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

export interface DomainLinkFieldsProps {
  /** 表单值里的四个关联编号。 */
  values: Pick<
    DomainFormValues,
    'registrarSiteId' | 'registrarAccountId' | 'dnsSiteId' | 'dnsAccountId'
  >
  /** 域名自带的四个关联概要（编辑取域名、以此新建取模板）；候选不可用时显示已选项用。 */
  summaries: {
    registrarSite: DomainSiteRef | null
    registrarAccount: DomainAccountRef | null
    dnsSite: DomainSiteRef | null
    dnsAccount: DomainAccountRef | null
  }
  /** 400 `details` 归位到下拉的错误文案；键是关联字段的请求体 path。 */
  errors: Partial<Record<DomainLinkFieldPath, string>>
  /** 用户改了某一组的站点；换站点后的账号清理由组件判断后经 onAccountChange 追加发出。 */
  onSiteChange: (group: DomainLinkGroup, siteId: number | null) => void
  /** 用户改了某一组的账号，或换站点连带清掉了原选账号。 */
  onAccountChange: (group: DomainLinkGroup, accountId: number | null) => void
  /** 已合并本次快捷新建行的站点候选；整表行权威，本地创建行只在创建后刷新未落地前补齐。 */
  sites: readonly SiteListRow[]
  /** 已合并本次快捷新建行的账号候选。 */
  accounts: readonly AccountRow[]
  /** 站点候选是否已就绪（数据已返回且没有失败）；未就绪时已选项按域名概要显示。 */
  sitesReady: boolean
  /** 账号候选是否已就绪。 */
  accountsReady: boolean
  /** 站点候选查询是否失败。 */
  sitesError: boolean
  /** 账号候选查询是否失败。 */
  accountsError: boolean
  /** 站点候选手动重试进行中；无缓存初次失败重试期间 sitesError 会短暂变 false。 */
  sitesRetrying?: boolean
  /** 账号候选手动重试进行中；无缓存初次失败重试期间 accountsError 会短暂变 false。 */
  accountsRetrying?: boolean
  onRetrySites: () => void
  onRetryAccounts: () => void
  /** 域名保存中：拦截新建入口；+ 按钮用 aria-disabled 而不是原生 disabled，避免丢焦点。 */
  saving?: boolean
  /** 点击某组站点旁的 +：由表单打开对应组的快捷新建站点子弹窗。 */
  onNewSite: (group: DomainLinkGroup) => void
  /** 点击某组账号旁的 +：由表单打开对应组的快捷新建账号子弹窗。 */
  onNewAccount: (group: DomainLinkGroup) => void
  /** 四个 + 按钮的引用：子弹窗关闭后焦点回到打开它的对应按钮。 */
  newSiteButtonRefs?: Partial<Record<DomainLinkGroup, Ref<HTMLButtonElement>>>
  newAccountButtonRefs?: Partial<Record<DomainLinkGroup, Ref<HTMLButtonElement>>>
}

/**
 * 域名表单的「站点 + 账号」关联下拉，注册商与 DNS 各一组。候选由外层表单统一合并
 * 快捷新建的临时行后传入，两组共用。没选站点时账号下拉与 + 按钮禁用并提示「先选站点」
 * （可读名称一并带上原因，读屏才读得到）；已选站点被确认删除时账号 + 同样不可用并
 * 提示「先重选站点」（加载中、刷新失败、停用或刚新建待同步的站点不算删除）。换站点后
 * 原选账号按 keepAccountAfterSiteChange 决定去留；候选还没加载完或加载失败时，已选项
 * 改用域名自带的概要名显示。每个下拉右侧的 + 打开新建站点/账号子弹窗，保存域名期间
 * 以 aria-disabled 配合点击拦截。
 */
export function DomainLinkFields({
  values,
  summaries,
  errors,
  onSiteChange,
  onAccountChange,
  sites,
  accounts,
  sitesReady,
  accountsReady,
  sitesError,
  accountsError,
  sitesRetrying = false,
  accountsRetrying = false,
  onRetrySites,
  onRetryAccounts,
  saving = false,
  onNewSite,
  onNewAccount,
  newSiteButtonRefs,
  newAccountButtonRefs,
}: DomainLinkFieldsProps) {
  const handleSiteChange = (group: DomainLinkGroup, nextSiteId: number | null) => {
    onSiteChange(group, nextSiteId)
    // 换站点后原选账号挂了站点而新站点不在其中（或站点改回「无」）时连带清空；
    // 由这里判断并追加回调，表单只收两次独立的值变更。
    const accountId = getLinkAccountId(values, group)
    if (accountId === null) return
    const account = accounts.find((item) => item.id === accountId) ?? null
    if (!keepAccountAfterSiteChange(account, nextSiteId)) onAccountChange(group, null)
  }

  // 无缓存初次失败重试期间 isError 会立刻变 false：手动重试中的失败项仍按失败展示，
  // 直到查询成功、失败或本轮重试结束。
  const sitesFailed = sitesError || sitesRetrying
  const accountsFailed = accountsError || accountsRetrying
  const candidateErrorTitle = candidateFailureTitle(sitesFailed, accountsFailed)
  const retryingCandidates = sitesRetrying || accountsRetrying

  // 同区域多项候选同时失败时只展示一条，点击只重试其中确实失败的查询；重复触发由
  // 各查询的重试状态同步拦截，进行中的那个不会因另一个先结束而被取消或重发。
  const retryFailedCandidates = () => {
    if (sitesError) onRetrySites()
    if (accountsError) onRetryAccounts()
  }

  return (
    <TooltipProvider delayDuration={150}>
      <div className="space-y-4">
        {candidateErrorTitle && (
          <QueryErrorState
            variant="compact"
            title={candidateErrorTitle}
            onRetry={retryFailedCandidates}
            retrying={retryingCandidates}
          />
        )}
        {GROUPS.map((group) => {
          const siteId = getLinkSiteId(values, group.key)
          const accountId = getLinkAccountId(values, group.key)
          const siteSummary =
            group.key === 'registrar' ? summaries.registrarSite : summaries.dnsSite
          const accountSummary =
            group.key === 'registrar' ? summaries.registrarAccount : summaries.dnsAccount
          const siteOptions = withSelectedSitePadded(
            activeSiteOptions(sites),
            sites,
            siteId,
            siteSummary,
            sitesReady,
          )
          const accountOptions = withSelectedAccountPadded(
            accountOptionsForSite(accounts, siteId),
            accounts,
            accountId,
            accountSummary,
            accountsReady,
          )
          const siteError = errors[group.sitePath]
          const accountError = errors[group.accountPath]
          const siteErrorId = `domain-form-${group.key}-site-error`
          const accountErrorId = `domain-form-${group.key}-account-error`
          const newSiteDisabled = saving
          const siteDeleted = isSelectedSiteDeleted(sites, siteId, sitesReady)
          const newAccountDisabled = saving || !canQuickCreateAccount(siteId, sites, sitesReady)
          const newSiteLabel = group.newSiteAriaLabel
          const newAccountLabel =
            siteId === null
              ? `${group.newAccountAriaLabel}，先选站点`
              : siteDeleted
                ? `${group.newAccountAriaLabel}，请先重选站点`
                : group.newAccountAriaLabel
          const newAccountHint =
            siteId === null
              ? '先选站点再新建账号'
              : siteDeleted
                ? '请先重选站点再新建账号'
                : group.newAccountAriaLabel

          return (
            <div key={group.key} className="space-y-1.5">
              <div className="text-sm leading-none font-medium">{group.title}</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="min-w-0 space-y-1">
                  {/* 触发器铺满整格并给右侧 + 让出内边距；+ 是触发器后面的兄弟按钮，
                      绝对定位盖在同一个边框控件的尾部（左边淡分隔线），不嵌套进 trigger。 */}
                  <div className="relative min-w-0">
                    <FilterableSelect
                      id={`domain-form-${group.key}-site`}
                      ariaLabel={group.siteAriaLabel}
                      ariaInvalid={Boolean(siteError)}
                      ariaDescribedBy={siteError ? siteErrorId : undefined}
                      className="w-full min-w-0 pl-2.5 pr-9"
                      options={toSelectOptions(siteOptions)}
                      value={siteId === null ? NONE_VALUE : String(siteId)}
                      onValueChange={(next) =>
                        handleSiteChange(group.key, next === NONE_VALUE ? null : Number(next))
                      }
                      placeholder="无"
                    />
                    <PlusButton
                      buttonRef={newSiteButtonRefs?.[group.key]}
                      ariaLabel={newSiteLabel}
                      disabled={newSiteDisabled}
                      tooltip={newSiteLabel}
                      onClick={() => onNewSite(group.key)}
                    />
                  </div>
                  {siteError && (
                    <p id={siteErrorId} className="text-sm text-destructive">
                      {siteError}
                    </p>
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="relative min-w-0">
                    <FilterableSelect
                      id={`domain-form-${group.key}-account`}
                      ariaLabel={
                        siteId === null
                          ? `${group.accountAriaLabel}，先选站点`
                          : group.accountAriaLabel
                      }
                      ariaInvalid={Boolean(accountError)}
                      ariaDescribedBy={accountError ? accountErrorId : undefined}
                      className="w-full min-w-0 pl-2.5 pr-9"
                      disabled={siteId === null}
                      options={toSelectOptions(accountOptions)}
                      // 没选站点时账号下拉整体禁用：值置为 null 让触发器直接显示占位文案，
                      // 保证「先选站点」在静态标记里可见（选了站点时占位是「无」）。
                      value={
                        siteId === null ? null : accountId === null ? NONE_VALUE : String(accountId)
                      }
                      onValueChange={(next) =>
                        onAccountChange(group.key, next === NONE_VALUE ? null : Number(next))
                      }
                      placeholder={siteId === null ? '先选站点' : '无'}
                    />
                    <PlusButton
                      buttonRef={newAccountButtonRefs?.[group.key]}
                      ariaLabel={newAccountLabel}
                      disabled={newAccountDisabled}
                      tooltip={newAccountHint}
                      onClick={() => onNewAccount(group.key)}
                    />
                  </div>
                  {accountError && (
                    <p id={accountErrorId} className="text-sm text-destructive">
                      {accountError}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </TooltipProvider>
  )
}
