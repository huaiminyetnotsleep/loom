import { SITE_ACCOUNTS_MAX_ITEMS } from '@loom/contracts/sites'
import type { AccountRow, SiteRow } from '@/api'
import { accountRowLabel } from '@/components/accounts/account-label'
import type { SiteDomainImpactInput } from '@/components/domains/domain-account-impact'
import type { SiteFormValues } from './site-form'

/** 已选账号小块：显示名、停用标注与「整表里已不存在」兜底都在这里决定。 */
export interface SiteAccountChip {
  id: number
  label: string
  inactive: boolean
}

/** 可追加账号候选：编号与显示名。 */
export interface SiteAccountOption {
  id: number
  label: string
}

/** 账号整表查询对表单的含义。 */
export type SiteAccountsQueryState = 'loading' | 'error' | 'ready'

export interface SiteAccountsQueryFlags {
  data: unknown
  isSuccess: boolean
  isError: boolean
  isFetching: boolean
  isStale: boolean
}

/**
 * 账号整表查询的健康状态：失败优先（哪怕还留着旧数据），其次在还没有数据
 * 或正在取数时算加载中；只有拿到了数据且当前没有在途取数才可用。
 */
export function siteAccountsQueryStatus(
  query: Pick<SiteAccountsQueryFlags, 'data' | 'isError' | 'isFetching'>,
): SiteAccountsQueryState {
  if (query.isError) return 'error'
  return query.data !== undefined && !query.isFetching ? 'ready' : 'loading'
}

/**
 * 编辑站点建立初始名单基准时只接受本次完整新取回的数据：过期缓存（哪怕正显示、
 * 或还没开始重取）都不能先锁定基准，等重新取数成功后再建立。
 */
export function isSiteAccountsQueryFresh(query: SiteAccountsQueryFlags): boolean {
  return (
    query.isSuccess &&
    !query.isError &&
    query.data !== undefined &&
    !query.isFetching &&
    !query.isStale
  )
}

/**
 * 站点表单账号名单的初始值：编辑时取 `site_ids` 包含该站点的账号（保持整表顺序）；
 * 新建或整表尚未加载时为空。
 */
export function initialSiteAccountIds(
  accounts: readonly AccountRow[] | undefined,
  siteId: number | null | undefined,
): number[] {
  if (!accounts || siteId == null) return []
  return accounts
    .filter((account) => account.site_ids.includes(siteId))
    .map((account) => account.id)
}

/**
 * 已选账号小块的展示数据：按名单顺序，显示名复用账号可读名；整表里找不到的
 * 账号（已删除或还没加载完）显示「账号 #编号」，仍可移除。
 */
export function siteAccountChips(
  accountIds: readonly number[],
  accounts: readonly AccountRow[],
): SiteAccountChip[] {
  const byId = new Map(accounts.map((account) => [account.id, account]))
  return accountIds.map((id) => {
    const account = byId.get(id)
    if (!account) return { id, label: `账号 #${id}`, inactive: false }
    return { id, label: accountRowLabel(account), inactive: !account.is_active }
  })
}

/** 添加账号下拉的候选：只列未选中且启用的账号。 */
export function addableSiteAccounts(
  accounts: readonly AccountRow[],
  selectedIds: readonly number[],
): SiteAccountOption[] {
  const selected = new Set(selectedIds)
  return accounts
    .filter((account) => account.is_active && !selected.has(account.id))
    .map((account) => ({ id: account.id, label: accountRowLabel(account) }))
}

/** 两份账号名单是否包含同一组账号（与顺序无关）。 */
export function sameSiteAccountSet(left: readonly number[], right: readonly number[]): boolean {
  const leftSet = new Set(left)
  const rightSet = new Set(right)
  if (leftSet.size !== rightSet.size) return false
  for (const id of leftSet) {
    if (!rightSet.has(id)) return false
  }
  return true
}

/** 当前名单相对基准是否真的变了：变了才发 PUT。 */
export function siteAccountRosterChanged(
  current: readonly number[],
  baseline: readonly number[],
): boolean {
  return !sameSiteAccountSet(current, baseline)
}

/**
 * 账号名单操作（新建、添加、移除）是否可用：新建站点不受账号整表状态限制；
 * 编辑站点必须等整表就绪且当前打开轮次的初始基准已建立，避免在加载中或失败时
 * 误改名单、发出错误 PUT。
 */
export function canManageSiteAccounts(state: {
  editing: boolean
  accountsStatus: SiteAccountsQueryState
  rosterEstablished: boolean
}): boolean {
  if (!state.editing) return true
  return state.rosterEstablished && state.accountsStatus === 'ready'
}

/** 还能再追加账号：已选数量严格小于上限。 */
export function canAddSiteAccount(accountIds: readonly number[]): boolean {
  return accountIds.length < SITE_ACCOUNTS_MAX_ITEMS
}

/** 保存前对名单与站点字段写入的统一判断结果。 */
export type SiteSavePlan =
  | { kind: 'blocked'; reason: 'roster_not_ready' | 'roster_too_large'; message: string }
  | { kind: 'ready'; writeFields: boolean; putAccountIds: number[] | null }

export interface SiteSavePlanInput {
  editing: boolean
  fieldsChanged: boolean
  accountIds: readonly number[]
  baselineAccountIds: readonly number[]
  rosterEstablished: boolean
  accountsStatus: SiteAccountsQueryState
}

/**
 * 保存前的写入计划：
 * - 新建站点先校验名单上限，再创建站点（有账号时随后 PUT 整份名单）。
 * - 编辑站点名单没变时只按需保存站点字段，不受账号整表状态影响；
 *   名单变了则必须等整表就绪且基准已建立，否则任何写入都不发出（留窗提示重试）；
 *   还要校验上限，避免站点字段先写入后 PUT 才因超限失败。
 */
