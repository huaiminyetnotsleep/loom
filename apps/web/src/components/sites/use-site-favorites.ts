import { useQuery } from '@tanstack/react-query'
import { listSiteFavorites, siteFavoritesQueryKey } from '@/api'

/**
 * 常用站点查询：页面级单实例，卡片与表格两个视图共用同一份缓存。
 * 数据未就绪（加载中或失败）时 `data` 为 undefined，星标按「未知」处理、不可操作，
 * 绝不把未知当作全未收藏；星标变更由 toggleSiteFavorite 精确失效本键并等待重取，
 * 以最新服务端结果为准，不失效站点列表。
 */
export function useSiteFavorites() {
  return useQuery({
    queryKey: siteFavoritesQueryKey,
    queryFn: listSiteFavorites,
  })
}
