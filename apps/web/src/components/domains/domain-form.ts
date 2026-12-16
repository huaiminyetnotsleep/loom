import { normalizeDomainTags } from '@loom/contracts/domains'
import type { CreateDomainInput, DomainRow } from '@/api'

export { normalizeDomainTags } from '@loom/contracts/domains'

/** 表单字段；域名与日期为输入框原始值，四个关联为编号或 null（「无」）。 */
export interface DomainFormValues {
  name: string
  expiresOn: string
  registeredOn: string
  registrarSiteId: number | null
  registrarAccountId: number | null
  dnsSiteId: number | null
  dnsAccountId: number | null
  tags: string[]
  tagInput: string
  notes: string
}

export function addTag(values: string[], value: string): { tags: string[]; error: string | null } {
  return normalizeDomainTags([...values, value])
}

/**
 * 表单值转请求体：域名与日期原样传出（规范化由服务端做），备注去首尾空格、
 * 为空时传 null；四个关联没选的一律传 null（新建存 null，编辑表示清空）。
 */
export function toDomainInput(values: DomainFormValues): CreateDomainInput {
  const notes = values.notes.trim()
  return {
    name: values.name,
    expires_on: values.expiresOn,
    registered_on: values.registeredOn || null,
    registrar_site_id: values.registrarSiteId,
    registrar_account_id: values.registrarAccountId,
    dns_site_id: values.dnsSiteId,
    dns_account_id: values.dnsAccountId,
    tags: values.tags,
    notes: notes.length > 0 ? notes : null,
  }
}

/**
 * 表单初始值：编辑取原值（备注 null 显示为空）；新建可带模板（“以此新建”），
 * 沿用模板的域名、日期与两组关联，标签与备注留空；否则关联全为「无」。
 */
export function initialFormValues(
  domain?: DomainRow | null,
  template?: DomainRow | null,
): DomainFormValues {
  const source = domain ?? template
  return {
    name: source?.name ?? '',
    expiresOn: source?.expires_on ?? '',
    registeredOn: source?.registered_on ?? '',
    registrarSiteId: source?.registrar_site_id ?? null,
    registrarAccountId: source?.registrar_account_id ?? null,
    dnsSiteId: source?.dns_site_id ?? null,
    dnsAccountId: source?.dns_account_id ?? null,
    tags: domain?.tags ?? [],
    tagInput: '',
    notes: domain?.notes ?? '',
  }
}

/** 域名表单里的一组关联：注册商或 DNS。 */
export type DomainLinkGroup = 'registrar' | 'dns'

/**
 * 换站点后原选账号是否保留：账号挂了至少一个站点而新站点不在其中时清掉；
 * 一个站点都没挂的账号挂任意站点都成立；站点改回「无」一律清空。
 * 账号在候选里找不到（已被删除）时视为不保留。
 */
export function keepAccountAfterSiteChange(
  account: { site_ids: number[] } | null,
  nextSiteId: number | null,
): boolean {
  if (nextSiteId === null || !account) return false
  return account.site_ids.length === 0 || account.site_ids.includes(nextSiteId)
}

/** 返回把某一组站点改成给定值后的表单值（其余字段不动）。 */
export function withLinkSiteId(
  values: DomainFormValues,
  group: DomainLinkGroup,
  siteId: number | null,
): DomainFormValues {
  return group === 'registrar'
    ? { ...values, registrarSiteId: siteId }
    : { ...values, dnsSiteId: siteId }
}

/** 返回把某一组账号改成给定值后的表单值（其余字段不动）。 */
export function withLinkAccountId(
  values: DomainFormValues,
  group: DomainLinkGroup,
  accountId: number | null,
): DomainFormValues {
  return group === 'registrar'
    ? { ...values, registrarAccountId: accountId }
    : { ...values, dnsAccountId: accountId }
}
