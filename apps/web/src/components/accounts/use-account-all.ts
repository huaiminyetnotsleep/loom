import { useCallback, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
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

/**
 * 未筛选账号整表查询已成功写入数据的次数（创建前快照、创建后刷新都各算一次）。
 * 快捷新建账号用它做同步基线：只有创建之后的新成功写入才会让计数超过基线，
 * 不依赖本地毫秒时间比较。
 */
export function getUnfilteredAccountsUpdateCount(queryClient: QueryClient): number {
  return queryClient.getQueryState(allAccountsQueryKey)?.dataUpdateCount ?? 0
}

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
  const queryClient = useQueryClient()
  const query = useQuery({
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
  // 订阅查询缓存，保证每次成功写入（哪怕同一毫秒、数据引用被结构共享复用）都会
  // 触发使用方拿到递增的更新次数。
  const subscribe = useCallback(
    (onStoreChange: () => void) => queryClient.getQueryCache().subscribe(() => onStoreChange()),
    [queryClient],
  )
  const getSnapshot = () => getUnfilteredAccountsUpdateCount(queryClient)
  const dataUpdateCount = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return { ...query, dataUpdateCount }
}
