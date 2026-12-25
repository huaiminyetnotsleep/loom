import type { MouseEvent, RefObject } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { SiteListRow, SiteRow } from '@/api'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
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
import { TABLE_CHIP_CLASS } from '@/components/shared/TableChips'
import { SkeletonText, type TableColumnDef } from '@/components/shared/TableSkeleton'
import {
  TABLE_EMPTY_VALUE_CLASS,
  TABLE_ROW_ACTION_CLASS,
  TABLE_STICKY_HEAD_CLASS,
  tableStickyActionsCellClass,
  tableStickyActionsHeadClass,
  tableStickyActionsScrollPaddingClass,
} from '@/components/shared/list-layout'
import { pageSelectionState } from './site-selection'
import { siteAccountsButtonLabel } from './site-accounts'
import { SiteActiveSwitch } from './SiteActiveSwitch'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteFavoriteStar } from './SiteFavoriteStar'
import { SiteIcon } from './SiteIcon'

/**
 * 站点表格的列定义：真实表头、表体单元格和加载骨架共用这一份列顺序与宽度类。
 * 各 placeholder 里的文字是不可见的典型内容，只用来撑出列宽和行高；修改时保持典型长度。
 */
export const SITE_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'select',
    label: '',
    // 勾选列：真实表头/单元格的复选框会触发基础类的 pr-0 收窄；骨架没有复选框，
    // 显式写同款宽度与 pr-0，并用方块占位模拟复选框。
    headClassName: 'w-10 pr-0',
    cellClassName: 'w-10 pr-0',
    placeholder: <Skeleton className="size-4" />,
  },
  {
    key: 'name',
    label: '站点',
    // 表头不设宽度；单元格下限 min-w-48（192px），含站点图标与名称、地址两行。
    cellClassName: 'min-w-48 whitespace-normal',
    placeholder: (
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-8 shrink-0 rounded-md" />
        <div className="flex min-w-0 flex-col">
          <SkeletonText className="w-fit max-w-56 truncate font-medium">域名-注册商</SkeletonText>
          <SkeletonText className="w-fit max-w-56 truncate font-mono text-xs text-muted-foreground">
            https://platform.pages.example
          </SkeletonText>
        </div>
      </div>
    ),
  },
  {
    key: 'category',
    label: '分类',
    headClassName: 'min-w-36',
    cellClassName: 'max-w-64 whitespace-normal',
    placeholder: (
      <SkeletonText
        className={cn('inline-block max-w-full break-all', TABLE_CHIP_CLASS)}
        barClassName="rounded-md"
      >
        注册商
      </SkeletonText>
    ),
  },
  {
    key: 'accounts',
    label: '账号',
    headClassName: 'whitespace-nowrap text-right',
    cellClassName: 'whitespace-nowrap text-right',
    placeholder: (
      <span className="-mx-1.5 inline-flex items-center rounded-md px-1.5 py-1 text-sm text-muted-foreground tabular-nums">
        <SkeletonText>1 个账号</SkeletonText>
      </span>
    ),
  },
  {
    key: 'notes',
    label: '备注',
    headClassName: 'w-[24%] min-w-40',
    cellClassName: 'w-[24%] min-w-40 max-w-64 whitespace-normal',
    placeholder: (
      <div className="-mx-1.5 -my-1 block w-full max-w-64 rounded-md px-1.5 py-1 text-left text-muted-foreground">
        <SkeletonText
          className="block w-full"
          contentClassName="line-clamp-1 text-sm wrap-anywhere whitespace-pre-wrap"
          barClassName="top-0 translate-y-0"
        >
          常用的内部主站点
        </SkeletonText>
      </div>
    ),
  },
  {
    key: 'status',
    label: '状态',
    headClassName: 'whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />,
  },
  {
    key: 'actions',
    label: '操作',
    headClassName: `${tableStickyActionsHeadClass('threeActions')} text-right whitespace-nowrap`,
    cellClassName: tableStickyActionsCellClass('threeActions'),
    placeholder: (
      <div className="flex justify-end gap-1">
        <Skeleton className="size-7" />
        <Skeleton className="size-7" />
        <Skeleton className="size-7" />
      </div>
    ),
  },
]

// 真实表格按列取宽度类；表头宽度类来自同一份列定义。
const [
  selectColumn,
  nameColumn,
  categoryColumn,
  accountsColumn,
  notesColumn,
  statusColumn,
  actionsColumn,
] = SITE_TABLE_COLUMNS

/** 账号数文字按钮：与备注预览按钮同一套行内可点样式，数字用表格数字对齐。 */
const ACCOUNT_COUNT_BUTTON_CLASS =
  '-mx-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground tabular-nums transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

