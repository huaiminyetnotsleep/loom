import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CopyPlus, Pencil, Trash2 } from 'lucide-react'
import { deriveDomainStatus } from '@loom/contracts/domains'
import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { cn } from '@/lib/utils'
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
import { CopyButton } from '@/components/shared/CopyButton'
import { pageSelectionState } from './domain-selection'
import { DOMAIN_STATUS_COLOR_CLASS, DOMAIN_STATUS_LABEL } from './StatusBadge'
import { DomainEmptyState } from './DomainEmptyState'
import { DomainFeeCell } from './DomainFee'
import {
  TABLE_EMPTY_VALUE_CLASS,
  TABLE_ROW_REVEAL_CLASS,
  TABLE_STICKY_HEAD_CLASS,
  tableStickyActionsCellClass,
  tableStickyActionsHeadClass,
  tableStickyActionsScrollPaddingClass,
} from '@/components/shared/list-layout'
import { SkeletonText, type TableColumnDef } from '@/components/shared/TableSkeleton'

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
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, text])
  return truncated
}

/**
 * 域名格：单行 flush-left 展示，放不下时省略号；有 onView 时域名本身是可聚焦、有名称的详情按钮，
 * 右侧一键复制（悬停/聚焦显现，不挤占文字对齐）。
 */
function DomainNameCell({
  name,
  onView,
}: {
  name: string
  onView?: (anchor?: HTMLElement | null) => void
}) {
  const textRef = useRef<HTMLElement | null>(null)
  const setTextRef = useCallback((element: HTMLElement | null) => {
    textRef.current = element
  }, [])
  const truncated = useTextTruncated(textRef, name)
  const textClassName =
    'min-w-0 truncate rounded-sm font-mono text-[13.5px] font-medium tracking-[-0.01em] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          {onView ? (
            <button
              ref={setTextRef}
              type="button"
              data-dialog-opener=""
              aria-label={`查看 ${name} 详情`}
              className={cn(textClassName, 'cursor-pointer text-left')}
              onClick={(event) => {
                event.stopPropagation()
                onView(event.currentTarget)
              }}
            >
              {name}
            </button>
          ) : (
            <span ref={setTextRef} tabIndex={0} className={textClassName}>
              {name}
            </span>
          )}
        </TooltipTrigger>
        {truncated && (
          <TooltipContent side="top" sideOffset={6}>
            {name}
          </TooltipContent>
        )}
      </Tooltip>
      <CopyButton
        value={name}
        label={`复制域名 ${name}`}
        copiedMessage="已复制域名"
        className={TABLE_ROW_REVEAL_CLASS}
      />
    </div>
  )
}

/**
 * 关联列（注册商/DNS）的单元格：单行展示站点名，悬停/聚焦经 Tooltip 查看对应账号；
 * 仅填账号时直接展示账号避免信息隐藏，都没填显示占位符。
 */
function DomainLinkCell({
  site,
  account,
}: {
  site: DomainSiteRef | null
  account: DomainAccountRef | null
}) {
  if (site === null && account === null) {
    return <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
  }
  if (site === null && account !== null) {
    return (
      <span
        className="block max-w-44 truncate text-sm text-muted-foreground"
        title={account.identifier}
      >
        {account.identifier}
      </span>
    )
  }
  if (site !== null && account === null) {
    return (
      <span className="block max-w-44 truncate text-sm text-foreground/90" title={site.name}>
        {site.name}
      </span>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          title={site?.name}
          className="block max-w-44 cursor-default truncate rounded-sm text-sm text-foreground/90 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {site?.name}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6} className="flex-col items-start gap-0.5">
        <span className="text-[11px] opacity-75">账号</span>
        <span className="max-w-full break-all font-mono text-xs">{account?.identifier}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * 域名表格的列定义：真实表头、表体单元格和加载骨架共用这一份列顺序与宽度类。
 * 标签、备注、完整注册日期与关联账号收拢进右侧详情抽屉，主表精简为 7 列。
 */
export const DOMAIN_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'select',
    label: '',
    headClassName: 'w-10 pr-0',
    cellClassName: 'w-10 pr-0',
    placeholder: <Skeleton className="size-4" />,
  },
  {
    key: 'name',
    label: '域名',
    headClassName: 'w-[30%] min-w-48',
    cellClassName: 'w-[30%] min-w-48 max-w-80',
    placeholder: (
      <div className="flex min-w-0 items-center gap-1">
        <SkeletonText className="min-w-0 truncate font-mono text-[13.5px] font-medium">
          site-main-web.example.com
        </SkeletonText>
        <Skeleton className="size-6 shrink-0" />
      </div>
    ),
  },
  {
    key: 'dates',
    label: '到期日期',
    headClassName: 'whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm tabular-nums">
        <Skeleton className="size-1.5 shrink-0 rounded-full" />
        <SkeletonText className="font-medium text-foreground">2027/03/12</SkeletonText>
      </span>
    ),
  },
  {
    key: 'fee',
    label: '费用',
    headClassName: 'min-w-28 whitespace-nowrap text-right',
    cellClassName: 'min-w-28 whitespace-nowrap text-right',
    placeholder: (
      <SkeletonText className="text-sm font-medium whitespace-nowrap text-foreground tabular-nums">
        $1,234.50
      </SkeletonText>
    ),
  },
  {
    key: 'registrar',
    label: '注册商',
    headClassName: 'min-w-28 whitespace-nowrap',
    cellClassName: 'min-w-28 max-w-44 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="block w-fit max-w-44 truncate text-sm">域名-注册商</SkeletonText>
    ),
  },
  {
    key: 'dns',
    label: 'DNS',
    headClassName: 'min-w-28 whitespace-nowrap',
    cellClassName: 'min-w-28 max-w-44 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="block w-fit max-w-44 truncate text-sm">域名-DNS</SkeletonText>
    ),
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

