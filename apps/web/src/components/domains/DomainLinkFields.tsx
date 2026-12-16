import { accountRowLabel } from '@/components/accounts/account-label'
import { useAccountAllAccounts } from '@/components/accounts/use-account-all'
import { useSiteAllSites } from '@/components/sites/use-site-all'
import { ListQueryErrorRow } from '@/components/shared/ListQueryErrorRow'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { AccountRow, SiteListRow } from '@/api'
import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import { keepAccountAfterSiteChange } from './domain-form'
import type { DomainFormValues, DomainLinkGroup } from './domain-form'
import type { DomainLinkFieldPath } from './domain-errors'

/** 站点或账号下拉的一个选项：id 加显示文案（停用的带标注）。 */
interface LinkOption {
  id: number
  label: string
}

/** 「无」选项的固定取值；下拉的受控值在其与编号字符串之间切换。 */
const NONE_VALUE = 'none'

const GROUPS: {
  key: DomainLinkGroup
  title: string
  siteAriaLabel: string
  accountAriaLabel: string
  sitePath: DomainLinkFieldPath
  accountPath: DomainLinkFieldPath
}[] = [
  {
    key: 'registrar',
    title: '注册商',
    siteAriaLabel: '注册商站点',
    accountAriaLabel: '注册商账号',
    sitePath: 'registrar_site_id',
    accountPath: 'registrar_account_id',
  },
  {
    key: 'dns',
    title: 'DNS',
    siteAriaLabel: 'DNS 站点',
    accountAriaLabel: 'DNS 账号',
    sitePath: 'dns_site_id',
    accountPath: 'dns_account_id',
  },
]

/** 站点候选：只列启用的站点，保持整表顺序。 */
export function activeSiteOptions(sites: SiteListRow[]): LinkOption[] {
  return sites.filter((site) => site.is_active).map((site) => ({ id: site.id, label: site.name }))
}

/** 域名自带的账号概要的显示名：与行标签同规则，名称缺失或与登录账号一致时用登录账号。 */
function accountRefLabel(account: Pick<DomainAccountRef, 'name' | 'identifier'>): string {
  return account.name && account.name !== account.identifier ? account.name : account.identifier
}

/**
 * 在候选末尾补上当前已选但不在候选里的站点。候选可用时：整表里找到的必然已停用
 * （候选只列启用站点），标注「已停用」；整表里也没有（已被删除）的标「已删除」，
 * 有域名自带概要名的用概要名，否则用编号兜底。候选还没加载完或加载失败时改用
 * 域名自带的概要名原样显示，不加停用/删除标注。
 */
export function withSelectedSitePadded(
  options: LinkOption[],
  sites: SiteListRow[],
  currentId: number | null,
  summary: DomainSiteRef | null,
  candidatesReady: boolean,
): LinkOption[] {
  if (currentId === null || options.some((option) => option.id === currentId)) return options
  if (!candidatesReady) {
    const label = summary?.id === currentId ? summary.name : `站点 #${currentId}`
    return [...options, { id: currentId, label }]
  }
  const current = sites.find((site) => site.id === currentId)
  if (current) return [...options, { id: current.id, label: `${current.name}（已停用）` }]
  const label =
    summary?.id === currentId ? `${summary.name}（已删除）` : `站点 #${currentId}（已删除）`
  return [...options, { id: currentId, label }]
}

