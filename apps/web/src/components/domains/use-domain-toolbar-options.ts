import { useQuery } from '@tanstack/react-query'
import type { DomainSitesDto, DomainTagsDto } from '@loom/contracts/domains'
import { domainSitesQueryKey, listDomainSites, listTags, tagsQueryKey } from '@/api'
import { useQueryRetry } from '@/components/shared/use-query-retry'

const EMPTY_TAGS: DomainTagsDto['tags'] = []
const EMPTY_SITES: DomainSitesDto['sites'] = []

export interface DomainToolbarOptions {
  /** 标签筛选候选；尚无可展示数据时为空数组。 */
  tags: DomainTagsDto['tags']
  /** 有域名的站点候选；尚无可展示数据时为空数组。 */
  sites: DomainSitesDto['sites']
  /** 标签候选加载失败，或本轮手动重试尚未成功。 */
  tagsFailed: boolean
  /** 站点候选加载失败，或本轮手动重试尚未成功。 */
  sitesFailed: boolean
  tagsRetrying: boolean
  sitesRetrying: boolean
  retryTags: () => void
  retrySites: () => void
}

/**
 * 域名页工具栏的筛选候选项：提升到页面层只请求一次，工具栏只消费结果，
 * 候选失败时可在列表上方合并提示并只重试失败项。查询键与取数函数保持不变。
 */
export function useDomainToolbarOptions(): DomainToolbarOptions {
  const tagsQuery = useQuery({ queryKey: tagsQueryKey, queryFn: listTags })
  const sitesQuery = useQuery({ queryKey: domainSitesQueryKey, queryFn: listDomainSites })
  const tagsRetry = useQueryRetry(tagsQuery)
  const sitesRetry = useQueryRetry(sitesQuery)

  return {
    tags: tagsQuery.data?.tags ?? EMPTY_TAGS,
    sites: sitesQuery.data?.sites ?? EMPTY_SITES,
    tagsFailed: tagsRetry.showError,
    sitesFailed: sitesRetry.showError,
    tagsRetrying: tagsRetry.retrying,
    sitesRetrying: sitesRetry.retrying,
    retryTags: tagsRetry.retry,
    retrySites: sitesRetry.retry,
  }
}