const [
  selectColumn,
  nameColumn,
  datesColumn,
  feeColumn,
  registrarColumn,
  dnsColumn,
  actionsColumn,
] = DOMAIN_TABLE_COLUMNS

export interface DomainTableProps {
  domains: DomainRow[]
  /** 系统生效时区的当地日历日 `YYYY-MM-DD`：状态、倒计时统一按此纯日期推导。 */
  localDate: string
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  /** 以该行为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (domain: DomainRow) => void
  /** 点击行主体打开右侧详情抽屉；提供时整行呈现可点击手型，域名另为可聚焦详情按钮。 */
  onView?: (domain: DomainRow, anchor?: HTMLElement | null) => void
  /** 当前正在详情抽屉中查看的域名 id；用于柔和突出对应行作为视线锚点。 */
  activeId?: number | null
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
  /** 空状态「新建域名」主操作回调。 */
  onCreate?: () => void
}

/** 域名表格：精简展示核心 7 列，点击行查看完整详情抽屉，操作列常显。 */
export function DomainTable({
  domains,
  localDate,
  onEdit,
  onDelete,
  onCreateFrom,
  onView,
  activeId = null,
  selectedIds,
  onToggleDomain,
  onTogglePage,
  headerCheckboxRef,
  filtered = false,
  onClearFilters,
  onCreate,
}: DomainTableProps) {
  const selectionState = pageSelectionState(selectedIds, domains)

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
              {DOMAIN_TABLE_COLUMNS.map((column) => (
                <TableHead
                  key={column.key}
                  className={cn(TABLE_STICKY_HEAD_CLASS, column.headClassName)}
                >
                  {column.key === 'select'
                    ? domains.length > 0 && (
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
            {domains.length === 0 ? (
              <TableRow>
                <TableCell colSpan={DOMAIN_TABLE_COLUMNS.length} className="whitespace-normal">
                  <DomainEmptyState
                    filtered={filtered}
                    onClearFilters={onClearFilters}
                    onCreate={onCreate}
                    className="min-h-36 py-6"
                  />
                </TableCell>
              </TableRow>
            ) : (
              domains.map((domain) => {
                const selected = selectedIds.has(domain.id)
                const active = activeId === domain.id
                const status = deriveDomainStatus(domain.expires_on, localDate)
                return (
                  <TableRow
                    key={domain.id}
                    className={cn(
                      'group/row',
                      onView && 'cursor-pointer',
                      active && 'bg-accent/55',
                    )}
                    data-state={selected ? 'selected' : undefined}
                    data-active={active || undefined}
                    aria-selected={selected}
                    onClick={(event) => onView?.(domain, event.currentTarget)}
                  >
                    <TableCell
                      className={selectColumn.cellClassName}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Checkbox
                        aria-label={`选择 ${domain.name}`}
                        checked={selected}
                        onCheckedChange={() => onToggleDomain(domain)}
                      />
                    </TableCell>
                    <TableCell className={nameColumn.cellClassName}>
                      <DomainNameCell
                        name={domain.name}
                        onView={onView ? (anchor) => onView(domain, anchor) : undefined}
                      />
                    </TableCell>
                    <TableCell className={datesColumn.cellClassName}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            tabIndex={0}
                            className="inline-flex cursor-default items-center gap-1.5 rounded-sm whitespace-nowrap text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                DOMAIN_STATUS_COLOR_CLASS[status],
                              )}
                            />
                            <span className="sr-only">{DOMAIN_STATUS_LABEL[status]}，</span>
                            <time
                              dateTime={domain.expires_on}
                              className="font-medium text-foreground"
                            >
                              {formatDomainDate(domain.expires_on)}
                            </time>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent sideOffset={6} className="flex-col items-start gap-0.5">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                DOMAIN_STATUS_COLOR_CLASS[status],
                              )}
                            />
                            <span>{formatExpiryCountdown(domain.expires_on, localDate)}</span>
                          </span>
                          {domain.registered_on && (
                            <span className="text-[11px] opacity-80 tabular-nums">
                              注册日期：{formatDomainDate(domain.registered_on)}
                            </span>
                          )}
                        </TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className={feeColumn.cellClassName}>
                      <DomainFeeCell domain={domain} />
                    </TableCell>
                    <TableCell className={registrarColumn.cellClassName}>
                      <DomainLinkCell
                        site={domain.registrar_site}
                        account={domain.registrar_account}
                      />
                    </TableCell>
                    <TableCell className={dnsColumn.cellClassName}>
                      <DomainLinkCell site={domain.dns_site} account={domain.dns_account} />
                    </TableCell>
                    <TableCell
                      className={actionsColumn.cellClassName}
                      onClick={(event) => event.stopPropagation()}
                    >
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
  )
}
