import type { LucideIcon } from 'lucide-react'
import { LayoutGrid, Table2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import type { SiteView } from './site-view'

interface SiteViewOption {
  value: SiteView
  label: string
  icon: LucideIcon
}

const SITE_VIEW_OPTIONS: readonly SiteViewOption[] = [
  { value: 'card', label: '卡片视图', icon: LayoutGrid },
  { value: 'table', label: '表格视图', icon: Table2 },
]

export interface SiteViewToggleProps {
  /** 当前桌面视图。 */
  view: SiteView
  onViewChange: (view: SiteView) => void
}

/**
 * 站点页桌面视图切换：卡片/表格互斥，图标按钮带中文可访问名称、aria-pressed 选中语义与悬停提示。
 * 只在桌面布局渲染；窄屏由父组件隐藏，不提供切换入口。
 */
export function SiteViewToggle({ view, onViewChange }: SiteViewToggleProps) {
  return (
    <TooltipProvider delayDuration={150}>
      <div
        role="group"
        aria-label="站点视图切换"
        className="ml-auto inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5"
      >
        {SITE_VIEW_OPTIONS.map(({ value, label, icon: Icon }) => {
          const pressed = view === value
          return (
            <Tooltip key={value}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={label}
                  aria-pressed={pressed}
                  className={cn(
                    'transition-colors',
                    pressed
                      ? 'bg-background text-foreground shadow-xs ring-1 ring-border hover:bg-background'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  onClick={(event) => {
                    // 部分浏览器点击按钮不会自动聚焦（如 Safari）；先显式聚焦仍在 DOM 的当前按钮，
                    // 列表随后切换、原聚焦元素卸载时焦点不会掉到 body。
                    event.currentTarget.focus()
                    onViewChange(value)
                  }}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>
                {label}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </TooltipProvider>
  )
}