/** 账号候选：挂了该站点的账号加上一个站点都没挂的账号，只列启用的。 */
export function accountOptionsForSite(accounts: AccountRow[], siteId: number | null): LinkOption[] {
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
  accounts: AccountRow[],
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

export interface DomainLinkFieldsProps {
  /** 所属弹窗是否打开；只在打开时请求整表候选。 */
  open: boolean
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
}

/**
 * 域名表单的「站点 + 账号」关联下拉，注册商与 DNS 各一组：站点整表与账号整表
 * 候选只在弹窗打开时请求，两组共用。没选站点时账号下拉禁用并提示「先选站点」
 * （可读名称一并带上原因，读屏才读得到）；换站点后原选账号按
 * keepAccountAfterSiteChange 决定去留；候选还没加载完或加载失败时，已选项改用
 * 域名自带的概要名显示。
 */
export function DomainLinkFields({
  open,
  values,
  summaries,
  errors,
  onSiteChange,
  onAccountChange,
}: DomainLinkFieldsProps) {
  const sitesQuery = useSiteAllSites({ filters: {}, enabled: open })
  const accountsQuery = useAccountAllAccounts({ enabled: open })
  const sites = sitesQuery.data?.sites ?? []
  const accounts = accountsQuery.data?.rows ?? []
  // 候选可用（数据已返回且没有失败）才按候选判定停用/删除；加载中或加载失败时
  // 改用域名自带的概要显示已选项。
  const sitesReady = sitesQuery.data !== undefined && !sitesQuery.isError
  const accountsReady = accountsQuery.data !== undefined && !accountsQuery.isError

  const handleSiteChange = (group: DomainLinkGroup, nextSiteId: number | null) => {
    onSiteChange(group, nextSiteId)
    // 换站点后原选账号挂了站点而新站点不在其中（或站点改回「无」）时连带清空；
    // 由这里判断并追加回调，表单只收两次独立的值变更。
    const accountId = group === 'registrar' ? values.registrarAccountId : values.dnsAccountId
    if (accountId === null) return
    const account = accounts.find((item) => item.id === accountId) ?? null
    if (!keepAccountAfterSiteChange(account, nextSiteId)) onAccountChange(group, null)
  }

  return (
    <div className="space-y-4">
      {sitesQuery.isError && (
        <ListQueryErrorRow message="站点候选加载失败。" onRetry={() => void sitesQuery.refetch()} />
      )}
      {accountsQuery.isError && (
        <ListQueryErrorRow
          message="账号候选加载失败。"
          onRetry={() => void accountsQuery.refetch()}
        />
      )}
      {GROUPS.map((group) => {
        const siteId = group.key === 'registrar' ? values.registrarSiteId : values.dnsSiteId
        const accountId =
          group.key === 'registrar' ? values.registrarAccountId : values.dnsAccountId
        const siteSummary = group.key === 'registrar' ? summaries.registrarSite : summaries.dnsSite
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

        return (
          <div key={group.key} className="space-y-1.5">
            <div className="text-sm leading-none font-medium">{group.title}</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Select
                  value={siteId === null ? NONE_VALUE : String(siteId)}
                  onValueChange={(next) =>
                    handleSiteChange(group.key, next === NONE_VALUE ? null : Number(next))
                  }
                >
                  <SelectTrigger
                    id={`domain-form-${group.key}-site`}
                    aria-label={group.siteAriaLabel}
                    aria-invalid={siteError ? true : undefined}
                    aria-describedby={siteError ? siteErrorId : undefined}
                    className="w-full"
                  >
                    <SelectValue placeholder="无" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>无</SelectItem>
                    {siteOptions.map((option) => (
                      <SelectItem key={option.id} value={String(option.id)} title={option.label}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {siteError && (
                  <p id={siteErrorId} className="text-sm text-destructive">
                    {siteError}
                  </p>
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <Select
                  value={accountId === null ? NONE_VALUE : String(accountId)}
                  onValueChange={(next) =>
                    onAccountChange(group.key, next === NONE_VALUE ? null : Number(next))
                  }
                  disabled={siteId === null}
                >
                  <SelectTrigger
                    id={`domain-form-${group.key}-account`}
                    aria-label={
                      siteId === null
                        ? `${group.accountAriaLabel}，先选站点`
                        : group.accountAriaLabel
                    }
                    aria-invalid={accountError ? true : undefined}
                    aria-describedby={accountError ? accountErrorId : undefined}
                    className="w-full"
                  >
                    {/* SSR 下 SelectValue 的占位不渲染：禁用态直接给提示文本，
                        保证「先选站点」在首屏标记里可见。 */}
                    {siteId === null ? (
                      <span className="pointer-events-none text-muted-foreground">先选站点</span>
                    ) : (
                      <SelectValue placeholder="无" />
                    )}
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>无</SelectItem>
                    {accountOptions.map((option) => (
                      <SelectItem key={option.id} value={String(option.id)} title={option.label}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
  )
}
