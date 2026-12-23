import { normalizeDomainTags } from '@loom/contracts/domains'
import type { DomainCurrency } from '@loom/contracts/domains'
import type { CreateDomainInput, DomainRow } from '@/api'
import { formatDomainAmountInput, parseDomainAmount } from '@/lib/domain-amount'

export { normalizeDomainTags } from '@loom/contracts/domains'

/** 费用币种的默认值：新建、以此新建、记录未选币种时使用。 */
const DEFAULT_DOMAIN_CURRENCY: DomainCurrency = 'USD'

/** 费用控件的一组：购买或续费；两组共用同一套金额加币种控件与错误位置。 */
export type DomainFeeGroup = 'purchase' | 'renewal'

/** 费用校验或 400 归位后的错误文案；键是购买/续费组。 */
export type DomainFeeErrors = Partial<Record<DomainFeeGroup, string>>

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
  /** 是否免费；开启时表单里保留金额草稿，但提交不携带。 */
  isFree: boolean
  /** 购买金额输入框的原始字符串（最小单位换算在提交时做）。 */
  purchaseAmount: string
  purchaseCurrency: DomainCurrency
  renewalAmount: string
  renewalCurrency: DomainCurrency
  /** 用户是否在本次打开期间手动选过续费币种；选过后不再自动跟随购买币种。 */
  renewalCurrencyTouched: boolean
}

export function addTag(values: string[], value: string): { tags: string[]; error: string | null } {
  return normalizeDomainTags([...values, value])
}

/** 一组费用在请求体里的四个值；免费时全部置空。 */
interface DomainFeeInput {
  isFree: boolean
  purchaseAmount: number | null
  purchaseCurrency: DomainCurrency | null
  renewalAmount: number | null
  renewalCurrency: DomainCurrency | null
}

const FREE_DOMAIN_FEES: DomainFeeInput = {
  isFree: true,
  purchaseAmount: null,
  purchaseCurrency: null,
  renewalAmount: null,
  renewalCurrency: null,
}

/**
 * 表单值转请求体：域名与日期原样传出（规范化由服务端做），备注去首尾空格、
 * 为空时传 null；四个关联没选的一律传 null（新建存 null，编辑表示清空）。
 * 费用字段取已转换好的值。
 */
function toDomainInput(values: DomainFormValues, fees: DomainFeeInput): CreateDomainInput {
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
    is_free: fees.isFree,
    purchase_amount: fees.purchaseAmount,
    purchase_currency: fees.purchaseCurrency,
    renewal_amount: fees.renewalAmount,
    renewal_currency: fees.renewalCurrency,
  }
}

/** 提交计划：金额校验通过时给出请求体，失败时不产生请求体。 */
export type DomainSubmitPlan =
  { kind: 'invalid'; errors: DomainFeeErrors } | { kind: 'valid'; input: CreateDomainInput }

/**
 * 校验费用并生成提交请求体：免费时不论表单里留着什么草稿，请求体一律
 * `is_free: true` 且四个金额/币种字段为 null；付费时分别校验购买与续费金额，
 * 任一失败返回字段错误（不生成请求体）。金额为空时即使选了币种也只传 null
 * （与接口「只给币种不给金额时丢弃币种」的规则一致）。`is_free` 始终显式携带。
 */
export function planDomainSubmit(values: DomainFormValues): DomainSubmitPlan {
  if (values.isFree) return { kind: 'valid', input: toDomainInput(values, FREE_DOMAIN_FEES) }
  const purchase = parseDomainAmount(values.purchaseAmount, values.purchaseCurrency)
  const renewal = parseDomainAmount(values.renewalAmount, values.renewalCurrency)
  if (!purchase.ok || !renewal.ok) {
    const errors: DomainFeeErrors = {}
    if (!purchase.ok) errors.purchase = purchase.error
    if (!renewal.ok) errors.renewal = renewal.error
    return { kind: 'invalid', errors }
  }
  return {
    kind: 'valid',
    input: toDomainInput(values, {
      isFree: false,
      purchaseAmount: purchase.amount,
      purchaseCurrency: purchase.amount !== null ? values.purchaseCurrency : null,
      renewalAmount: renewal.amount,
      renewalCurrency: renewal.amount !== null ? values.renewalCurrency : null,
    }),
  }
}

/** 费用区初始值：编辑非免费记录时按原值回填金额（按币种位数补齐）；免费记录、新建与以此新建金额留空、币种用默认值。 */
function initialFeeValues(
  domain: DomainRow | null | undefined,
  template: DomainRow | null | undefined,
): Pick<
  DomainFormValues,
  | 'isFree'
  | 'purchaseAmount'
  | 'purchaseCurrency'
  | 'renewalAmount'
  | 'renewalCurrency'
  | 'renewalCurrencyTouched'
