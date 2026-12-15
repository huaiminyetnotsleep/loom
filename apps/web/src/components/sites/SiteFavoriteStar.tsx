import { Star } from 'lucide-react'
import type { SiteRow } from '@/api'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface SiteFavoriteStarProps {
  site: SiteRow
  /** 收藏状态：true 已收藏、false 未收藏、undefined 未知（收藏数据未就绪，星标不可操作）。 */
  favorite?: boolean
  /** 该站点的收藏请求进行中；与同站点其他星标共享。 */
  pending?: boolean
  /** 页面级互斥期间（如排序保存）的额外不可操作标记；与 pending 一样只拦截点击，不丢焦点。 */
  disabled?: boolean
  /** 按钮尺寸：卡片用 icon，表格行用 icon-sm。 */
  size: 'icon' | 'icon-sm'
  /** 按钮外观类：显隐约定（卡片悬停显现、已收藏常显）与配色由调用方补充。 */
  className?: string
  onToggleFavorite?: (site: SiteRow) => void
}

/**
 * 星标按钮（卡片与表格共用）：收藏状态由 aria-label 表达（加入常用/取消常用），
 * 未知、进行中或被页面级互斥禁用时不可操作且降透明度；未知不当作未收藏。
 * 不可操作一律用 aria-disabled + 点击拦截，不用 disabled 属性（会把焦点甩到 body）。
 */
export function SiteFavoriteStar({
  site,
  favorite,
  pending,
  disabled,
  size,
  className,
  onToggleFavorite,
}: SiteFavoriteStarProps) {
  const usable = favorite !== undefined && !pending && !disabled
  return (
    <Button
      type="button"
      variant="ghost"
      size={size}
      className={className}
      aria-label={favorite ? `取消常用 ${site.name}` : `加入常用 ${site.name}`}
      aria-disabled={!usable || undefined}
      data-site-favorite={site.id}
      onClick={() => {
        if (!usable) return
        onToggleFavorite?.(site)
      }}
    >
      <Star
        aria-hidden="true"
        className={cn(
          'transition-colors',
          favorite ? 'fill-amber-400 text-amber-500' : '',
          !usable && 'opacity-50',
        )}
      />
    </Button>
  )
}
