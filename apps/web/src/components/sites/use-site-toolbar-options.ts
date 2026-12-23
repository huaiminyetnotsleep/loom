import { useQuery } from '@tanstack/react-query'
import type { SiteCategory } from '@/api'
import { listSiteCategories, siteCategoriesQueryKey } from '@/api'
import { useQueryRetry } from '@/components/shared/use-query-retry'

const EMPTY_CATEGORIES: SiteCategory[] = []

export interface SiteToolbarOptions {
  /** 分类筛选候选；尚无可展示数据时为空数组。 */
  categories: SiteCategory[]
  /** 分类候选加载失败，或本轮手动重试尚未成功。 */
  categoriesFailed: boolean
  categoriesRetrying: boolean
  retryCategories: () => void
}

/**
 * 站点页工具栏的分类候选项：提升到页面层只请求一次，工具栏只消费结果，
 * 候选失败时可在列表上方提示并只重试失败项。查询键与取数函数保持不变。
 */
export function useSiteToolbarOptions(): SiteToolbarOptions {
  const categoriesQuery = useQuery({
    queryKey: siteCategoriesQueryKey,
    queryFn: listSiteCategories,
  })
  const categoriesRetry = useQueryRetry(categoriesQuery)

  return {
    categories: categoriesQuery.data?.categories ?? EMPTY_CATEGORIES,
    categoriesFailed: categoriesRetry.showError,
    categoriesRetrying: categoriesRetry.retrying,
    retryCategories: categoriesRetry.retry,
  }
}
