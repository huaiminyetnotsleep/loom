import { useQuery } from '@tanstack/react-query'
import { accountsQueryKey, listAccounts } from '@/api'
import { fetchAllPages } from '@/components/shared/all-pages'

/** 账号整表加载的单页大小，取服务端允许的最大值以减少请求轮数。 */
export const ACCOUNTS_ALL_PAGE_SIZE = 100

/** 同时在途的补页请求上限，避免对后端形成无界并发。 */
const ACCOUNTS_ALL_CONCURRENCY = 3

/**
 * 账号整表缓存的保鲜期：期间反复打开表单不再重复请求；账号的新建、编辑、
 * 删除会失效 `accounts` 前缀，缓存随即变陈旧并在下次使用时刷新。
 */
export const ACCOUNTS_ALL_STALE_TIME_MS = 30_000

/** 账号整表查询的缓存键：挂在 `accounts` 前缀之下，账号增删改后随前缀一起失效。 */
export const allAccountsQueryKey = [...accountsQueryKey, 'all'] as const

export interface UseAccountAllAccountsOptions {
  /** 只有需要整表候选的表单打开时才请求；关闭时关掉查询避免多余请求。 */
  enabled: boolean
}

/**
 * 账号整表查询：按现有分页接口取齐全部账号（含停用的，由调用方自行标注），
 * 交由 React Query 缓存。`listAccounts` 暂不接收取消信号：中止后共享实现仍会
 * 停止调度后续页，在途的页请求由 Query 丢弃其迟到结果。
 */
export function useAccountAllAccounts({ enabled }: UseAccountAllAccountsOptions) {
  return useQuery({
    queryKey: allAccountsQueryKey,
    queryFn: ({ signal }) =>
      fetchAllPages(
        {
          concurrency: ACCOUNTS_ALL_CONCURRENCY,
          fetchPage: (page) => listAccounts({ page, pageSize: ACCOUNTS_ALL_PAGE_SIZE }),
          pageRows: (dto) => dto.accounts,
          rowKey: (row) => row.id,
        },
        signal,
      ),
    enabled,
    staleTime: ACCOUNTS_ALL_STALE_TIME_MS,
  })
}
