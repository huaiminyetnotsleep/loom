import { Pencil, Trash2 } from 'lucide-react'
import { isHttpUrl } from '@loom/contracts/sites'
import type { SiteRow } from '@/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { SiteEmptyState } from './SiteEmptyState'
import { SiteIcon } from './SiteIcon'

export interface SiteCardListProps {
  sites: SiteRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
}

interface SiteCardProps {
  site: SiteRow
  onEdit: (site: SiteRow) => void
  onDelete: (site: SiteRow) => void
}

const CARD_BODY_CLASS = 'flex min-w-0 flex-1 items-center gap-3 px-3 py-3'
const CARD_LINK_CLASS = cn(
  CARD_BODY_CLASS,
  'rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
)
// 按钮始终占位，显隐只改透明度与指针事件，避免布局跳动与隐藏区误点；
// 无悬停设备默认直接可见，键盘 Tab 进入时由 focus-within 显示。
const CARD_ACTIONS_CLASS = cn(
  'flex shrink-0 items-center gap-0.5 pr-2 opacity-100 pointer-events-auto transition-opacity duration-150',
  'group-hover:pointer-events-auto group-hover:opacity-100',
  'group-focus-within:pointer-events-auto group-focus-within:opacity-100',
  '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0',
)
const CARD_ACTION_BUTTON_CLASS = 'touch-manipulation text-muted-foreground active:scale-[0.98]'

function SiteCard({ site, onEdit, onDelete }: SiteCardProps) {
  const hasUrl = isHttpUrl(site.url)
  const body = (
    <>
      <SiteIcon
        site={site}
        className="size-10 rounded-xl border border-border/70 bg-background text-sm shadow-xs"
      />
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <span className="min-w-0 truncate text-sm leading-5 font-medium" title={site.name}>
          {site.name}
        </span>
        {hasUrl ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={site.url}>
            {site.url}
          </span>
        ) : (
          <span className="min-w-0 truncate text-xs text-muted-foreground">暂无网址</span>
        )}
      </span>
    </>
  )

  return (
    <Card className="group min-w-0 gap-0 rounded-xl py-0 shadow-xs transition-colors duration-200 hover:bg-accent/40 hover:ring-foreground/20 focus-within:ring-foreground/20">
      <div className="flex min-w-0 items-center">
        {hasUrl ? (
          <a href={site.url} target="_blank" rel="noopener noreferrer" className={CARD_LINK_CLASS}>
            {body}
          </a>
        ) : (
          <div className={CARD_BODY_CLASS}>{body}</div>
        )}
        <div className={CARD_ACTIONS_CLASS}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={CARD_ACTION_BUTTON_CLASS}
            aria-label={`编辑 ${site.name}`}
            onClick={() => onEdit(site)}
          >
            <Pencil aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              CARD_ACTION_BUTTON_CLASS,
              'hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20',
            )}
            aria-label={`删除 ${site.name}`}
            onClick={() => onDelete(site)}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
    </Card>
  )
}

/** 站点卡片列表：紧凑卡片只展示图标、名称与网址；编辑与删除由页面统一处理。 */
export function SiteCardList({
  sites,
  filtered = false,
  onClearFilters,
  onEdit,
  onDelete,
}: SiteCardListProps) {
  if (sites.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <SiteEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <ul className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] items-start gap-2">
      {sites.map((site) => (
        <li key={site.id} className="min-w-0">
          <SiteCard site={site} onEdit={onEdit} onDelete={onDelete} />
        </li>
      ))}
    </ul>
  )
}
