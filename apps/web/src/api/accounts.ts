import { request } from './client'
import { buildSearchParams } from './query'
import type {
  AccountDto,
  AccountEmailsDto,
  AccountInput,
  AccountListDto,
  AccountPatch,
  AccountSitesDto,
  AccountTagsDto,
} from '@loom/contracts/accounts'

export type AccountRow = AccountDto
export type CreateAccountInput = AccountInput

/** 列表查询参数；未提供或为空的字段不会写入 URL。 */
export interface AccountListParams {
  q?: string
  tag?: string
  site?: number
  email?: string
  active?: boolean
  page?: number
  pageSize?: number
}

export type AccountTag = AccountTagsDto['tags'][number]

/**
 * 账号标签的缓存键；与域名标签的 `['tags']` 相互独立，
 * 两边的标签不会混用（账号页只读账号自己的全量标签）。
 */
export const accountTagsQueryKey = ['account-tags'] as const

export const listAccountTags = () => request<AccountTagsDto>('/api/accounts/tags')

/**
 * 账号页「有账号的站点」候选的缓存键；至少挂了一个账号的站点及账号数，
 * 与账号列表、账号标签相互独立。
 */
export const accountSitesQueryKey = ['account-sites'] as const

export const listAccountSites = () => request<AccountSitesDto>('/api/accounts/sites')

/**
 * 账号页「出现过的邮箱」候选的缓存键；大小写不同的同一邮箱算一个，
 * 与账号列表、账号标签、账号站点相互独立。
 */
export const accountEmailsQueryKey = ['account-emails'] as const

export const listAccountEmails = () => request<AccountEmailsDto>('/api/accounts/emails')

/** 账号列表的 React Query 缓存键前缀；增删改后用该前缀失效所有参数组合。 */
export const accountsQueryKey = ['accounts'] as const

/** 带参数的列表查询键；参数对象会被 React Query 稳定序列化。 */
export const accountListQueryKey = (params: AccountListParams) =>
  [...accountsQueryKey, params] as const

/** 构造列表查询串：跳过空值，搜索词与标签去首尾空格，启用筛选写成字符串布尔值。 */
export function buildAccountListSearchParams(params: AccountListParams): URLSearchParams {
  return buildSearchParams({
    q: params.q,
    tag: params.tag,
    site: params.site,
    email: params.email,
    active: params.active,
    page: params.page,
    pageSize: params.pageSize,
  })
}

export const listAccounts = (params: AccountListParams = {}) => {
  const search = buildAccountListSearchParams(params).toString()
  return request<AccountListDto>(search ? `/api/accounts?${search}` : '/api/accounts')
}

/** 新建账号；返回服务端保存后的完整记录。 */
export const createAccount = (input: AccountInput) =>
  request<AccountRow>('/api/accounts', { method: 'POST', body: JSON.stringify(input) })

/** 更新账号；提交表单的全部可编辑字段，可空字段传 null 表示清空。 */
export const updateAccount = (id: number, patch: AccountPatch) =>
  request<AccountRow>(`/api/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })

/** 删除账号；只移除 Loom 里的这条记录，服务端以 204 无内容返回。 */
export const removeAccount = (id: number) =>
  request<void>(`/api/accounts/${id}`, { method: 'DELETE' })
