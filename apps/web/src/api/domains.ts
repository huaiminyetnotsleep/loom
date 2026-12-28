import { isValidCalendarDate } from '@loom/contracts/time-zone'
import { request } from './client'
import { buildSearchParams } from './query'
import type {
  DomainBatchDeleteInput,
  DomainBatchDeleteResultDto,
  DomainDto,
  DomainInput,
  DomainListDto,
  DomainListOrder,
  DomainListSort,
  DomainSitesDto,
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
  /** 按站点筛选：注册商或 DNS 是该站点的域名都算。 */
  site?: number
}

export type DomainTag = DomainTagsDto['tags'][number]

export const tagsQueryKey = ['tags'] as const

export const listTags = () => request<DomainTagsDto>('/api/tags')

/**
 * 域名页「有域名的站点」候选的缓存键：至少被一个域名当作注册商或 DNS 的站点
 * 及域名数，与域名列表、域名标签相互独立；删除域名与保存表单后需要显式失效。
 */
export const domainSitesQueryKey = ['domain-sites'] as const

export const listDomainSites = () => request<DomainSitesDto>('/api/domain-sites')

/** 域名列表的 React Query 缓存键前缀；增删改后用该前缀失效所有参数组合。 */
export const domainsQueryKey = ['domains'] as const

/**
 * 带参数的列表查询键；参数对象会被 React Query 稳定序列化。
 * 传入系统当地日历日时一并进入键：跨日/切时区换日后的新键与旧缓存、旧在途请求隔离。
 */
export const domainListQueryKey = (params: DomainListParams, localDate?: string | null) =>
  localDate === undefined
    ? ([...domainsQueryKey, params] as const)
    : ([...domainsQueryKey, params, localDate] as const)

/** 构造列表查询串：跳过空值，搜索词去首尾空格。 */
export function buildDomainListSearchParams(params: DomainListParams): URLSearchParams {
  return buildSearchParams({
    status: params.status,
    q: params.q,
    sort: params.sort,
    order: params.order,
    page: params.page,
    pageSize: params.pageSize,
    tag: params.tag,
    site: params.site,
  })
}

export const listDomains = async (params: DomainListParams = {}) => {
  const search = buildDomainListSearchParams(params).toString()
  const data = await request<DomainListDto>(search ? `/api/domains?${search}` : '/api/domains')
  // 边界校验：缺少或非法的 today 快照绝不能落入界面充当状态基准。
  const candidate: unknown = data
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    !('today' in candidate) ||
    !isValidCalendarDate(candidate.today)
  ) {
    throw new Error('Invalid domain list response')
  }
  return data
}

export const createDomain = (input: CreateDomainInput) =>
  request<DomainRow>('/api/domains', { method: 'POST', body: JSON.stringify(input) })

export const updateDomain = (id: number, input: CreateDomainInput) =>
  request<DomainRow>(`/api/domains/${id}`, { method: 'PATCH', body: JSON.stringify(input) })

export const removeDomain = (id: number) =>
  request<void>(`/api/domains/${id}`, { method: 'DELETE' })

/** 批量删除的单条目标：id 加发起删除时的名称快照。 */
export type DomainBatchDeleteItem = DomainBatchDeleteInput['domainIds'][number]

/**
 * 整批删除域名：一次请求携带每条目标的 id 与名称快照，服务端核对通过后整批
 * 原子删除；任何一条已不存在或名称已变化时整批不删并返回 409（batch_conflict），
 * 由调用方引导取消当前勾选后重新选择。
 */
export const batchDeleteDomains = (items: DomainBatchDeleteItem[]) =>
  request<DomainBatchDeleteResultDto>('/api/domains/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ domainIds: items }),
  })
