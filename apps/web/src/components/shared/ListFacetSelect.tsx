import type { Ref } from 'react'
import { cn } from '@/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export interface ListFacetOption {
  name: string
  count: number
}

export interface ListFacetSelectProps {
  /** 「全部」与具体名称共用的取值前缀，如 `tag:`；名称本身可能含任意字符。 */
  prefix: string
  options: ListFacetOption[]
  /** 当前筛选的名称；null 表示「全部」。 */
  value: string | null
  onChange: (value: string | null) => void
  /** 「全部」项文案，同时是触发器占位符，如「全部标签」。 */
  allLabel: string
  /** 触发器的无障碍名称，如「标签筛选」。 */
  ariaLabel: string
  /** 断点切换后恢复焦点时需要定位触发器，由调用方传入。 */
  triggerRef?: Ref<HTMLButtonElement>
  /** 触发器的额外样式；断点相关的布局类由此注入。 */
  className?: string
}

/**
 * 列表页的分面筛选下拉（标签/分类）：每项带数量，数量只出现在下拉列表里。
 * 当前筛选的名称可能已不在列表里（最后一条记录被改标签或删除），此时补上一项，
 * 以免触发器错误地显示成「全部」。
 */
export function ListFacetSelect({
  prefix,
  options,
  value,
  onChange,
  allLabel,
  ariaLabel,
  triggerRef,
  className,
}: ListFacetSelectProps) {
  const effectiveOptions =
    value !== null && !options.some((item) => item.name === value)
      ? [...options, { name: value, count: 0 }]
      : options

  return (
    <Select
      value={value === null ? 'all' : `${prefix}${value}`}
      onValueChange={(next) => onChange(next.startsWith(prefix) ? next.slice(prefix.length) : null)}
    >
      <SelectTrigger
        ref={triggerRef}
        className={cn(
          'h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-44 [&>span]:min-w-0 [&>span]:truncate',
          className,
        )}
        aria-label={ariaLabel}
      >
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent className="sm:max-w-80">
        <SelectItem value="all">{allLabel}</SelectItem>
        {effectiveOptions.map(({ name, count }) => (
          <SelectItem key={name} value={`${prefix}${name}`} title={name}>
            <span className="flex w-full min-w-0 items-center justify-between gap-3">
              <span className="min-w-0 truncate">{name}</span>
              {/* 数量只出现在下拉列表里；触发器中的复制内容用该选择器隐藏。 */}
              <span className="shrink-0 text-muted-foreground tabular-nums [&:is([data-slot=select-value]_*)]:hidden">
                {count}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
