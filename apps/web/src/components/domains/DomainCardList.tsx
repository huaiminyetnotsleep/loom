import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Calendar,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react'
import type { DomainRow } from '@/api'
import { formatDomainDate, formatExpiryCountdown } from '@/lib/domain-expiry'
import { cn } from '@/lib/utils'
import { copyText } from '@/lib/clipboard'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DomainEmptyState } from './DomainEmptyState'
import { StatusBadge } from './StatusBadge'

export interface DomainCardListProps {
  domains: DomainRow[]
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

const STATUS_CARD_STYLE: Record<DomainRow['status'], string> = {
  expired:
    'ring-red-500/20 dark:ring-red-400/20 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-red-500/85 dark:before:bg-red-400/80',
  expiring_soon:
    'ring-amber-500/25 dark:ring-amber-400/20 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-amber-500/85 dark:before:bg-amber-400/80',
  active: '',
}

const STATUS_EXPIRY_STYLE: Record<DomainRow['status'], string> = {
  expired: 'font-medium text-red-600 dark:text-red-400',
  expiring_soon: 'font-medium text-amber-600 dark:text-amber-400',
  active: 'text-muted-foreground',
}

function DomainNotes({ notes }: { notes: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const textRef = useRef<HTMLParagraphElement | null>(null)

  useEffect(() => {
    setExpanded(false)
  }, [notes])

  useIsomorphicLayoutEffect(() => {
    const el = textRef.current
    if (!el) return

    const measure = () => {
      if (expanded) return
      setOverflowing(el.scrollHeight > el.clientHeight + 1)
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [notes, expanded])

  const canExpand = overflowing || expanded

  return (
    <div
      className={cn(
        'mt-2.5 min-w-0 rounded-lg bg-muted/45 px-3 py-2 text-xs leading-relaxed text-muted-foreground',
        !expanded && overflowing && 'cursor-pointer active:bg-muted/70',
      )}
      onClick={() => {
        if (expanded || !overflowing) return
        if (typeof window !== 'undefined' && window.getSelection()?.toString()) return
        setExpanded(true)
      }}
    >
      <p
        ref={textRef}
        className={cn('min-w-0 wrap-anywhere whitespace-pre-wrap', !expanded && 'line-clamp-2')}
      >
        {notes}
      </p>
      {canExpand && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation()
            setExpanded((prev) => !prev)
          }}
          className="-mx-1.5 -mb-1 mt-1 inline-flex min-h-9 touch-manipulation items-center gap-1 rounded-md px-1.5 text-xs font-medium text-foreground/75 transition-colors hover:text-foreground active:bg-muted"
        >
          <span>{expanded ? '收起备注' : '展开全部'}</span>
          <ChevronDown
            aria-hidden="true"
            className={cn('size-3.5 transition-transform duration-200', expanded && 'rotate-180')}
          />
        </button>
      )}
    </div>
  )
}

/** 复制操作的即时、成功与失败反馈；导出便于单元测试文案与无障碍属性。 */
export function CopyFeedback({ state }: { state: 'copying' | 'success' | 'failure' }) {
  if (state === 'copying') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />
        <span>正在复制…</span>
      </span>
    )
  }

  const success = state === 'success'

  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium',
        success ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive',
      )}
    >
      {success ? (
        <Check aria-hidden="true" className="size-3.5 shrink-0" />
      ) : (
        <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
      )}
      <span>{success ? '已复制域名' : '复制失败，请重试'}</span>
    </span>
  )
}

