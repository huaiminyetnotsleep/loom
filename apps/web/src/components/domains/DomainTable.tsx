import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CopyPlus, Pencil, Trash2 } from 'lucide-react'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { focusFirstVisible } from '@/lib/focus'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { pageSelectionState } from './domain-selection'
import { DomainEmptyState } from './DomainEmptyState'
import { StatusBadge } from './StatusBadge'
import { NotesDialog } from '@/components/shared/NotesDialog'

const COUNTDOWN_DOT_STYLE: Record<DomainRow['status'], string> = {
  expired: 'bg-red-400',
  expiring_soon: 'bg-amber-400',
  active: 'bg-emerald-400',
}

export interface DomainTableProps {
  domains: DomainRow[]
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  /** 以该行为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (domain: DomainRow) => void
  /** 已勾选的记录 id；驱动行勾选状态、表头三态与选中行样式。 */
  selectedIds: ReadonlySet<number>
  /** 勾选或取消一条记录。 */
  onToggleDomain: (domain: DomainRow) => void
  /** 表头勾选框：true 全选当前页，false 取消当前页。 */
  onTogglePage: (select: boolean) => void
  /** 表头勾选框的 ref；“取消选择”后焦点回到这里。 */
  headerCheckboxRef?: RefObject<HTMLButtonElement | null>
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 触发按钮断开或不可见时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}

/** 域名表格：只负责展示与回调，删除请求由页面的确认对话框处理。 */
export function DomainTable({
  domains,
  onEdit,
  onDelete,
  onCreateFrom,
  selectedIds,
  onToggleDomain,
  onTogglePage,
  headerCheckboxRef,
  filtered = false,
  onClearFilters,
  fallbackFocusRef,
}: DomainTableProps) {
  const [notesDomain, setNotesDomain] = useState<DomainRow | null>(null)
  // 备注弹窗没有 DialogTrigger，需要自己记录触发它的备注按钮。
  const notesOpenerRef = useRef<HTMLButtonElement | null>(null)
  // 表头勾选框的三种状态：全选、半选、未选；当前页没有数据时不渲染勾选框。
  const selectionState = pageSelectionState(selectedIds, domains)

  const openNotes = (event: React.MouseEvent<HTMLButtonElement>, domain: DomainRow) => {
    notesOpenerRef.current = event.currentTarget
    setNotesDomain(domain)
  }

  // 三种关闭方式（关闭按钮、Esc、遮罩）都会走到这里；原按钮已断开或被断点隐藏时退回稳定控件。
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
                <TableHead className="w-10">
                  {domains.length > 0 && (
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
                  )}
                </TableHead>
                <TableHead>域名</TableHead>
                <TableHead className="whitespace-nowrap">状态</TableHead>
                <TableHead className="whitespace-nowrap">注册日期 - 到期日期</TableHead>
                <TableHead className="min-w-36">标签</TableHead>
                <TableHead className="w-[30%]">备注</TableHead>
                <TableHead className="text-right whitespace-nowrap">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {domains.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="whitespace-normal">
                    <DomainEmptyState
                      filtered={filtered}
                      onClearFilters={onClearFilters}
                      className="min-h-36 py-6"
                    />
                  </TableCell>
                </TableRow>
              ) : (
                domains.map((domain) => {
                  const selected = selectedIds.has(domain.id)
                  return (
                    <TableRow
                      key={domain.id}
                      data-state={selected ? 'selected' : undefined}
                      aria-selected={selected}
                    >
                      <TableCell className="w-10">
                        <Checkbox
                          aria-label={`选择 ${domain.name}`}
                          checked={selected}
                          onCheckedChange={() => onToggleDomain(domain)}
                        />
                      </TableCell>
                      <TableCell className="max-w-56 whitespace-normal">
                        <span className="font-mono break-all">{domain.name}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusBadge status={domain.status} />
                      </TableCell>
                      <TableCell>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              tabIndex={0}
                              className="inline-flex cursor-default items-center gap-1.5 rounded-sm whitespace-nowrap text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {domain.registered_on && (
                                <>
                                  <time
                                    dateTime={domain.registered_on}
                                    className="text-muted-foreground"
                                  >
                                    {formatDomainDate(domain.registered_on)}
                                  </time>
                                  <span aria-hidden="true" className="text-muted-foreground/50">
                                    –
                                  </span>
                                </>
                              )}
                              <time
                                dateTime={domain.expires_on}
                                className="font-medium text-foreground"
                              >
                                {formatDomainDate(domain.expires_on)}
                              </time>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent sideOffset={6}>
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 rounded-full',
                                COUNTDOWN_DOT_STYLE[domain.status],
                              )}
                            />
                            <span>{formatExpiryCountdown(domain.expires_on)}</span>
                          </TooltipContent>
                        </Tooltip>
                      </TableCell>
                      <TableCell className="min-w-36 max-w-64 whitespace-normal">
                        {domain.tags.length > 0 ? (
                          <div
                            className="flex min-w-0 flex-wrap gap-1"
                            aria-label={`${domain.name} 的标签`}
                          >
                            {domain.tags.map((tag) => (
                              <span
                                key={tag}
                                className="max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="w-[30%] max-w-64 whitespace-normal">
                        {domain.notes ? (
                          <button
                            type="button"
                            aria-label={`查看 ${domain.name} 的完整备注`}
                            onClick={(event) => openNotes(event, domain)}
                            className="-mx-1.5 -my-1 block w-full max-w-64 cursor-pointer rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <p className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">
                              {domain.notes}
                            </p>
                          </button>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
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
                                aria-label={`以 ${domain.name} 为模板新建`}
                                onClick={() => onCreateFrom(domain)}
                              >
                                <CopyPlus aria-hidden="true" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={6}>
                              以此新建
                            </TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground hover:text-foreground"
                                aria-label={`编辑 ${domain.name}`}
                                onClick={() => onEdit(domain)}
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
                                aria-label={`删除 ${domain.name}`}
                                onClick={() => onDelete(domain)}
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
      <NotesDialog
        open={notesDomain !== null}
        onOpenChange={(next) => {
          if (!next) setNotesDomain(null)
        }}
        title={`备注 · ${notesDomain?.name ?? ''}`}
        description="查看该域名的完整备注"
        content={notesDomain?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </>
  )
}
