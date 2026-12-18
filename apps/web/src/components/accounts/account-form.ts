import {
  ACCOUNT_EMAIL_MAX_LENGTH,
  ACCOUNT_IDENTIFIER_MAX_LENGTH,
  ACCOUNT_NAME_MAX_LENGTH,
  ACCOUNT_NOTES_MAX_LENGTH,
  ACCOUNT_PASSWORD_LOCATION_MAX_LENGTH,
  ACCOUNT_SITES_MAX,
  isAccountEmail,
  normalizeAccountTags,
} from '@loom/contracts/accounts'
import type { AccountPatch } from '@loom/contracts/accounts'
import type { AccountRow, CreateAccountInput } from '@/api'
import { accountEditImpactCheckSiteIds } from '@/components/domains/domain-account-impact'
import type { AccountDomainImpactInput } from '@/components/domains/domain-account-impact'

/** 表单字段；标签输入框里的未确认文本单独存放在 tagInput。 */
export interface AccountFormValues {
  name: string
  identifier: string
  email: string
  tags: string[]
  tagInput: string
  /** 关联站点的编号列表，保持选择的顺序。 */
  siteIds: number[]
  passwordLocation: string
  notes: string
  isActive: boolean
}

/** 参与提交校验的文本字段；标签错误就近显示在标签输入框下方，不进这份错误表。 */
export type AccountFormField = 'name' | 'identifier' | 'email' | 'passwordLocation' | 'notes'

/** 校验错误：字段名到错误文案；空对象表示全部通过。文案与后端契约保持一致。 */
export type AccountFormErrors = Partial<Record<AccountFormField, string>>

/**
 * 规范化新建账号时的站点编号列表：去重；固定站点放在首位且绝不丢弃，
 * 结果不超过站点上限（固定站点本身也计入上限）。
 */
export function normalizeCreateSiteIds(siteIds: readonly number[], fixedSiteId: number): number[] {
  const unique = [...new Set(siteIds)].filter((id) => id !== fixedSiteId)
  return [fixedSiteId, ...unique].slice(0, ACCOUNT_SITES_MAX)
}

/**
 * 表单初始值：编辑按当前记录完整回填（null 显示为空字符串，启用状态原样保留）；
 * 新建可带模板（“以此新建”）：沿用登录账号、绑定邮箱、标签与密码库位置，
 * 名称与备注清空、默认启用，绝不携带源账号的任何标识与时间；否则全空。
 * 固定站点只在新建时生效：自动选中、排在最前且计入上限；普通预选的 createSiteId 仍可移除。
 * 每次打开都从目标记录重建，避免上次弹窗的残留串到别的账号。
 */
export function initialFormValues(
  account?: AccountRow | null,
  template?: AccountRow | null,
  createSiteId?: number | null,
  fixedSiteId?: number | null,
): AccountFormValues {
  if (account) {
    return {
      name: account.name ?? '',
      identifier: account.identifier,
      email: account.email ?? '',
      tags: account.tags,
      tagInput: '',
      siteIds: account.site_ids,
      passwordLocation: account.password_location ?? '',
      notes: account.notes ?? '',
      isActive: account.is_active,
    }
  }
  const siteIds = [...(template?.site_ids ?? [])]
  if (createSiteId != null && !siteIds.includes(createSiteId)) siteIds.push(createSiteId)
  return {
    name: '',
    identifier: template?.identifier ?? '',
    email: template?.email ?? '',
    tags: template?.tags ?? [],
    tagInput: '',
    siteIds: fixedSiteId != null ? normalizeCreateSiteIds(siteIds, fixedSiteId) : siteIds,
    passwordLocation: template?.password_location ?? '',
    notes: '',
    isActive: true,
  }
}

/**
 * 账号表单里快捷新建站点后的草稿更新：保留其他输入与已选顺序，新站点追加在末尾；
 * 已选过该站点或达到上限（固定站点也计入）时原样返回，避免重复或超限提交。
 */
export function addCreatedSite(
  values: AccountFormValues,
  siteId: number,
  fixedSiteId?: number | null,
): AccountFormValues {
  const selected = new Set(values.siteIds)
  if (fixedSiteId != null) selected.add(fixedSiteId)
  if (selected.has(siteId) || selected.size >= ACCOUNT_SITES_MAX) return values
  return { ...values, siteIds: [...values.siteIds, siteId] }
}

/** 表单校验：长度与格式规则与后端契约一致；登录账号去空格后必填，其余可留空。 */
export function validateAccountForm(values: AccountFormValues): AccountFormErrors {
  const errors: AccountFormErrors = {}

  const name = values.name.trim()
  if (name.length > ACCOUNT_NAME_MAX_LENGTH)
    errors.name = `名称最多 ${ACCOUNT_NAME_MAX_LENGTH} 个字符`

  const identifier = values.identifier.trim()
  if (identifier.length === 0) errors.identifier = '登录账号不能为空'
  else if (identifier.length > ACCOUNT_IDENTIFIER_MAX_LENGTH)
    errors.identifier = `登录账号最多 ${ACCOUNT_IDENTIFIER_MAX_LENGTH} 个字符`

  const email = values.email.trim()
  if (email.length > 0) {
    if (email.length > ACCOUNT_EMAIL_MAX_LENGTH)
      errors.email = `邮箱最多 ${ACCOUNT_EMAIL_MAX_LENGTH} 个字符`
    else if (!isAccountEmail(email)) errors.email = '邮箱格式无效'
  }

  if (values.passwordLocation.trim().length > ACCOUNT_PASSWORD_LOCATION_MAX_LENGTH)
    errors.passwordLocation = `密码位置最多 ${ACCOUNT_PASSWORD_LOCATION_MAX_LENGTH} 个字符`

  if (values.notes.length > ACCOUNT_NOTES_MAX_LENGTH)
    errors.notes = `备注最多 ${ACCOUNT_NOTES_MAX_LENGTH} 个字符`

  return errors
}

