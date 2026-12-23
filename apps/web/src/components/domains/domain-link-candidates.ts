import type { AccountRow, SiteListRow, SiteRow } from '@/api'
import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import type { DomainFormValues } from './domain-form'

/** 本次域名表单会话里快捷新建成功的站点：创建响应行与整表成功更新次数基线。 */
export interface CreatedSiteCandidate {
  site: SiteRow
  /**
   * 创建响应到达、旧整表请求已取消且创建后刷新尚未启动时，未筛选整表站点查询的成功
   * 更新次数（dataUpdateCount）基线；整表计数超过它才代表已有创建后的权威快照。
   */
  tableUpdateCountAtCreation: number
}

/** 本次域名表单会话里快捷新建成功的账号：创建响应行与账号整表成功更新次数基线。 */
export interface CreatedAccountCandidate {
  account: AccountRow
  /** 含义同上，对应未筛选账号整表查询（`allAccountsQueryKey`）的成功更新次数基线。 */
  tableUpdateCountAtCreation: number
}

/**
 * 站点候选：整表行权威；某条本地新建站点的创建后刷新尚未成功写入（计数仍不超过
 * 创建基线）且整表里还没有同编号行时，把创建响应补在末尾用于显示与选择，不修改
 * 整表缓存本身。创建后的权威快照一旦落地（计数超过基线），本地候选立即退出，
 * 服务端没有返回的行随之视为已不存在。
 */
export function resolveSiteCandidates(
  tableSites: readonly SiteListRow[],
  createdSites: readonly CreatedSiteCandidate[],
  tableUpdateCount: number,
): SiteListRow[] {
  const knownIds = new Set(tableSites.map((site) => site.id))
  const pending: SiteListRow[] = []
  for (const { site, tableUpdateCountAtCreation } of createdSites) {
    if (knownIds.has(site.id) || tableUpdateCount > tableUpdateCountAtCreation) continue
    knownIds.add(site.id)
    // 列表行多出的账号数不参与域名关联候选显示；创建响应里的完整站点字段照传。
    pending.push({ ...site, account_count: 0 })
  }
  return [...tableSites, ...pending]
}

/** 账号候选：与站点候选同一规则，整表行权威，尚未被创建后成功刷新覆盖时补入本地创建行。 */
export function resolveAccountCandidates(
  tableAccounts: readonly AccountRow[],
  createdAccounts: readonly CreatedAccountCandidate[],
  tableUpdateCount: number,
): AccountRow[] {
  const knownIds = new Set(tableAccounts.map((account) => account.id))
  const pending: AccountRow[] = []
  for (const { account, tableUpdateCountAtCreation } of createdAccounts) {
    if (knownIds.has(account.id) || tableUpdateCount > tableUpdateCountAtCreation) continue
    knownIds.add(account.id)
    pending.push(account)
  }
  return [...tableAccounts, ...pending]
}

export interface DomainLinkSourceRefs {
  registrar_site: DomainSiteRef | null
  registrar_account: DomainAccountRef | null
  dns_site: DomainSiteRef | null
  dns_account: DomainAccountRef | null
}

export interface ResolvedDomainLinkSummaries {
  registrarSite: DomainSiteRef | null
  registrarAccount: DomainAccountRef | null
  dnsSite: DomainSiteRef | null
  dnsAccount: DomainAccountRef | null
}

function resolveSiteSummary(
  currentId: number | null,
  sourceSummary: DomainSiteRef | null | undefined,
  sites: readonly SiteListRow[],
): DomainSiteRef | null {
  if (currentId === null) return sourceSummary ?? null
  if (sourceSummary?.id === currentId) return sourceSummary
  const known = sites.find((site) => site.id === currentId)
  if (known) return { id: known.id, name: known.name }
  return null
}

function resolveAccountSummary(
  currentId: number | null,
  sourceSummary: DomainAccountRef | null | undefined,
  accounts: readonly AccountRow[],
): DomainAccountRef | null {
  if (currentId === null) return sourceSummary ?? null
  if (sourceSummary?.id === currentId) return sourceSummary
  const known = accounts.find((account) => account.id === currentId)
  if (known) return { id: known.id, name: known.name, identifier: known.identifier }
  return null
}

/**
 * 四个关联下拉的显示概要：优先沿用域名自带的概要（候选还没加载或加载失败时原样显示）；
 * 当前选中的是本次快捷新建、域名自带概要里没有的记录时，改用解析后的候选行（含临时
 * 创建行）的名称兜底，避免加载中或刷新前闪出「编号」。
 */
export function resolveLinkSummaries(
  values: Pick<
    DomainFormValues,
    'registrarSiteId' | 'registrarAccountId' | 'dnsSiteId' | 'dnsAccountId'
  >,
  source: DomainLinkSourceRefs | null | undefined,
  sites: readonly SiteListRow[],
  accounts: readonly AccountRow[],
): ResolvedDomainLinkSummaries {
  return {
    registrarSite: resolveSiteSummary(values.registrarSiteId, source?.registrar_site, sites),
    registrarAccount: resolveAccountSummary(
      values.registrarAccountId,
      source?.registrar_account,
      accounts,
    ),
    dnsSite: resolveSiteSummary(values.dnsSiteId, source?.dns_site, sites),
    dnsAccount: resolveAccountSummary(values.dnsAccountId, source?.dns_account, accounts),
  }
}

export interface FixedSiteCandidate {
  id: number
  name?: string
}

/**
 * 账号子弹窗固定关联的站点：编号取当前组已选站点，名称优先用候选行（含刚快捷新建
 * 的站点），其次用域名自带概要里匹配的站点名；都拿不到时省略名称，由站点选择器
 * 退回编号显示。
 */
export function resolveFixedSite(
  siteId: number | null,
  sites: readonly SiteListRow[],
  summary: DomainSiteRef | null | undefined,
): FixedSiteCandidate | null {
  if (siteId === null) return null
  const known = sites.find((site) => site.id === siteId)
  if (known) return { id: siteId, name: known.name }
  if (summary?.id === siteId) return { id: siteId, name: summary.name }
  return { id: siteId }
}
