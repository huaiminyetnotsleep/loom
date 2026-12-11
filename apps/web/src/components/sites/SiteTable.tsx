import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { SiteRow } from '@/api'
import { cn } from '@/lib/utils'
import { focusFirstVisible } from '@/lib/focus'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteIcon } from './SiteIcon'

export interface SiteTableProps {
  sites: SiteRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 切换一行站点的启用状态；请求由页面统一发出。 */
  onToggleActive: (site: SiteRow) => void
  /** 启用开关请求进行中的站点 id；对应的开关忽略重复触发并显示为不可用。 */
  togglingIds: ReadonlySet<number>
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
  /** 触发按钮断开或不可见时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}

/** 站点表格：名称链接在新标签页打开，备注在弹窗中查看全文，启用开关与行操作由页面处理。 */
export function SiteTable({
  sites,
  filtered = false,
  onClearFilters,
  onToggleActive,
  togglingIds,
  onEdit,
  onDelete,
  fallbackFocusRef,
}: SiteTableProps) {
  const [notesSite, setNotesSite] = useState<SiteRow | null>(null)
  // 备注弹窗没有 DialogTrigger，需要自己记录触发它的备注按钮。
  const notesOpenerRef = useRef<HTMLButtonElement | null>(null)

  const openNotes = (event: React.MouseEvent<HTMLButtonElement>, site: SiteRow) => {
    notesOpenerRef.current = event.currentTarget
    setNotesSite(site)
  }

  // 三种关闭方式（关闭按钮、Esc、遮罩）都会走到这里；原按钮已断开时退回稳定控件。
  const restoreNotesFocus = (event: Event) => {
    if (focusFirstVisible(notesOpenerRef.current, fallbackFocusRef?.current)) {
      event.preventDefault()
    }
  }

  return (
    <>
      <div className="overflow-hidden rounded-lg border">
        <TooltipProvider delayDuration={150}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>站点</TableHead>
                <TableHead className="min-w-36">分类</TableHead>
                <TableHead className="w-[30%]">备注</TableHead>
                <TableHead className="whitespace-nowrap">状态</TableHead>
                <TableHead className="text-right whitespace-nowrap">操作</TableHead>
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
                sites.map((site) => (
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
                        <button
                          type="button"
                          aria-label={`查看 ${site.name} 的完整备注`}
                          onClick={(event) => openNotes(event, site)}
                          className="-mx-1.5 -my-1 block w-full max-w-64 cursor-pointer rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <p className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">
                            {site.notes}
                          </p>
                        </button>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {/* 进行中不用 disabled：禁用会把焦点甩到 body，键盘用户得重新 Tab。
                          用 aria-disabled + 半透明外观，配合 onCheckedChange 里忽略重复触发。 */}
                      <Switch
                        checked={site.is_active}
                        onCheckedChange={() => {
                          if (togglingIds.has(site.id)) return
                          onToggleActive(site)
                        }}
                        aria-disabled={togglingIds.has(site.id) || undefined}
                        className={cn(togglingIds.has(site.id) && 'opacity-50')}
                        aria-label={`启用 ${site.name}`}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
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
                ))
              )}
            </TableBody>
          </Table>
        </TooltipProvider>
      </div>
      <NotesDialog
        open={notesSite !== null}
        onOpenChange={(next) => {
          if (!next) setNotesSite(null)
        }}
        title={`备注 · ${notesSite?.name ?? ''}`}
        description="查看该站点的完整备注"
        content={notesSite?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </>
  )
}