/** 可空文本字段：去首尾空格，为空时传 null 表示清空。 */
const nullableText = (value: string) => {
  const result = value.trim()
  return result.length > 0 ? result : null
}

/** 两个列表按长度与逐项顺序比较；不完全一致时为 true（tags 与 site_ids 的增量判断共用）。 */
const listChanged = (next: readonly unknown[], original: readonly unknown[]): boolean =>
  next.length !== original.length || next.some((item, index) => item !== original[index])

/**
 * 表单值转请求体：登录账号只去首尾空格，保留大小写与前导零；
 * 其余文本去空格、为空时传 null 表示清空；备注与后端一致保留原文；
 * 标签已规范化，原样提交。
 */
export function toAccountInput(values: AccountFormValues): CreateAccountInput {
  return {
    name: nullableText(values.name),
    identifier: values.identifier.trim(),
    email: nullableText(values.email),
    tags: values.tags,
    site_ids: values.siteIds,
    password_location: nullableText(values.passwordLocation),
    notes: values.notes.length > 0 ? values.notes : null,
    is_active: values.isActive,
  }
}

/**
 * 编辑模式的增量 PATCH：只包含相比打开时真正变化的字段，全部未变时返回 null
 * （不发请求直接关闭，也避免空对象触发后端「至少提供一个字段」的 400）。
 * 备注按原文比较（含首尾空格与换行），未改 is_active 不发送该字段。
 */
export function diffAccountPatch(
  original: AccountRow,
  next: AccountFormValues,
): AccountPatch | null {
  const patch: AccountPatch = {}

  const name = nullableText(next.name)
  if (name !== (original.name ?? null)) patch.name = name

  const identifier = next.identifier.trim()
  if (identifier !== original.identifier) patch.identifier = identifier

  const email = nullableText(next.email)
  if (email !== (original.email ?? null)) patch.email = email

  if (listChanged(next.tags, original.tags)) patch.tags = next.tags

  // 站点列表按编号与顺序比较：变了才放进 PATCH，缺省表示不改。
  if (listChanged(next.siteIds, original.site_ids)) patch.site_ids = next.siteIds

  const passwordLocation = nullableText(next.passwordLocation)
  if (passwordLocation !== (original.password_location ?? null)) {
    patch.password_location = passwordLocation
  }

  const notes = next.notes.length > 0 ? next.notes : null
  if (notes !== (original.notes ?? null)) patch.notes = notes

  if (next.isActive !== original.is_active) patch.is_active = next.isActive

  return Object.keys(patch).length > 0 ? patch : null
}

/** 把一个新标签并入已选列表；规范化沿用账号契约（去空格、折叠英文大小写、去重、上限）。 */
export function addTag(values: string[], value: string): { tags: string[]; error: string | null } {
  return normalizeAccountTags([...values, value])
}

/** 单次提交冻结的载荷：回调只读 variables，不读组件闭包。 */
export type AccountFormSubmit =
  | { mode: 'create'; input: CreateAccountInput; round: number }
  | { mode: 'edit'; accountId: number; input: AccountPatch; round: number }

/** 一次保存请求及其域名影响检查所需的冻结输入。 */
export interface AccountSaveRequest {
  submit: AccountFormSubmit
  check: AccountDomainImpactInput
}

/** 账号编辑提交的走向：零改动关闭、直接 PATCH，或先检查域名影响。 */
export type AccountEditSubmitPlan =
  | { kind: 'unchanged' }
  | { kind: 'direct'; submit: AccountFormSubmit }
  | { kind: 'check'; request: AccountSaveRequest }

/**
 * 账号编辑提交决策：PATCH 真正写入非空 site_ids 时一律先检查域名影响，
 * 不凭打开表单时的本地站点快照跳过；未写 site_ids 或最终清空站点才直接保存。
 */
export function planAccountEditSubmit(
  account: AccountRow,
  values: AccountFormValues,
  round: number,
): AccountEditSubmitPlan {
  const patch = diffAccountPatch(account, values)
  if (patch === null) return { kind: 'unchanged' }
  const submit: AccountFormSubmit = {
    mode: 'edit',
    accountId: account.id,
    input: patch,
    round,
  }
  const nextSiteIds = accountEditImpactCheckSiteIds(patch.site_ids)
  if (nextSiteIds === null) return { kind: 'direct', submit }
  return {
    kind: 'check',
    request: {
      submit,
      check: {
        account: { id: account.id, name: account.name, identifier: account.identifier },
        nextSiteIds,
      },
    },
  }
}