export function planSiteSave(input: SiteSavePlanInput): SiteSavePlan {
  const tooLarge = (): SiteSavePlan => ({
    kind: 'blocked',
    reason: 'roster_too_large',
    message: `一次最多设置 ${SITE_ACCOUNTS_MAX_ITEMS} 个账号`,
  })

  if (!input.editing) {
    if (input.accountIds.length === 0)
      return { kind: 'ready', writeFields: true, putAccountIds: null }
    if (input.accountIds.length > SITE_ACCOUNTS_MAX_ITEMS) return tooLarge()
    return { kind: 'ready', writeFields: true, putAccountIds: [...input.accountIds] }
  }

  const rosterChanged = siteAccountRosterChanged(input.accountIds, input.baselineAccountIds)
  if (!rosterChanged)
    return { kind: 'ready', writeFields: input.fieldsChanged, putAccountIds: null }
  if (!input.rosterEstablished || input.accountsStatus !== 'ready') {
    return {
      kind: 'blocked',
      reason: 'roster_not_ready',
      message:
        input.accountsStatus === 'error'
          ? '账号列表加载失败，请重试后再保存。'
          : '账号列表尚未加载完成，请稍后重试后再保存。',
    }
  }
  if (input.accountIds.length > SITE_ACCOUNTS_MAX_ITEMS) return tooLarge()
  return { kind: 'ready', writeFields: input.fieldsChanged, putAccountIds: [...input.accountIds] }
}

/** 单次站点表单提交冻结的载荷：回调只读这里，不依赖迟到的闭包状态。 */
export interface SiteFormSubmit {
  values: SiteFormValues
  site: SiteRow | null
  /** 是否写入站点字段（新建恒为 true；编辑仅在字段有变化时为 true）。 */
  writeFields: boolean
  /** 要 PUT 的完整名单；null 表示没有名单变化、不发 PUT。 */
  putAccountIds: number[] | null
}

/** 一次保存请求及确认前的域名影响检查输入（在发起检查时冻结）。 */
export interface SiteSaveRequest {
  submit: SiteFormSubmit
  check: SiteDomainImpactInput
}

/** 站点表单提交的走向：直接写入，或先检查名单 PUT 的域名影响。 */
export type SiteSubmitPlan =
  | { kind: 'blocked'; reason: 'roster_not_ready' | 'roster_too_large'; message: string }
  | { kind: 'direct'; submit: SiteFormSubmit }
  | { kind: 'check'; request: SiteSaveRequest }

export interface SiteSubmitPlanInput extends SiteSavePlanInput {
  site: SiteRow | null
  values: SiteFormValues
}

/**
 * 站点表单的完整提交决策：先由 planSiteSave 判断字段与名单是否写入，
 * 再冻结本次提交载荷；只要会发名单 PUT，就带上打开时的基准名单与完整草稿名单，
 * 让域名影响检查在真正写入前核对服务端名单是否漂移并计算清空影响。
 */
export function planSiteSubmit(input: SiteSubmitPlanInput): SiteSubmitPlan {
  const plan = planSiteSave(input)
  if (plan.kind === 'blocked') return plan
  const submit: SiteFormSubmit = {
    values: input.values,
    site: input.site,
    writeFields: plan.writeFields,
    putAccountIds: plan.putAccountIds,
  }
  if (plan.putAccountIds === null) return { kind: 'direct', submit }
  return {
    kind: 'check',
    request: {
      submit,
      check: {
        editingSiteId: input.site?.id ?? null,
        baselineAccountIds: input.site ? [...input.baselineAccountIds] : [],
        draftAccountIds: [...plan.putAccountIds],
      },
    },
  }
}

/**
 * 站点表单里新建账号成功后的名单更新：
 * - 编辑站点时以创建响应 `site_ids` 为准：包含当前站点才加入草稿与基准（之后可移除），
 *   不含则完全不动，尊重子表单里取消预选或改选别的站点的选择；
 * - 新建外层站点时只加草稿；草稿已满上限则不再追加，避免超限 PUT；
 * - 编辑时若服务端已把新账号挂到本站点（哪怕已达上限），仍同步到草稿与基准，
 *   保持界面与服务端一致，可由用户再移除。
 */
export function withCreatedSiteAccount(
  state: {
    accountIds: number[]
    baselineAccountIds: number[]
    editingSiteId: number | null
  },
  account: Pick<AccountRow, 'id' | 'site_ids'>,
): { accountIds: number[]; baselineAccountIds: number[] } {
  if (state.editingSiteId != null) {
    if (!account.site_ids.includes(state.editingSiteId)) {
      return {
        accountIds: state.accountIds,
        baselineAccountIds: state.baselineAccountIds,
      }
    }
    return {
      accountIds: state.accountIds.includes(account.id)
        ? state.accountIds
        : [...state.accountIds, account.id],
      baselineAccountIds: state.baselineAccountIds.includes(account.id)
        ? state.baselineAccountIds
        : [...state.baselineAccountIds, account.id],
    }
  }
  if (state.accountIds.length >= SITE_ACCOUNTS_MAX_ITEMS) {
    return {
      accountIds: state.accountIds,
      baselineAccountIds: state.baselineAccountIds,
    }
  }
  return {
    accountIds: state.accountIds.includes(account.id)
      ? state.accountIds
      : [...state.accountIds, account.id],
    baselineAccountIds: state.baselineAccountIds,
  }
}
