import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Calendar,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  CopyPlus,
  FileText,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react'
import type { DomainAccountRef, DomainSiteRef } from '@loom/contracts/domains'
import type { DomainRow } from '@/api'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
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
import { DomainFeeLine } from './DomainFee'
import { StatusBadge } from './StatusBadge'

export interface DomainCardListProps {
  domains: DomainRow[]
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  /** 以该行为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (domain: DomainRow) => void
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
  expired: 'font-semibold text-red-600 dark:text-red-400',
  expiring_soon: 'font-semibold text-amber-600 dark:text-amber-400',
  active: 'font-medium text-foreground/80',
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
        'mt-2.5 min-w-0 rounded-xl border border-border/50 bg-muted/25 px-3 py-2 text-xs leading-relaxed text-muted-foreground',
        !expanded && overflowing && 'cursor-pointer active:bg-muted/50',
      )}
      onClick={() => {
        if (expanded || !overflowing) return
        if (typeof window !== 'undefined' && window.getSelection()?.toString()) return
        setExpanded(true)
      }}
    >
      <div className="flex min-w-0 items-start gap-2">
        <FileText
          aria-hidden="true"
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/70"
        />
        <p
          ref={textRef}
          className={cn(
            'min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap',
            !expanded && 'line-clamp-2',
          )}
        >
          {notes}
        </p>
      </div>
      {canExpand && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation()
            setExpanded((prev) => !prev)
          }}
          className="-mb-1 ml-5 mt-1 inline-flex min-h-8 touch-manipulation items-center gap-1 rounded-md px-1.5 text-xs font-medium text-foreground/75 transition-colors hover:text-foreground active:bg-muted"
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
        className="inline-flex min-h-10 items-center gap-1.5 px-2 text-xs text-muted-foreground"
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
        'inline-flex min-h-10 items-center gap-1.5 px-2 text-xs font-medium',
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

function DomainLifecycleBlock({ domain }: { domain: DomainRow }) {
  const countdown = formatExpiryCountdown(domain.expires_on)

  if (!domain.registered_on) {
    return (
      <div className="mt-3 flex min-w-0 items-center justify-between gap-2 rounded-xl bg-muted/45 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <Calendar aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
          <span className="shrink-0">到期</span>
          <time
            dateTime={domain.expires_on}
            className="truncate font-semibold tabular-nums text-foreground"
          >
            {formatDomainDate(domain.expires_on)}
          </time>
        </div>
        <span
          className={cn('shrink-0 text-[11px] tabular-nums', STATUS_EXPIRY_STYLE[domain.status])}
        >
          {countdown}
        </span>
      </div>
    )
  }

  return (
    <div className="mt-3 rounded-xl bg-muted/45 px-3 py-2.5">
      <div
        className={cn(
          'flex items-center gap-1.5 text-xs tabular-nums',
          STATUS_EXPIRY_STYLE[domain.status],
        )}
      >
        <Calendar aria-hidden="true" className="size-3.5 shrink-0 opacity-85" />
        <span className="truncate">{countdown}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-3 border-t border-border/50 pt-2">
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground">注册日期</p>
          <time
            dateTime={domain.registered_on}
            className="mt-0.5 block truncate text-[13px] font-medium tabular-nums text-foreground/85"
          >
            {formatDomainDate(domain.registered_on)}
          </time>
        </div>
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground">到期日期</p>
          <time
            dateTime={domain.expires_on}
            className="mt-0.5 block truncate text-[13px] font-semibold tabular-nums text-foreground"
          >
            {formatDomainDate(domain.expires_on)}
          </time>
        </div>
      </div>
    </div>
  )
}

/**
 * 卡片上的一行关联（注册商/DNS）：站点名在前、登录账号小字随后；只填了站点
 * 只显示站点名，站点与账号都没填时整行不出现。超长截断，悬停经 title 看全文。
 */
function DomainLinkLine({
  label,
  site,
  account,
}: {
  label: string
  site: DomainSiteRef | null
  account: DomainAccountRef | null
}) {
  if (site === null && account === null) return null
  return (
    <div className="mt-2 flex min-w-0 items-baseline gap-2 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      {site && (
        <span className="min-w-0 truncate font-medium text-foreground/85" title={site.name}>
          {site.name}
        </span>
      )}
      {account && (
        <span className="min-w-0 truncate text-muted-foreground" title={account.identifier}>
          {account.identifier}
        </span>
      )}
    </div>
  )
}

function DomainCard({
  domain,
  onEdit,
  onCreateFrom,
  onDelete,
}: {
  domain: DomainRow
  onEdit: (domain: DomainRow) => void
  onCreateFrom: (domain: DomainRow) => void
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
    <Card
      className={cn(
        'relative min-w-0 gap-0 rounded-2xl py-0 shadow-xs',
        STATUS_CARD_STYLE[domain.status],
      )}
    >
      <div className="min-w-0 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-2.5">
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
                className="max-w-full break-all rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-secondary-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        <DomainLifecycleBlock domain={domain} />
        <DomainFeeLine domain={domain} />
        <DomainLinkLine
          label="注册商"
          site={domain.registrar_site}
          account={domain.registrar_account}
        />
        <DomainLinkLine label="DNS" site={domain.dns_site} account={domain.dns_account} />

        {domain.notes && <DomainNotes notes={domain.notes} />}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-2 py-1">
        <div className="min-w-0">
          {copyFeedback ? (
            <CopyFeedback state={copyFeedback} />
          ) : (
            <Button
              type="button"
              variant="ghost"
              className="min-h-10 touch-manipulation gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground active:scale-[0.98]"
              aria-label={`复制域名 ${domain.name}`}
              onClick={() => {
                void handleCopy()
              }}
            >
              <Copy aria-hidden="true" className="size-3.5" />
              <span>复制</span>
            </Button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            className="min-h-10 touch-manipulation gap-1.5 px-3 text-xs font-medium text-foreground/85 hover:text-foreground active:scale-[0.98]"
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
                className="size-10 touch-manipulation text-muted-foreground hover:text-foreground active:scale-[0.98]"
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
                  // 与“删除”相同：等菜单关闭、焦点回到触发按钮后再打开表单。
                  pendingMenuActionRef.current = () => onCreateFrom(domain)
                }}
              >
                <CopyPlus aria-hidden="true" />
                <span>以此新建</span>
              </DropdownMenuItem>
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
  onCreateFrom,
  filtered = false,
  onClearFilters,
}: DomainCardListProps) {
  if (domains.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <DomainEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <ul className={CARD_LIST_GRID_CLASS}>
      {domains.map((domain) => (
        <li key={domain.id} className="min-w-0">
          <DomainCard
            domain={domain}
            onEdit={onEdit}
            onCreateFrom={onCreateFrom}
            onDelete={onDelete}
          />
        </li>
      ))}
    </ul>
  )
}
