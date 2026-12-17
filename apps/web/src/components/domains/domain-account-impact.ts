import { fetchAllPages } from '@/components/shared/all-pages'
import { listAccounts, listDomains } from '@/api'
import type { AccountRow, DomainRow } from '@/api'

/** 排查影响时每页取服务器允许的最大条数，减少分页请求次数。 */
export const ACCOUNT_IMPACT_PAGE_SIZE = 100
export const DOMAIN_IMPACT_PAGE_SIZE = 100

/**
 * 新建站点尚未创建、还没有真实 id 时用于推算账号新站点集合的占位值。
 * 真实站点 id 都是正整数，因此它不会命中任何已有站点上的域名关联。
 */
export const UNCREATED_SITE_ID = 0

export const SITE_IMPACT_ROSTER_CHANGED_MESSAGE =
  '这个站点的账号名单已在别处发生变化，请关闭后重新打开再修改。'
export const SITE_IMPACT_ACCOUNT_MISSING_MESSAGE = '部分账号已不存在，请关闭后重新打开再修改。'
export const DOMAIN_IMPACT_CHECK_FAILED_MESSAGE = '无法确认域名账号变化，请重试。'

/** 站点名单与最新服务端数据不一致时的安全拦截错误。 */
export class SiteImpactBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SiteImpactBlockedError'
  }
}

/** 账号概要：表单、域名引用与账号列表里都具备的最小字段。 */
export interface DomainImpactAccount {
  id: number
  name: string | null
  identifier: string
}

/** 确认弹窗展示的一条受影响域名；同域名的两组关联合并在一条里。 */
export interface DomainImpactEntry {
  domainId: number
  domainName: string
  registrarAccount: DomainImpactAccount | null
  dnsAccount: DomainImpactAccount | null
}

/** 影响计算需要的域名字段子集，便于用纯函数测试。 */
export interface DomainImpactDomain {
  id: number
  name: string
  registrar_site_id: number | null
  registrar_account_id: number | null
  registrar_account: DomainImpactAccount | null
  dns_site_id: number | null
  dns_account_id: number | null
  dns_account: DomainImpactAccount | null
}

/** 一个受改动账号保存后的完整站点集合。 */
export interface AffectedAccountSites {
  account: DomainImpactAccount
  newSiteIds: readonly number[]
}

export interface AccountDomainImpactInput {
  account: Pick<AccountRow, 'id' | 'name' | 'identifier'>
  nextSiteIds: readonly number[]
}

export interface SiteDomainImpactInput {
  /** 编辑已有站点时为站点 id；新建站点时为 null。 */
  editingSiteId: number | null
  /** 打开站点表单时服务端已有的账号名单。 */
  baselineAccountIds: readonly number[]
  /** 本次准备提交给站点账号接口的完整账号名单。 */
  draftAccountIds: readonly number[]
}

export type SiteDomainImpactPlan =
  | { kind: 'no_impact' }
  | { kind: 'confirm'; impacts: DomainImpactEntry[] }
  | {
      kind: 'blocked'
      reason: 'roster_changed' | 'account_missing'
      message: string
    }

/** 账号显示文案：名称与登录账号不同时写「名称（登录账号）」，否则只写一次。 */
export function domainImpactAccountLabel(account: DomainImpactAccount): string {
  const name = account.name?.trim()
  if (!name || name === account.identifier) return account.identifier
  return `${name}（${account.identifier}）`
}

const toSiteIdSet = (ids: readonly number[]) => new Set(ids)

const sameSiteIdSet = (left: ReadonlySet<number>, right: ReadonlySet<number>) => {
  if (left.size !== right.size) return false
  for (const id of left) if (!right.has(id)) return false
  return true
}

/**
 * 账号编辑保存前是否需要按最新域名检查：只有实际 PATCH 会写入非空 site_ids 时才需要。
 * 未写 site_ids（只改其他字段）不需要；空数组会变成通用账号，0020 触发器不清空任何域名。
 * 不能凭本地表单快照判断「纯新增」或重排序安全——服务器上的站点集合可能已在别处变化。
 */
