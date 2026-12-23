import { useQuery } from '@tanstack/react-query'
import type { AccountEmailsDto, AccountSitesDto, AccountTagsDto } from '@loom/contracts/accounts'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  listAccountEmails,
  listAccountSites,
  listAccountTags,
} from '@/api'
import { useQueryRetry } from '@/components/shared/use-query-retry'

const EMPTY_TAGS: AccountTagsDto['tags'] = []
const EMPTY_SITES: AccountSitesDto['sites'] = []
const EMPTY_EMAILS: AccountEmailsDto['emails'] = []

export interface AccountToolbarOptions {
  /** 标签筛选候选；尚无可展示数据时为空数组。 */
  tags: AccountTagsDto['tags']
  /** 站点筛选候选；尚无可展示数据时为空数组。 */
  sites: AccountSitesDto['sites']
  /** 邮箱筛选候选；尚无可展示数据时为空数组。 */
  emails: AccountEmailsDto['emails']
  /**
   * 站点候选是否已有可用快照：查询 data 存在即为 true（含成功返回的空数组，
   * 以及刷新失败或重试时仍保留的缓存）；无缓存的初始加载、失败及重试中为 false。
   */
  sitesLoaded: boolean
  /**
   * 邮箱候选是否已有可用快照：查询 data 存在即为 true（含成功返回的空数组，
   * 以及刷新失败或重试时仍保留的缓存）；无缓存的初始加载、失败及重试中为 false。
   */
  emailsLoaded: boolean
  /** 标签候选加载失败，或本轮手动重试尚未成功。 */
  tagsFailed: boolean
  /** 站点候选加载失败，或本轮手动重试尚未成功。 */
  sitesFailed: boolean
  /** 邮箱候选加载失败，或本轮手动重试尚未成功。 */
  emailsFailed: boolean
  tagsRetrying: boolean
  sitesRetrying: boolean
  emailsRetrying: boolean
  retryTags: () => void
  retrySites: () => void
  retryEmails: () => void
}

/**
 * 账号页工具栏的筛选候选项：提升到页面层只请求一次，工具栏只消费结果，
 * 候选失败时可在列表上方合并提示并只重试失败项。查询键与取数函数保持不变。
 */
export function useAccountToolbarOptions(): AccountToolbarOptions {
  const tagsQuery = useQuery({ queryKey: accountTagsQueryKey, queryFn: listAccountTags })
  const sitesQuery = useQuery({ queryKey: accountSitesQueryKey, queryFn: listAccountSites })
  const emailsQuery = useQuery({ queryKey: accountEmailsQueryKey, queryFn: listAccountEmails })
  const tagsRetry = useQueryRetry(tagsQuery)
  const sitesRetry = useQueryRetry(sitesQuery)
  const emailsRetry = useQueryRetry(emailsQuery)

  return {
    tags: tagsQuery.data?.tags ?? EMPTY_TAGS,
    sites: sitesQuery.data?.sites ?? EMPTY_SITES,
    emails: emailsQuery.data?.emails ?? EMPTY_EMAILS,
    sitesLoaded: sitesQuery.data !== undefined,
    emailsLoaded: emailsQuery.data !== undefined,
    tagsFailed: tagsRetry.showError,
    sitesFailed: sitesRetry.showError,
    emailsFailed: emailsRetry.showError,
    tagsRetrying: tagsRetry.retrying,
    sitesRetrying: sitesRetry.retrying,
    emailsRetrying: emailsRetry.retrying,
    retryTags: tagsRetry.retry,
    retrySites: sitesRetry.retry,
    retryEmails: emailsRetry.retry,
  }
}