export interface SiteTableProps {
  /** 列表接口返回的站点行，带实时统计的账号数量。 */
  sites: SiteListRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  onCreate?: () => void
  /** 已勾选的记录 id；驱动行勾选状态、表头三态与选中行样式。 */
  selectedIds: ReadonlySet<number>
  /** 勾选或取消一条记录。 */
  onToggleSite: (site: SiteRow) => void
  /** 表头勾选框：true 全选当前页，false 取消当前页。 */
  onTogglePage: (select: boolean) => void
  /** 表头勾选框的 ref；「取消选择」后焦点回到这里。 */
  headerCheckboxRef?: RefObject<HTMLButtonElement | null>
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
  /** 打开某站点的账号清单弹窗；同样由页面统一持有并记录触发按钮。 */
  onOpenAccounts: (event: MouseEvent<HTMLButtonElement>, site: SiteRow) => void
}

/** 站点表格：名称链接在新标签页打开，备注在弹窗中查看全文，勾选、启用开关与行操作由页面处理。 */
export function SiteTable({
  sites,
  filtered = false,
  onClearFilters,
  onCreate,
  selectedIds,
  onToggleSite,
  onTogglePage,
  headerCheckboxRef,
  onToggleActive,
  togglingIds,
  favoriteIds,
  favoritingIds,
  favoriteDisabled,
  onToggleFavorite,
  onEdit,
  onDelete,
  onOpenNotes,
  onOpenAccounts,
}: SiteTableProps) {
  // 表头勾选框的三种状态：全选、半选、未选；当前页没有数据时不渲染勾选框。
  const selectionState = pageSelectionState(selectedIds, sites)

  // 外框负责滚动，解除 Table 内层的滚动限制，让表头相对外框吸顶。
  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-auto [&_[data-slot=table-container]]:overflow-visible',
        tableStickyActionsScrollPaddingClass('threeActions'),
      )}
    >
      <TooltipProvider delayDuration={150}>
        <Table>
          <TableHeader className="[&_tr]:border-b-0">
            <TableRow>
              {SITE_TABLE_COLUMNS.map((column) => (
                <TableHead
                  key={column.key}
                  className={cn(TABLE_STICKY_HEAD_CLASS, column.headClassName)}
                >
                  {column.key === 'select'
                    ? sites.length > 0 && (
                        <Checkbox
                          ref={headerCheckboxRef}
                          aria-label="全选本页"
                          checked={
                            selectionState === 'none'
                              ? false
                              : selectionState === 'all'
                                ? true
                                : 'indeterminate'
                          }
                          onCheckedChange={(checked) => onTogglePage(checked === true)}
                        />
                      )
                    : column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sites.length === 0 ? (
              <TableRow>
                <TableCell colSpan={SITE_TABLE_COLUMNS.length} className="whitespace-normal">
                  <SiteEmptyState
                    filtered={filtered}
                    onClearFilters={onClearFilters}
                    onCreate={onCreate}
                    className="min-h-36 py-6"
                  />
                </TableCell>
              </TableRow>
            ) : (
              sites.map((site) => {
                const favorite = favoriteIds?.has(site.id)
                const selected = selectedIds.has(site.id)
                return (
                  <TableRow
                    key={site.id}
                    className="group/row"
                    data-state={selected ? 'selected' : undefined}
                    aria-selected={selected}
                  >
                    <TableCell className={selectColumn.cellClassName}>
                      <Checkbox
                        aria-label={`选择 ${site.name}`}
                        checked={selected}
                        onCheckedChange={() => onToggleSite(site)}
                      />
                    </TableCell>
                    <TableCell className={nameColumn.cellClassName}>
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
                    <TableCell className={categoryColumn.cellClassName}>
                      {site.category ? (
                        <span className={cn('inline-block max-w-full break-all', TABLE_CHIP_CLASS)}>
                          {site.category}
                        </span>
                      ) : (
                        <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
                      )}
                    </TableCell>
                    <TableCell className={accountsColumn.cellClassName}>
                      {site.account_count > 0 ? (
                        <button
                          type="button"
                          aria-label={siteAccountsButtonLabel(site)}
                          onClick={(event) => onOpenAccounts(event, site)}
                          className={ACCOUNT_COUNT_BUTTON_CLASS}
                        >
                          {site.account_count} 个账号
                        </button>
                      ) : (
                        <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
                      )}
                    </TableCell>
                    <TableCell className={notesColumn.cellClassName}>
                      {site.notes ? (
                        <NotesPreviewButton
                          label={site.name}
                          notes={site.notes}
                          lines={1}
                          onOpen={(event) => onOpenNotes(event, site)}
                          className="-my-1 w-full max-w-64"
                        />
                      ) : (
                        <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
                      )}
                    </TableCell>
                    <TableCell className={statusColumn.cellClassName}>
                      <SiteActiveSwitch
                        site={site}
                        toggling={togglingIds.has(site.id)}
                        onToggle={onToggleActive}
                      />
                    </TableCell>
                    <TableCell className={actionsColumn.cellClassName}>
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
                                'transition-colors',
                                favorite ? 'hover:text-amber-500' : TABLE_ROW_ACTION_CLASS,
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
                              className={TABLE_ROW_ACTION_CLASS}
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
                              className={cn(
                                TABLE_ROW_ACTION_CLASS,
                                'hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive dark:hover:bg-destructive/20',
                              )}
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
