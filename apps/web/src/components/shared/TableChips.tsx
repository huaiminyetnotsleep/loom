import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export interface TableChipItem {
  key: string | number
  label: string
}

/**
 * 表格单元格内 muted 芯片的共享基串（圆角、底色、内边距、字号、字色）；
 * 截断等布局类由各使用处按需追加，不同布局的芯片共用同一基串。
 * 例外：`+N` 溢出芯片内边距更窄（px-1.5）且用等宽数字，见下方 TooltipTrigger 内的类串。
 */
export const TABLE_CHIP_CLASS =
  'rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground'

/** 可见芯片的完整类串：基串加单项截断布局；表格骨架占位复用同一串，保证骨架与真实列宽一致。 */
export const TABLE_CHIP_VISIBLE_CLASS = `inline-block max-w-24 shrink-0 truncate ${TABLE_CHIP_CLASS}`

export interface TableChipsProps {
  /** 标签或关联站点列表；按顺序最多内联显示 maxVisible 个。 */
  items: readonly TableChipItem[]
  /** 芯片组的可访问名称，如「example.com 的标签」。 */
  ariaLabel: string
  /** 溢出提示的无障碍名称，如「example.com 还有 2 个标签」。 */
  overflowLabel: (hiddenCount: number) => string
  /** 单行最多直接展示的芯片数量，默认 2。 */
  maxVisible?: number
}

/**
 * 表格单元格内的单行芯片组：限制最多展示 maxVisible 个，单项截断并通过 title
 * 提供完整内容，超出部分收敛为 `+N` 并在 Tooltip 中列出全部项，避免把行高撑爆。
 */
export function TableChips({ items, ariaLabel, overflowLabel, maxVisible = 2 }: TableChipsProps) {
  const visible = items.slice(0, maxVisible)
  const hiddenCount = items.length - visible.length

  return (
    <div className="flex min-w-0 flex-nowrap items-center gap-1" aria-label={ariaLabel}>
      {visible.map((item) => (
        <span key={item.key} title={item.label} className={TABLE_CHIP_VISIBLE_CLASS}>
          {item.label}
        </span>
      ))}
      {hiddenCount > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className="inline-block shrink-0 cursor-default rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums"
              aria-label={overflowLabel(hiddenCount)}
            >
              +{hiddenCount}
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6} className="max-w-xs break-words">
            {items.map((item) => item.label).join('、')}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}