export function accountEditImpactCheckSiteIds(
  siteIds: readonly number[] | undefined,
): number[] | null {
  if (siteIds === undefined || siteIds.length === 0) return null
  return [...siteIds]
}

const normalizeAccount = (account: DomainImpactAccount): DomainImpactAccount => ({
  id: account.id,
  name: account.name,
  identifier: account.identifier,
})

/**
 * 按触发器的规则纯函数计算受影响域名：对每个新站点集合非空的账号，
 * 分别检查域名上的注册商组与 DNS 组——账号匹配且该组关联站点不在新集合里
 * （关联站点为空也视为不在集合里）时清空该组。同一域名的两组合并成一条。
 */
export function collectDomainAccountImpact(
  domains: readonly DomainImpactDomain[],
  affected: readonly AffectedAccountSites[],
): DomainImpactEntry[] {
  const byAccount = new Map<number, { account: DomainImpactAccount; newSiteIds: Set<number> }>()
  for (const item of affected) {
    const existing = byAccount.get(item.account.id)
    if (existing) {
      for (const siteId of item.newSiteIds) existing.newSiteIds.add(siteId)
    } else {
      byAccount.set(item.account.id, {
        account: normalizeAccount(item.account),
        newSiteIds: toSiteIdSet(item.newSiteIds),
      })
    }
  }

  const hits = (accountId: number | null, siteId: number | null): DomainImpactAccount | null => {
    if (accountId === null) return null
    const entry = byAccount.get(accountId)
    if (!entry || entry.newSiteIds.size === 0) return null
    if (siteId !== null && entry.newSiteIds.has(siteId)) return null
    return entry.account
  }

  const impacts: DomainImpactEntry[] = []
  for (const domain of domains) {
    const registrarHit = hits(domain.registrar_account_id, domain.registrar_site_id)
    const dnsHit = hits(domain.dns_account_id, domain.dns_site_id)
    if (!registrarHit && !dnsHit) continue
    impacts.push({
      domainId: domain.id,
      domainName: domain.name,
      registrarAccount: registrarHit
        ? normalizeAccount(domain.registrar_account ?? registrarHit)
        : null,
      dnsAccount: dnsHit ? normalizeAccount(domain.dns_account ?? dnsHit) : null,
    })
  }
  return impacts
}

/** 取最新完整域名列表：按服务端页大小上限逐页取齐，任一页失败都整体抛出。 */
export async function fetchAllDomainsForImpact(): Promise<DomainRow[]> {
  const result = await fetchAllPages({
    fetchPage: (page) => listDomains({ page, pageSize: DOMAIN_IMPACT_PAGE_SIZE }),
    pageRows: (dto) => dto.domains,
    rowKey: (row) => row.id,
    concurrency: 3,
    strict: { pageSize: DOMAIN_IMPACT_PAGE_SIZE },
  })
  return result.rows
}

/** 取最新完整账号列表：按服务端页大小上限逐页取齐，任一页失败都整体抛出。 */
export async function fetchAllAccountsForImpact(): Promise<AccountRow[]> {
  const result = await fetchAllPages({
    fetchPage: (page) => listAccounts({ page, pageSize: ACCOUNT_IMPACT_PAGE_SIZE }),
    pageRows: (dto) => dto.accounts,
    rowKey: (row) => row.id,
    concurrency: 3,
    strict: { pageSize: ACCOUNT_IMPACT_PAGE_SIZE },
  })
  return result.rows
}

/**
 * 账号编辑入口：按账号 id 与保存后的完整站点集合检查受影响域名。
 * 非空集合一律使用最新完整域名列表计算，不依赖本地快照推断「纯新增」安全；
 * 只有最终集合为空（通用账号，触发器不清空任何域名）才直接跳过。
 */
export async function checkAccountDomainImpact(
  account: AccountDomainImpactInput['account'],
  nextSiteIds: readonly number[],
): Promise<DomainImpactEntry[]> {
  if (nextSiteIds.length === 0) return []
  const domains = await fetchAllDomainsForImpact()
  return collectDomainAccountImpact(domains, [
    {
      account: { id: account.id, name: account.name, identifier: account.identifier },
      newSiteIds: nextSiteIds,
    },
  ])
}