function DomainCard({
  domain,
  onEdit,
  onDelete,
}: {
  domain: DomainRow
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
}) {
  const [copyFeedback, setCopyFeedback] = useState<'copying' | 'success' | 'failure' | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copyRequestRef = useRef(0)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const pendingMenuActionRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleCopy = async () => {
    const requestId = ++copyRequestRef.current
    setCopyFeedback('copying')
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)

    try {
      const ok = await copyText(domain.name)
      if (requestId !== copyRequestRef.current) return
      setCopyFeedback(ok ? 'success' : 'failure')
    } catch {
      if (requestId !== copyRequestRef.current) return
      setCopyFeedback('failure')
    }

    copyTimerRef.current = setTimeout(() => {
      if (requestId === copyRequestRef.current) setCopyFeedback(null)
    }, 2200)
  }

  return (
    <Card className={cn('relative min-w-0 gap-0 py-0', STATUS_CARD_STYLE[domain.status])}>
      <div className="min-w-0 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <h3 className="min-w-0 flex-1 break-all font-mono text-[15px] leading-snug font-semibold tracking-tight text-foreground">
            {domain.name}
          </h3>
          <StatusBadge status={domain.status} className="mt-0.5 shrink-0" />
        </div>
        {domain.tags.length > 0 && (
          <div className="mt-2 flex min-w-0 flex-wrap gap-1.5" aria-label="标签">
            {domain.tags.map((tag) => (
              <span
                key={tag}
                className="max-w-full break-all rounded-md bg-secondary px-2 py-1 text-[11px] text-secondary-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        {domain.notes && <DomainNotes notes={domain.notes} />}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/25 py-1 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          {copyFeedback ? (
            <CopyFeedback state={copyFeedback} />
          ) : (
            <div
              className={cn(
                'flex min-w-0 flex-col gap-0.5 text-xs',
                STATUS_EXPIRY_STYLE[domain.status],
              )}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Calendar aria-hidden="true" className="size-3.5 shrink-0 opacity-80" />
                <span className="truncate tabular-nums">
                  到期{' '}
                  <time dateTime={domain.expires_on}>{formatDomainDate(domain.expires_on)}</time>
                </span>
              </div>
              <span className="truncate pl-5 text-[11px] tabular-nums">
                {formatExpiryCountdown(domain.expires_on)}
              </span>
              {domain.registered_on && (
                <span className="truncate pl-5 text-[11px] tabular-nums text-muted-foreground">
                  注册于{' '}
                  <time dateTime={domain.registered_on}>
                    {formatDomainDate(domain.registered_on)}
                  </time>
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 touch-manipulation gap-1.5 px-3 text-xs font-medium text-foreground/85 hover:text-foreground active:scale-[0.98]"
            aria-label={`编辑 ${domain.name}`}
            onClick={() => onEdit(domain)}
          >
            <Pencil aria-hidden="true" className="size-3.5" />
            <span>编辑</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuTriggerRef}
                variant="ghost"
                size="icon"
                className="size-11 touch-manipulation text-muted-foreground hover:text-foreground active:scale-[0.98]"
                aria-label={`更多操作：${domain.name}`}
              >
                <MoreHorizontal aria-hidden="true" className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-36"
              onCloseAutoFocus={(event) => {
                const action = pendingMenuActionRef.current
                if (!action) return
                pendingMenuActionRef.current = null
                event.preventDefault()
                menuTriggerRef.current?.focus()
                action()
              }}
            >
              <DropdownMenuItem
                className="min-h-11 gap-2 px-3"
                onSelect={() => {
                  void handleCopy()
                }}
              >
                <Copy aria-hidden="true" />
                <span>复制域名</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                className="min-h-11 gap-2 px-3"
                onSelect={() => {
                  pendingMenuActionRef.current = () => onDelete(domain)
                }}
              >
                <Trash2 aria-hidden="true" />
                <span>删除</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </Card>
  )
}

/** 窄屏域名卡片列表；业务操作交由页面处理。 */
export function DomainCardList({
  domains,
  onEdit,
  onDelete,
  filtered = false,
  onClearFilters,
}: DomainCardListProps) {
  if (domains.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-muted/20">
        <DomainEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <ul className="grid min-w-0 items-start gap-3 md:grid-cols-2">
      {domains.map((domain) => (
        <li key={domain.id} className="min-w-0">
          <DomainCard domain={domain} onEdit={onEdit} onDelete={onDelete} />
        </li>
      ))}
    </ul>
  )
}
