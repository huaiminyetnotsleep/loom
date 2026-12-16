import type { MouseEvent } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { SiteRow } from '@/api'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { NotesPreviewButton } from '@/components/shared/NotesPreviewButton'
import { TABLE_STICKY_HEAD_CLASS } from '@/components/shared/list-layout'
import { SiteActiveSwitch } from './SiteActiveSwitch'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteFavoriteStar } from './SiteFavoriteStar'
import { SiteIcon } from './SiteIcon'

/** 表格骨架屏的列占位宽度，与真实表格的列一一对应（顺序与宽度大致相当）。 */
export const SITE_TABLE_SKELETON_COLUMNS = [
  'flex-1', // 站点
  'w-36', // 分类
  'w-[30%]', // 备注
  'w-16', // 状态
  'w-24', // 操作
] as const

export interface SiteTableProps {
  sites: SiteRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 切换一行站点的启用状态；请求由页面统一发出。 */
  onToggleActive: (site: SiteRow) => void
  /** 启用开关请求进行中的站点 id；对应的开关忽略重复触发并显示为不可用。 */
  togglingIds: ReadonlySet<number>
  /** 常用站点 id 集合；undefined 表示收藏数据未就绪，星标不可操作（未知不当作未收藏）。 */
  favoriteIds?: ReadonlySet<number>
  /** 收藏请求进行中的站点 id；同站点与卡片视图共享进行中状态。 */
  favoritingIds: ReadonlySet<number>
  /** 页面级互斥期间（如排序保存）星标整体不可操作；保留焦点，仅拦截点击。 */
  favoriteDisabled?: boolean
  onToggleFavorite: (site: SiteRow) => void
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
  /** 打开某站点备注全文弹窗；弹窗由页面统一持有，切换视图或断点时不会被卸载。 */
  onOpenNotes: (event: MouseEvent<HTMLButtonElement>, site: SiteRow) => void
}

/** 站点表格：名称链接在新标签页打开，备注在弹窗中查看全文，启用开关与行操作由页面处理。 */
export function SiteTable({
  sites,
  filtered = false,
  onClearFilters,
  onToggleActive,
  togglingIds,
  favoriteIds,
  favoritingIds,
  favoriteDisabled,
  onToggleFavorite,
  onEdit,
  onDelete,
  onOpenNotes,
}: SiteTableProps) {
  // lg 表格视图由页面套用 list-layout 的填满高度：本容器成为滚动容器（含横向），
  // shadcn Table 自带的 table-container 不再滚动，表头 sticky 相对本容器生效。
  // 不套填满布局时（空列表、加载失败）容器按内容取自然高度。
  return (
    <div className="overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-auto [&_[data-slot=table-container]]:overflow-visible">
      <TooltipProvider delayDuration={150}>
        <Table>
          <TableHeader className="[&_tr]:border-b-0">
            <TableRow>
              <TableHead className={TABLE_STICKY_HEAD_CLASS}>站点</TableHead>
              <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'min-w-36')}>分类</TableHead>
              <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'w-[30%]')}>备注</TableHead>
              <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'whitespace-nowrap')}>
                状态
              </TableHead>
              <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'text-right whitespace-nowrap')}>
                操作
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sites.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="whitespace-normal">
                  <SiteEmptyState
                    filtered={filtered}
                    onClearFilters={onClearFilters}
                    className="min-h-36 py-6"
                  />
                </TableCell>
              </TableRow>
            ) : (
              sites.map((site) => {
                const favorite = favoriteIds?.has(site.id)
                return (
                  <TableRow key={site.id}>
                    <TableCell className="min-w-48 whitespace-normal">
                      <div className="flex items-center gap-2.5">
                        <SiteIcon site={site} />
                        <div className="flex min-w-0 flex-col">
                          <a
                            href={site.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="max-w-56 truncate font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {site.name}
                          </a>
                          <span
                            className="max-w-56 truncate font-mono text-xs text-muted-foreground"
                            title={site.url}
                          >
                            {site.url}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-64 whitespace-normal">
                      {site.category ? (
                        <span className="inline-block max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground">
                          {site.category}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="w-[30%] max-w-64 whitespace-normal">
                      {site.notes ? (
                        <NotesPreviewButton
                          label={site.name}
                          notes={site.notes}
                          onOpen={(event) => onOpenNotes(event, site)}
                          className="-my-1 w-full max-w-64"
                        />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <SiteActiveSwitch
                        site={site}
                        toggling={togglingIds.has(site.id)}
                        onToggle={onToggleActive}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <SiteFavoriteStar
                              site={site}
                              favorite={favorite}
                              pending={favoritingIds.has(site.id)}
                              disabled={favoriteDisabled}
                              size="icon-sm"
                              className={cn(
                                'text-muted-foreground hover:text-foreground',
                                // 暗色下同样清晰：填充用 amber-400，描边随收藏状态切换。
                                favorite && 'hover:text-amber-500',
                              )}
                              onToggleFavorite={onToggleFavorite}
                            />
                          </TooltipTrigger>
                          <TooltipContent side="top" sideOffset={6}>
                            {favorite ? '取消常用' : '加入常用'}
                          </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:text-foreground"
                              aria-label={`编辑 ${site.name}`}
                              onClick={() => onEdit(site)}
                            >
                              <Pencil aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="top" sideOffset={6}>
                            编辑
                          </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
                              aria-label={`删除 ${site.name}`}
                              onClick={() => onDelete(site)}
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="top" sideOffset={6}>
                            删除
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </TooltipProvider>
    </div>
  )
}