/**
 * 站点表单入口：先取最新账号列表核对服务端名单与账号是否存在，
 * 再按准备提交的整份名单推算每个受影响账号的新站点集合；
 * 只有确实可能清空域名时才会再取域名列表。
 */
export async function checkSiteDomainImpact(
  input: SiteDomainImpactInput,
): Promise<SiteDomainImpactPlan> {
  const draftIds = [...new Set(input.draftAccountIds)]
  const baselineIds = [...new Set(input.baselineAccountIds)]

  if (input.editingSiteId === null) {
    if (draftIds.length === 0) return { kind: 'no_impact' }
    const accounts = await fetchAllAccountsForImpact()
    const byId = new Map(accounts.map((account) => [account.id, account]))
    const drafted = draftIds.map((id) => byId.get(id))
    if (drafted.some((account) => account === undefined)) {
      return {
        kind: 'blocked',
        reason: 'account_missing',
        message: SITE_IMPACT_ACCOUNT_MISSING_MESSAGE,
      }
    }
    const affected: AffectedAccountSites[] = []
    for (const account of drafted) {
      if (!account) continue
      // 通用账号（没有站点）首次挂到新站点，会让它已在其他站点上的关联全部被清空。
      if (account.site_ids.length === 0) {
        affected.push({
          account: { id: account.id, name: account.name, identifier: account.identifier },
          newSiteIds: [UNCREATED_SITE_ID],
        })
      }
    }
    if (affected.length === 0) return { kind: 'no_impact' }
    const domains = await fetchAllDomainsForImpact()
    const impacts = collectDomainAccountImpact(domains, affected)
    return impacts.length > 0 ? { kind: 'confirm', impacts } : { kind: 'no_impact' }
  }

  const editingSiteId = input.editingSiteId
  const baselineSet = toSiteIdSet(baselineIds)
  const draftSet = toSiteIdSet(draftIds)
  if (sameSiteIdSet(baselineSet, draftSet)) return { kind: 'no_impact' }

  const accounts = await fetchAllAccountsForImpact()
  const byId = new Map(accounts.map((account) => [account.id, account]))

  // 整份 PUT 会移除服务端当前名单里未列出的账号；先核对服务端名单是否仍与打开表单时一致。
  const serverRoster = accounts.filter((account) => account.site_ids.includes(editingSiteId))
  const serverRosterSet = toSiteIdSet(serverRoster.map((account) => account.id))
  if (!sameSiteIdSet(serverRosterSet, baselineSet)) {
    return {
      kind: 'blocked',
      reason: 'roster_changed',
      message: SITE_IMPACT_ROSTER_CHANGED_MESSAGE,
    }
  }

  if (draftIds.some((id) => !byId.has(id))) {
    return {
      kind: 'blocked',
      reason: 'account_missing',
      message: SITE_IMPACT_ACCOUNT_MISSING_MESSAGE,
    }
  }

  const affected: AffectedAccountSites[] = []
  for (const id of baselineIds) {
    if (draftSet.has(id)) continue
    const account = byId.get(id)
    if (!account) continue
    const newSiteIds = account.site_ids.filter((siteId) => siteId !== editingSiteId)
    // 移除后站点集合为空 => 通用账号，触发器不清空域名关联。
    if (newSiteIds.length === 0) continue
    affected.push({
      account: { id: account.id, name: account.name, identifier: account.identifier },
      newSiteIds,
    })
  }
  for (const id of draftIds) {
    if (baselineSet.has(id)) continue
    const account = byId.get(id)
    if (!account) continue
    // 新增的普通账号会在保留原有站点的基础上多挂这个站点，不需要清空；
    // 只有通用账号首次挂站点才会清空它已有的域名关联。
    if (account.site_ids.length > 0) continue
    affected.push({
      account: { id: account.id, name: account.name, identifier: account.identifier },
      newSiteIds: [editingSiteId],
    })
  }

  if (affected.length === 0) return { kind: 'no_impact' }
  const domains = await fetchAllDomainsForImpact()
  const impacts = collectDomainAccountImpact(domains, affected)
  return impacts.length > 0 ? { kind: 'confirm', impacts } : { kind: 'no_impact' }
}
