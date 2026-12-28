import { useRef } from 'react'
import {
  Calendar,
  Check,
  CircleAlert,
  Copy,
  CopyPlus,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react'
import { deriveDomainStatus } from '@loom/contracts/domains'
import type { DomainRow } from '@/api'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
import { ClickableCardBody } from '@/components/shared/ClickableCardBody'
import { useCopyFeedback } from '@/components/shared/use-copy-feedback'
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
import { formatCompactDomainFee } from './DomainFee'
import { StatusBadge } from './StatusBadge'

export interface DomainCardListProps {
  domains: DomainRow[]
  /** 系统生效时区的当地日历日 `YYYY-MM-DD`：状态与倒计时统一按此纯日期推导。 */
  localDate: string
  onEdit: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  /** 以该行为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (domain: DomainRow) => void
  /** 点击卡片主体打开右侧详情抽屉，查看注册日期、费用明细、DNS、标签与完整备注；anchor 是触发卡片的主体元素。 */
  onView?: (domain: DomainRow, anchor?: HTMLElement | null) => void
  /** 当前正在详情抽屉中查看的域名 id；用于柔和突出对应卡片。 */
  activeId?: number | null
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 空状态「新建域名」主操作回调。 */
  onCreate?: () => void
}

const STATUS_CARD_STYLE: Record<DomainRow['status'], string> = {
  expired:
    'ring-status-danger/20 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-status-danger/80',
  expiring_soon:
    'ring-status-warn/20 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-status-warn/80',
  active: '',
}

const STATUS_COUNTDOWN_STYLE: Record<DomainRow['status'], string> = {
  expired: 'font-medium text-status-danger',
  expiring_soon: 'font-medium text-status-warn',
  active: 'text-muted-foreground',
}

/** 行内复制反馈（复制中/成功/失败）保持显示的时长（ms）。 */
const COPY_FEEDBACK_RESET_MS = 2200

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
        success ? 'text-status-ok' : 'text-destructive',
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
  localDate,
  onEdit,
  onCreateFrom,
  onDelete,
  onView,
  active,
}: {
  domain: DomainRow
  localDate: string
  onEdit: (domain: DomainRow) => void
  onCreateFrom: (domain: DomainRow) => void
  onDelete: (domain: DomainRow) => void
  onView?: (domain: DomainRow, anchor?: HTMLElement | null) => void
  active?: boolean
}) {
  const { phase: copyFeedback, begin, complete } = useCopyFeedback(COPY_FEEDBACK_RESET_MS)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const pendingMenuActionRef = useRef<(() => void) | null>(null)

  const handleCopy = async () => {
    const requestId = begin({ copying: true })

    try {
      const ok = await copyText(domain.name)
      complete(requestId, ok)
    } catch {
      complete(requestId, false)
    }
  }

  const compactFee = formatCompactDomainFee(domain)
  const registrarName = domain.registrar_site?.name ?? domain.registrar_account?.identifier ?? null
  const hasMetaLine = compactFee !== null || registrarName !== null
  const status = deriveDomainStatus(domain.expires_on, localDate)

  return (
    <Card
      className={cn(
        'relative min-w-0 gap-0 rounded-2xl py-0 shadow-xs ring-border/75',
        STATUS_CARD_STYLE[status],
        active && 'bg-accent/40 ring-ring/50',
      )}
    >
      <ClickableCardBody
        onView={onView ? (anchor) => onView(domain, anchor) : undefined}
        label={`查看 ${domain.name} 详情`}
      >
        {/* 第 1 行：域名 + 状态徽章 */}
        <div className="flex min-w-0 items-start justify-between gap-2.5">
          <h3 className="min-w-0 flex-1 break-all font-mono text-[15px] leading-snug font-semibold tracking-tight text-foreground">
            {domain.name}
          </h3>
          <StatusBadge status={status} className="mt-0.5 shrink-0" />
        </div>

        {/* 第 2 行：到期日期 + 倒计时 */}
        <div className="mt-2.5 flex min-w-0 items-center justify-between gap-2 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground tabular-nums">
            <Calendar aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground/70" />
            <time dateTime={domain.expires_on} className="truncate font-medium">
              {formatDomainDate(domain.expires_on)}
            </time>
          </span>
          <span className={cn('shrink-0 tabular-nums', STATUS_COUNTDOWN_STYLE[status])}>
            {formatExpiryCountdown(domain.expires_on, localDate)}
          </span>
        </div>

        {/* 第 3 行：费用 · 注册商（均为空时不占高度） */}
        {hasMetaLine && (
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
            {compactFee !== null && (
              <span className="shrink-0 font-medium text-foreground/85 tabular-nums">
                {compactFee}
              </span>
            )}
            {compactFee !== null && registrarName !== null && (
              <span aria-hidden="true" className="text-muted-foreground/40">
                ·
              </span>
            )}
            {registrarName !== null && (
              <span className="min-w-0 truncate" title={registrarName}>
                {registrarName}
              </span>
            )}
          </div>
        )}
      </ClickableCardBody>

      <div className="flex items-center justify-between gap-2 border-t border-border/60 px-2 py-1">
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

/** 窄屏精简域名卡片列表；点击卡片主体查看详情抽屉，业务操作交由页面处理。 */
export function DomainCardList({
  domains,
  localDate,
  onEdit,
  onDelete,
  onCreateFrom,
  onView,
  activeId = null,
  filtered = false,
  onClearFilters,
  onCreate,
}: DomainCardListProps) {
  if (domains.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <DomainEmptyState filtered={filtered} onClearFilters={onClearFilters} onCreate={onCreate} />
      </div>
    )
  }

  return (
    <ul className={CARD_LIST_GRID_CLASS}>
      {domains.map((domain) => (
        <li key={domain.id} className="min-w-0">
          <DomainCard
            domain={domain}
            localDate={localDate}
            onEdit={onEdit}
            onCreateFrom={onCreateFrom}
            onDelete={onDelete}
            onView={onView}
            active={activeId === domain.id}
          />
        </li>
      ))}
    </ul>
  )
}
