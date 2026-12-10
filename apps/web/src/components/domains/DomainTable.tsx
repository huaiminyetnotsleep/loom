import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { focusFirstVisible } from '@/lib/focus'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DomainEmptyState } from './DomainEmptyState'
import { DomainNotesDialog } from './DomainNotesDialog'
import { StatusBadge } from './StatusBadge'

const COUNTDOWN_STYLE: Record<DomainRow['status'], string> = {
  expired: 'text-red-600 dark:text-red-400',
  expiring_soon: 'text-amber-600 dark:text-amber-400',
  active: 'text-muted-foreground',
}

export interface DomainTableProps {
  domains: DomainRow[]
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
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
  filtered = false,
  onClearFilters,
  fallbackFocusRef,
}: DomainTableProps) {
  const [notesDomain, setNotesDomain] = useState<DomainRow | null>(null)
  // 备注弹窗没有 DialogTrigger，需要自己记录打开它的「查看」按钮。
  const notesOpenerRef = useRef<HTMLButtonElement | null>(null)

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
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>域名</TableHead>
              <TableHead className="min-w-36">标签</TableHead>
              <TableHead className="w-[30%]">备注</TableHead>
              <TableHead>注册日期 - 到期日期</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {domains.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="whitespace-normal">
                  <DomainEmptyState
                    filtered={filtered}
                    onClearFilters={onClearFilters}
                    className="min-h-36 py-6"
                  />
                </TableCell>
              </TableRow>
            ) : (
              domains.map((domain) => (
                <TableRow key={domain.id}>
                  <TableCell className="max-w-56 whitespace-normal">
                    <span className="font-mono break-all">{domain.name}</span>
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
                      <div className="flex max-w-64 min-w-0 flex-col items-start gap-1">
                        <p className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                          {domain.notes}
                        </p>
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto px-0 py-0 text-xs"
                          aria-label={`查看 ${domain.name} 的完整备注`}
                          onClick={(event) => openNotes(event, domain)}
                        >
                          查看
                        </Button>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm tabular-nums">
                        {domain.registered_on && (
                          <>
                            <time dateTime={domain.registered_on} className="text-muted-foreground">
                              {formatDomainDate(domain.registered_on)}
                            </time>
                            <span aria-hidden="true" className="text-muted-foreground/50">
                              –
                            </span>
                          </>
                        )}
                        <time dateTime={domain.expires_on} className="font-medium text-foreground">
                          {formatDomainDate(domain.expires_on)}
                        </time>
                      </span>
                      <span className={cn('text-xs tabular-nums', COUNTDOWN_STYLE[domain.status])}>
                        {formatExpiryCountdown(domain.expires_on)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={domain.status} />
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => onEdit(domain)}>
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => onDelete(domain)}
                      >
                        删除
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <DomainNotesDialog
        domain={notesDomain}
        open={notesDomain !== null}
        onCloseAutoFocus={restoreNotesFocus}
        onOpenChange={(next) => {
          if (!next) setNotesDomain(null)
        }}
      />
    </>
  )
}
