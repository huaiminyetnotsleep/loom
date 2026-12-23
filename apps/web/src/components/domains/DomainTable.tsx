import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CopyPlus, Pencil, Trash2 } from 'lucide-react'
import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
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
import { CopyButton } from '@/components/shared/CopyButton'
import { pageSelectionState } from './domain-selection'
import { DomainEmptyState } from './DomainEmptyState'
import { DomainFeeCell } from './DomainFee'
import { StatusBadge } from './StatusBadge'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { NotesPreviewButton } from '@/components/shared/NotesPreviewButton'
import {
  TABLE_STICKY_HEAD_CLASS,
  tableStickyActionsCellClass,
  tableStickyActionsHeadClass,
  tableStickyActionsScrollPaddingClass,
} from '@/components/shared/list-layout'
import { useNotesDialog } from '@/components/shared/use-notes-dialog'

const COUNTDOWN_DOT_STYLE: Record<DomainRow['status'], string> = {
  expired: 'bg-red-400',
  expiring_soon: 'bg-amber-400',
  active: 'bg-emerald-400',
}

/** 纯函数：元素内容是否横向溢出可视宽度（被截断）。 */
export function isTextTruncated(el: { scrollWidth: number; clientWidth: number }): boolean {
  return el.scrollWidth > el.clientWidth
}

/** 监听域名文字块的尺寸变化同步截断状态；环境没有 ResizeObserver 时按未截断处理。 */
function useTextTruncated(ref: RefObject<HTMLElement | null>, text: string): boolean {
  const [truncated, setTruncated] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (el === null || typeof ResizeObserver === 'undefined') return
    const sync = () => setTruncated(isTextTruncated(el))
    // 换了文字而文字块宽度恰好没变时 ResizeObserver 不会回调，先直接量一次，
    // 避免上一轮的截断状态残留成 true、对完整可见的域名弹出悬停全文。
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, text])
  return truncated
}

/** 域名格：单行展示，放不下时省略号；被截断才悬停看全文，左侧一键复制。 */
function DomainNameCell({ name }: { name: string }) {
  const textRef = useRef<HTMLSpanElement | null>(null)
  const truncated = useTextTruncated(textRef, name)
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <CopyButton value={name} label={`复制域名 ${name}`} copiedMessage="已复制域名" />
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            ref={textRef}
            tabIndex={0}
            className="min-w-0 truncate font-mono rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {name}
          </span>
        </TooltipTrigger>
        {truncated && (
          <TooltipContent side="top" sideOffset={6}>
            {name}
          </TooltipContent>
        )}
      </Tooltip>
    </div>
  )
}

/**
 * 关联列（注册商/DNS）的单元格：第一行站点名、第二行小字登录账号；只填了站点
 * 只显示第一行，都没填显示占位符。超长截断，悬停经 title 看全文。
 */
function DomainLinkCell({
  site,
  account,
}: {
  site: DomainSiteRef | null
  account: DomainAccountRef | null
}) {
  if (site === null && account === null) {
    return <span className="text-muted-foreground">—</span>
  }
  return (
    <div className="min-w-0">
      {site && (
        <span className="block max-w-32 truncate" title={site.name}>
          {site.name}
        </span>
      )}
      {account && (
        <span
          className="block max-w-32 truncate text-xs text-muted-foreground"
          title={account.identifier}
        >
          {account.identifier}
        </span>
      )}
    </div>
  )
}

/** 表格骨架屏的列占位宽度，与真实表格的列一一对应（顺序与宽度大致相当）。 */
export const DOMAIN_TABLE_SKELETON_COLUMNS = [
  'w-8', // 勾选
  'flex-1', // 域名
  'w-20', // 状态
  'w-44', // 注册日期 - 到期日期
  'w-30', // 费用（对应真实列 min-w-30）
  'w-28', // 注册商
  'w-28', // DNS
  'w-19', // 标签（对应真实列 min-w-19）
  'w-[30%] min-w-40', // 备注
  'w-24', // 操作
] as const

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
  const {
    target: notesDomain,
    openNotes,
    closeNotes,
    restoreNotesFocus,
  } = useNotesDialog<DomainRow>(fallbackFocusRef)
  // 表头勾选框的三种状态：全选、半选、未选；当前页没有数据时不渲染勾选框。
  const selectionState = pageSelectionState(selectedIds, domains)

  return (
    <>
      {/* lg 表格视图由页面套用 list-layout 的填满高度：本容器成为滚动容器（含横向），
          shadcn Table 自带的 table-container 不再滚动，表头 sticky 相对本容器生效。
          不套填满布局时（空列表、加载失败）容器按内容取自然高度。 */}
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
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'w-10')}>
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
                <TableHead className={TABLE_STICKY_HEAD_CLASS}>域名</TableHead>
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'whitespace-nowrap')}>
                  状态
                </TableHead>
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'whitespace-nowrap')}>
                  注册日期 - 到期日期
                </TableHead>
                {/* min-w-30（120px）只是下限；常见金额（“购买 $10.44”“续费 ¥78.00”
                    “JP¥1,500”）靠不折行自然撑到略宽于下限，更长的金额继续由内容撑宽。 */}
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'min-w-30 whitespace-nowrap')}>
                  费用
                </TableHead>
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'whitespace-nowrap')}>
                  注册商
                </TableHead>
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'whitespace-nowrap')}>
                  DNS
                </TableHead>
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'min-w-19')}>标签</TableHead>
                {/* 备注列保留至少 160px 可读宽度，放不下时整表横向滚动而不是挤压备注。 */}
                <TableHead className={cn(TABLE_STICKY_HEAD_CLASS, 'w-[30%] min-w-40')}>
                  备注
                </TableHead>
                <TableHead
                  className={cn(
                    tableStickyActionsHeadClass('threeActions'),
                    'text-right whitespace-nowrap',
                  )}
                >
                  操作
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {domains.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="whitespace-normal">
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
                      className="group/row"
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
                      {/* max-w-56 是这一列的上限（224px，含内边距）；内层文字块单行截断。
                          短域名按内容取宽，长域名封顶在 224px，靠省略号消化超出部分。 */}
                      <TableCell className="max-w-56">
                        <DomainNameCell name={domain.name} />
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
                      <TableCell className="min-w-30 whitespace-nowrap py-1.5">
                        <DomainFeeCell domain={domain} />
                      </TableCell>
                      <TableCell className="max-w-32 whitespace-nowrap py-1.5">
                        <DomainLinkCell
                          site={domain.registrar_site}
                          account={domain.registrar_account}
                        />
                      </TableCell>
                      <TableCell className="max-w-32 whitespace-nowrap py-1.5">
                        <DomainLinkCell site={domain.dns_site} account={domain.dns_account} />
                      </TableCell>
                      <TableCell className="min-w-19 max-w-64 whitespace-normal">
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
                      <TableCell className="w-[30%] min-w-40 max-w-64 whitespace-normal">
                        {domain.notes ? (
                          <NotesPreviewButton
                            label={domain.name}
                            notes={domain.notes}
                            onOpen={(event) => openNotes(event, domain)}
                            className="-my-1 w-full max-w-64"
                          />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className={tableStickyActionsCellClass('threeActions')}>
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
          if (!next) closeNotes()
        }}
        title={`备注 · ${notesDomain?.name ?? ''}`}
        description="查看该域名的完整备注"
        content={notesDomain?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </>
  )
}