> {
  const isFree = domain ? domain.is_free : (template?.is_free ?? false)
  if (domain == null || isFree) {
    return {
      isFree,
      purchaseAmount: '',
      purchaseCurrency: DEFAULT_DOMAIN_CURRENCY,
      renewalAmount: '',
      renewalCurrency: DEFAULT_DOMAIN_CURRENCY,
      renewalCurrencyTouched: false,
    }
  }
  const purchaseCurrency = domain.purchase_currency ?? DEFAULT_DOMAIN_CURRENCY
  const renewalCurrency = domain.renewal_currency ?? DEFAULT_DOMAIN_CURRENCY
  return {
    isFree: false,
    purchaseAmount:
      domain.purchase_amount === null
        ? ''
        : formatDomainAmountInput(domain.purchase_amount, purchaseCurrency),
    purchaseCurrency,
    renewalAmount:
      domain.renewal_amount === null
        ? ''
        : formatDomainAmountInput(domain.renewal_amount, renewalCurrency),
    renewalCurrency,
    renewalCurrencyTouched: false,
  }
}

/**
 * 表单初始值：编辑取原值（备注 null 显示为空）；新建可带模板（“以此新建”），
 * 沿用模板的域名、日期、免费状态与两组关联，标签、备注与金额留空；否则关联全为
 * 「无」、不免费、金额留空且币种为默认值。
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
    ...initialFeeValues(domain, template),
  }
}

/** 返回把购买或续费金额改成给定输入框字符串后的表单值。 */
export function withFeeAmount(
  values: DomainFormValues,
  group: DomainFeeGroup,
  amount: string,
): DomainFormValues {
  return group === 'purchase'
    ? { ...values, purchaseAmount: amount }
    : { ...values, renewalAmount: amount }
}

/** 改购买币种时续费币种是否跟随：续费金额还没填（去空白后为空）且本次打开期间没手动选过续费币种。 */
export function renewalCurrencyFollowsPurchase(
  values: Pick<DomainFormValues, 'renewalAmount' | 'renewalCurrencyTouched'>,
): boolean {
  return values.renewalAmount.trim() === '' && !values.renewalCurrencyTouched
}

/**
 * 返回改了购买或续费币种后的表单值：手动选续费币种标记为已选过；改购买币种时，
 * 若续费金额还没填（去空白后为空）且本次打开期间没手动选过续费币种，续费币种跟随。
 */
export function withFeeCurrency(
  values: DomainFormValues,
  group: DomainFeeGroup,
  currency: DomainCurrency,
): DomainFormValues {
  if (group === 'renewal') {
    return { ...values, renewalCurrency: currency, renewalCurrencyTouched: true }
  }
  const followRenewal = renewalCurrencyFollowsPurchase(values)
  return {
    ...values,
    purchaseCurrency: currency,
    renewalCurrency: followRenewal ? currency : values.renewalCurrency,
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

/**
 * 当前选中的站点是否已确认被删除：站点候选已就绪（数据已返回且没有失败）时，传入的
 * 站点候选（调用方已合并本次快捷新建待同步的临时行）里找不到该站点。加载中、刷新失败、
 * 站点只是停用或临时行仍在候选里都不算删除。
 */
export function isSelectedSiteDeleted(
  sites: readonly { id: number }[],
  siteId: number | null,
  candidatesReady: boolean,
): boolean {
  return candidatesReady && siteId !== null && !sites.some((site) => site.id === siteId)
}

/**
 * 某一组是否具备快捷新建账号的前提：已选站点且该站点未被确认删除。未选站点或站点
 * 已确认删除时账号 + 不可用、点击被拦截，子弹窗打开回调也据此拦截。
 */
export function canQuickCreateAccount(
  siteId: number | null,
  sites: readonly { id: number }[],
  sitesReady: boolean,
): boolean {
  return siteId !== null && !isSelectedSiteDeleted(sites, siteId, sitesReady)
}

/** 取某一组当前选中的站点编号。 */
export function getLinkSiteId(
  values: Pick<DomainFormValues, 'registrarSiteId' | 'dnsSiteId'>,
  group: DomainLinkGroup,
): number | null {
  return group === 'registrar' ? values.registrarSiteId : values.dnsSiteId
}

/** 取某一组当前选中的账号编号。 */
export function getLinkAccountId(
  values: Pick<DomainFormValues, 'registrarAccountId' | 'dnsAccountId'>,
  group: DomainLinkGroup,
): number | null {
  return group === 'registrar' ? values.registrarAccountId : values.dnsAccountId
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

/**
 * 快捷新建站点成功后回填某一组：只改该组的站点编号；该组原选账号按
 * keepAccountAfterSiteChange 判断，与新站点不兼容（或候选里找不到）时一并清空，
 * 通用账号与兼容账号保留。另一组、错误与其余草稿字段都不动。
 */
export function withCreatedSiteLink(
  values: DomainFormValues,
  group: DomainLinkGroup,
  siteId: number,
  accounts: readonly { id: number; site_ids: number[] }[],
): DomainFormValues {
  const currentAccountId = getLinkAccountId(values, group)
  if (currentAccountId === null) return withLinkSiteId(values, group, siteId)
  const account = accounts.find((item) => item.id === currentAccountId) ?? null
  const next = withLinkSiteId(values, group, siteId)
  return keepAccountAfterSiteChange(account, siteId) ? next : withLinkAccountId(next, group, null)
}
