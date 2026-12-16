import { Pencil, Trash2, Users } from 'lucide-react'
import { isHttpUrl } from '@loom/contracts/sites'
import type { MouseEvent, ReactNode } from 'react'
import type { SiteListRow, SiteRow } from '@/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { SiteIcon } from './SiteIcon'
import { SiteFavoriteStar } from './SiteFavoriteStar'
import { siteAccountsButtonLabel } from './site-accounts'

export interface SiteCardProps {
  /** 列表接口返回的站点行，带实时统计的账号数量。 */
  site: SiteListRow
  /** 编辑回调；仅普通卡片（非 favoriteOnly）需要，常用分组卡片不渲染这些入口。 */
  onEdit?: (site: SiteRow) => void
  /** 删除回调；仅普通卡片（非 favoriteOnly）需要，常用分组卡片不渲染这些入口。 */
  onDelete?: (site: SiteRow) => void
  /** 打开账号清单弹窗；弹窗由页面统一持有并记录触发按钮，常用分组卡片同样提供。 */
  onOpenAccounts?: (event: MouseEvent<HTMLButtonElement>, site: SiteRow) => void
  /** 常用分组卡片：只保留主体与取消常用星标，不再提供编辑/删除入口。 */
  favoriteOnly?: boolean
  /** 收藏状态：true 已收藏、false 未收藏、undefined 未知（收藏数据未就绪，星标不可操作）。 */
  favorite?: boolean
  /** 该站点的收藏请求进行中；与同站点其他星标共享。 */
  favoritePending?: boolean
  /** 页面级互斥期间（如排序保存）星标整体不可操作；保留焦点，仅拦截点击。 */
  favoriteDisabled?: boolean
  onToggleFavorite?: (site: SiteRow) => void
  /** 渲染在主体最左侧的插槽（如常用卡片的拖拽手柄）；不影响其余结构与 72px 高度。 */
  leadingSlot?: ReactNode
}

// 卡片网格（分组列表共用）：桌面横纵间距 16px，手机 12px；最小列 16rem 保证约
// 900px 卡片区仍为三列。拖拽排序的常用分组与普通分类分组使用同一布局。
export const SITE_CARD_GRID_CLASS =
  'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] items-start gap-3 lg:gap-4'

// 单卡布局总高 72px：上下内边距 16px×2 + 图标 40px = 72px；ring-1 只是视觉边，不参与布局。
// Card 自带的 py-(--card-spacing) 已由 py-0 覆盖，避免内边距叠加。
const CARD_BODY_CLASS = 'flex min-w-0 flex-1 items-center gap-3.5 px-4 py-4'
const CARD_LINK_CLASS = cn(
  CARD_BODY_CLASS,
  'rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
)
// 操作按钮始终占位，显隐只改透明度与指针事件，避免布局跳动与隐藏区误点；
// 无悬停设备默认直接可见，键盘 Tab 进入时由 focus-within 显示。
// 导出给拖拽手柄等同样遵循该约定的站点卡片控件复用。
export const HOVER_REVEAL_CLASS = cn(
  'group-hover:pointer-events-auto group-hover:opacity-100',
  'group-focus-within:pointer-events-auto group-focus-within:opacity-100',
  '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0',
)
const CARD_ACTIONS_CLASS = cn(
  'flex shrink-0 items-center gap-0.5 opacity-100 pointer-events-auto transition-opacity duration-150',
  HOVER_REVEAL_CLASS,
)
const CARD_ACTION_BUTTON_CLASS = 'touch-manipulation text-muted-foreground active:scale-[0.98]'
// 星标与编辑/删除共用上述显隐约定；已收藏的星标始终可见（不用悬停显隐类）。
const CARD_FAVORITE_AREA_CLASS = 'flex shrink-0 items-center gap-0.5 pr-2'

/** 站点紧凑卡片：图标、名称与网址，星标与编辑/删除在悬停/聚焦时显现（已收藏星标常显）。 */
export function SiteCard({
  site,
  onEdit,
  onDelete,
  onOpenAccounts,
  favoriteOnly = false,
  favorite,
  favoritePending,
  favoriteDisabled,
  onToggleFavorite,
  leadingSlot,
}: SiteCardProps) {
  // 常用分组卡片（favoriteOnly）的星标固定为已收藏；普通卡片跟随收藏数据（未知为 undefined）。
  const favoriteState = favoriteOnly ? true : favorite
  const hasUrl = isHttpUrl(site.url)
  const body = (
    <>
      <SiteIcon
        site={site}
        className="size-10 rounded-xl border border-border/70 bg-background text-sm shadow-xs"
      />
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <span className="min-w-0 truncate text-sm leading-5 font-medium" title={site.name}>
          {site.name}
        </span>
        {hasUrl ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={site.url}>
            {site.url}
          </span>
        ) : (
          <span className="min-w-0 truncate text-xs text-muted-foreground">暂无网址</span>
        )}
      </span>
    </>
  )

  return (
    <Card
      data-site-card
      className="group ring-border/60 min-w-0 gap-0 rounded-xl py-0 shadow-xs transition-colors duration-200 hover:bg-accent/40 hover:ring-foreground/20 focus-within:ring-foreground/20"
    >
      <div className="flex min-w-0 items-center">
        {leadingSlot}
        {hasUrl ? (
          <a href={site.url} target="_blank" rel="noopener noreferrer" className={CARD_LINK_CLASS}>
            {body}
          </a>
        ) : (
          <div className={CARD_BODY_CLASS}>{body}</div>
        )}
        <div className={CARD_FAVORITE_AREA_CLASS}>
          {/* 账号数入口：有账号时常显（不随悬停显隐），高度与 icon 操作按钮一致；
              没有账号时不渲染，卡片布局与原先完全一致。 */}
          {site.account_count > 0 && (
            <Button
              type="button"
              variant="ghost"
              className={cn(CARD_ACTION_BUTTON_CLASS, 'gap-1 px-1.5')}
              aria-label={siteAccountsButtonLabel(site)}
              onClick={(event) => onOpenAccounts?.(event, site)}
            >
              <Users aria-hidden="true" />
              <span className="text-xs tabular-nums">{site.account_count}</span>
            </Button>
          )}
          <SiteFavoriteStar
            site={site}
            favorite={favoriteState}
            pending={favoritePending}
            disabled={favoriteDisabled}
            size="icon"
            className={cn(
              CARD_ACTION_BUTTON_CLASS,
              'opacity-100 pointer-events-auto',
              // 未收藏（或未知）时与编辑/删除同样在桌面 hover / focus-within 显现，
              // 触屏（无悬停）直接可见可点；已收藏时不带悬停显隐类、保持常显。
              !favoriteState && HOVER_REVEAL_CLASS,
            )}
            onToggleFavorite={onToggleFavorite}
          />
          {!favoriteOnly && (
            <div className={CARD_ACTIONS_CLASS}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={CARD_ACTION_BUTTON_CLASS}
                aria-label={`编辑 ${site.name}`}
                onClick={() => onEdit?.(site)}
              >
                <Pencil aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  CARD_ACTION_BUTTON_CLASS,
                  'hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20',
                )}
                aria-label={`删除 ${site.name}`}
                onClick={() => onDelete?.(site)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}
