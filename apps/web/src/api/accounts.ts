import { request } from './client'
import { buildSearchParams } from './query'
import type { AccountDto, AccountListDto, AccountTagsDto } from '@loom/contracts/accounts'

export type AccountRow = AccountDto

/** 列表查询参数；未提供或为空的字段不会写入 URL。 */
export interface AccountListParams {
  q?: string
  tag?: string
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
    active: params.active,
    page: params.page,
    pageSize: params.pageSize,
  })
}

export const listAccounts = (params: AccountListParams = {}) => {
  const search = buildAccountListSearchParams(params).toString()
  return request<AccountListDto>(search ? `/api/accounts?${search}` : '/api/accounts')
}
