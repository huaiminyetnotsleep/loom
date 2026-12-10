import { request } from './client'
import type { DomainDto, DomainInput } from '@loom/contracts/domains'

export type DomainRow = DomainDto

export type CreateDomainInput = DomainInput

/** 域名列表的 React Query 缓存键；查询与失效统一引用。 */
export const domainsQueryKey = ['domains'] as const

export const listDomains = () => request<{ domains: DomainRow[] }>('/api/domains')

export const createDomain = (input: CreateDomainInput) =>
  request<DomainRow>('/api/domains', { method: 'POST', body: JSON.stringify(input) })

export const updateDomain = (id: number, input: CreateDomainInput) =>
  request<DomainRow>(`/api/domains/${id}`, { method: 'PATCH', body: JSON.stringify(input) })

export const removeDomain = (id: number) =>
  request<void>(`/api/domains/${id}`, { method: 'DELETE' })
