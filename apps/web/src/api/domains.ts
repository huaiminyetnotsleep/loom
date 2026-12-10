import { ApiError, request } from './client'
import type {
  DomainDto,
  DomainInput,
  DomainListDto,
  DomainListOrder,
  DomainListSort,
  DomainStatus,
  DomainTagsDto,
} from '@loom/contracts/domains'

export type DomainRow = DomainDto

export type CreateDomainInput = DomainInput

/** 列表查询参数；未提供或为空的字段不会写入 URL。 */
export interface DomainListParams {
  status?: DomainStatus
  q?: string
  sort?: DomainListSort
  order?: DomainListOrder
  page?: number
  pageSize?: number
  tag?: string
}

export type DomainTag = DomainTagsDto['tags'][number]

export const tagsQueryKey = ['tags'] as const

export const listTags = () => request<DomainTagsDto>('/api/tags')

/** 域名列表的 React Query 缓存键前缀；增删改后用该前缀失效所有参数组合。 */
export const domainsQueryKey = ['domains'] as const

/** 带参数的列表查询键；参数对象会被 React Query 稳定序列化。 */
export const domainListQueryKey = (params: DomainListParams) =>
  [...domainsQueryKey, params] as const

/** 构造列表查询串：跳过空值，搜索词去首尾空格。 */
export function buildDomainListSearchParams(params: DomainListParams): URLSearchParams {
  const search = new URLSearchParams()
  if (params.status) search.set('status', params.status)
  if (params.q?.trim()) search.set('q', params.q.trim())
  if (params.sort) search.set('sort', params.sort)
  if (params.order) search.set('order', params.order)
  if (params.page !== undefined) search.set('page', String(params.page))
  if (params.pageSize !== undefined) search.set('pageSize', String(params.pageSize))
  if (params.tag?.trim()) search.set('tag', params.tag.trim())
  return search
}

export const listDomains = (params: DomainListParams = {}) => {
  const search = buildDomainListSearchParams(params).toString()
  return request<DomainListDto>(search ? `/api/domains?${search}` : '/api/domains')
}

export const createDomain = (input: CreateDomainInput) =>
  request<DomainRow>('/api/domains', { method: 'POST', body: JSON.stringify(input) })

export const updateDomain = (id: number, input: CreateDomainInput) =>
  request<DomainRow>(`/api/domains/${id}`, { method: 'PATCH', body: JSON.stringify(input) })

export const removeDomain = (id: number) =>
  request<void>(`/api/domains/${id}`, { method: 'DELETE' })

export interface RemoveDomainsResult {
  /** 删除成功（含 404 视为已删除）的 id。 */
  deleted: number[]
  /** 删除失败的 id。 */
  failed: number[]
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

/** 并发删除多条域名。404（记录已不存在）算已删除；其余错误算失败，交由调用方重试。 */
export async function removeDomains(ids: number[]): Promise<RemoveDomainsResult> {
  const settled = await Promise.allSettled(
    ids.map((id) =>
      removeDomain(id).then(
        () => ({ id, failed: false }),
        (error: unknown) => ({ id, failed: !isNotFound(error) }),
      ),
    ),
  )
  const deleted: number[] = []
  const failed: number[] = []
  for (const entry of settled) {
    if (entry.status !== 'fulfilled') continue
    if (entry.value.failed) failed.push(entry.value.id)
    else deleted.push(entry.value.id)
  }
  return { deleted, failed }
}
