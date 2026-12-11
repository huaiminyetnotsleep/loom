import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { SiteRow } from '@/api'
import { cn } from '@/lib/utils'
import { focusFirstVisible } from '@/lib/focus'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteIcon } from './SiteIcon'

export interface SiteCardListProps {
  sites: SiteRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 切换一张卡片的启用状态；请求由页面统一发出。 */
  onToggleActive: (site: SiteRow) => void
  /** 启用开关请求进行中的站点 id；对应的开关忽略重复触发并显示为不可用。 */
  togglingIds: ReadonlySet<number>
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
  /** 触发按钮断开或不可见时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}

interface SiteCardProps {
  site: SiteRow
  onToggleActive: (site: SiteRow) => void
  toggling: boolean
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
  onOpenNotes: (event: React.MouseEvent<HTMLButtonElement>, site: SiteRow) => void
}

function SiteCard({
  site,
  onToggleActive,
  toggling,
  onEdit,
  onDelete,
  onOpenNotes,
}: SiteCardProps) {
  return (
    <Card className="relative min-w-0 gap-0 rounded-2xl py-0 shadow-xs">
      <div className="min-w-0 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <SiteIcon site={site} />
            <a
              href={site.url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 truncate font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {site.name}
            </a>
          </div>
          {/* 与表格一致：进行中不用 disabled，避免焦点被甩到 body；靠 aria-disabled 与忽略重复触发拦住再次切换。 */}
          <Switch
            checked={site.is_active}
            onCheckedChange={() => {
              if (toggling) return
              onToggleActive(site)
            }}
            aria-disabled={toggling || undefined}
            className={cn('mt-1 shrink-0', toggling && 'opacity-50')}
            aria-label={`启用 ${site.name}`}
          />
        </div>

        <div className="mt-2 flex min-w-0 items-center gap-2">
          {site.category ? (
            <span className="inline-block max-w-[45%] shrink-0 truncate rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground">
              {site.category}
            </span>
          ) : (
            <span className="shrink-0 text-muted-foreground">—</span>
          )}
          <span
            className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
            title={site.url}
          >
            {site.url}
          </span>
        </div>

        {site.notes && (
          <button
            type="button"
            aria-label={`查看 ${site.name} 的完整备注`}
            onClick={(event) => onOpenNotes(event, site)}
            className="-mx-1.5 mt-2 block w-[calc(100%+0.75rem)] cursor-pointer rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <p className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">{site.notes}</p>
          </button>
        )}
      </div>

      <div className="flex items-center justify-end gap-1 border-t border-border/60 bg-muted/20 px-2 py-1">
        <Button
          type="button"
          variant="ghost"
          className="min-h-10 touch-manipulation gap-1.5 px-3 text-xs font-medium text-foreground/85 hover:text-foreground active:scale-[0.98]"
          aria-label={`编辑 ${site.name}`}
          onClick={() => onEdit(site)}
        >
          <Pencil aria-hidden="true" className="size-3.5" />
          <span>编辑</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="min-h-10 touch-manipulation gap-1.5 px-3 text-xs font-medium text-muted-foreground hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20 active:scale-[0.98]"
          aria-label={`删除 ${site.name}`}
          onClick={() => onDelete(site)}
        >
          <Trash2 aria-hidden="true" className="size-3.5" />
          <span>删除</span>
        </Button>
      </div>
    </Card>
  )
}

/** 窄屏站点卡片列表：只负责展示与触发，启用开关、编辑与删除由页面统一处理。 */
export function SiteCardList({
  sites,
  filtered = false,
  onClearFilters,
  onToggleActive,
  togglingIds,
  onEdit,
  onDelete,
  fallbackFocusRef,
}: SiteCardListProps) {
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

  if (sites.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <SiteEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <>
      <ul className="grid min-w-0 items-start gap-3 md:grid-cols-2">
        {sites.map((site) => (
          <li key={site.id} className="min-w-0">
            <SiteCard
              site={site}
              onToggleActive={onToggleActive}
              toggling={togglingIds.has(site.id)}
              onEdit={onEdit}
              onDelete={onDelete}
              onOpenNotes={openNotes}
            />
          </li>
        ))}
      </ul>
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
