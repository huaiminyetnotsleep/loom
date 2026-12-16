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
  /** 可选的自定义取值（如站点编号的字符串形式）：提供后当前值与回调都用它，未提供仍按名称。 */
  value?: string
}

export interface ListFacetSelectProps {
  /** 「全部」与具体取值共用的前缀，如 `tag:`；取值本身可能含任意字符。 */
  prefix: string
  options: ListFacetOption[]
  /** 当前筛选的取值（选项带 value 时是 value，否则是名称）；null 表示「全部」。 */
  value: string | null
  onChange: (value: string | null) => void
  /** 「全部」项文案，同时是触发器占位符，如「全部标签」。 */
  allLabel: string
  /** 触发器的无障碍名称，如「标签筛选」。 */
  ariaLabel: string
  /** 当前值不在列表里时补显的名称；缺省直接显示当前值本身。 */
  missingLabel?: string
  /** 断点切换后恢复焦点时需要定位触发器，由调用方传入。 */
  triggerRef?: Ref<HTMLButtonElement>
  /** 触发器的额外样式；断点相关的布局类由此注入。 */
  className?: string
}

/** 选项的实际取值：带 value 的选项用 value，未带的用名称本身。 */
export function facetOptionValue(option: ListFacetOption): string {
  return option.value ?? option.name
}

/**
 * 下拉展示的选项列表：当前值不在列表里时按当前值补一项（数量 0），
 * 名称用 missingLabel 或当前值本身，取值保持当前值，以免触发器错误地显示成「全部」。
 */
export function facetOptionsForValue(
  options: ListFacetOption[],
  value: string | null,
  missingLabel?: string,
): ListFacetOption[] {
  if (value === null || options.some((item) => facetOptionValue(item) === value)) return options
  return [...options, { name: missingLabel ?? value, count: 0, value }]
}

/** 把下拉的选中项（带前缀的字符串）映射回回调取值；「全部」映射回 null。 */
export function facetValueFromSelection(prefix: string, selection: string): string | null {
  return selection.startsWith(prefix) ? selection.slice(prefix.length) : null
}

/**
 * 列表页的分面筛选下拉（标签/分类/站点）：每项带数量，数量只出现在下拉列表里。
 * 选项可带自定义取值（value），此时当前值与回调都用该取值；未带时按名称。
 * 当前取值可能已不在列表里（最后一条记录被改掉或删除），此时补上一项，
 * 以免触发器错误地显示成「全部」。
 */
export function ListFacetSelect({
  prefix,
  options,
  value,
  onChange,
  allLabel,
  ariaLabel,
  missingLabel,
  triggerRef,
  className,
}: ListFacetSelectProps) {
  const effectiveOptions = facetOptionsForValue(options, value, missingLabel)

  return (
    <Select
      value={value === null ? 'all' : `${prefix}${value}`}
      onValueChange={(next) => onChange(facetValueFromSelection(prefix, next))}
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
        {effectiveOptions.map((option) => (
          <SelectItem
            key={facetOptionValue(option)}
            value={`${prefix}${facetOptionValue(option)}`}
            title={option.name}
          >
            <span className="flex w-full min-w-0 items-center justify-between gap-3">
              <span className="min-w-0 truncate">{option.name}</span>
              {/* 数量只出现在下拉列表里；触发器中的复制内容用该选择器隐藏。 */}
              <span className="shrink-0 text-muted-foreground tabular-nums [&:is([data-slot=select-value]_*)]:hidden">
                {option.count}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
