import type { Ref } from 'react'
import { cn } from '@/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** 启用类状态筛选的公共取值与文案；账号与站点共用。 */
export type ActiveFilterValue = 'all' | 'active' | 'inactive'

export const ACTIVE_FILTER_OPTIONS: { value: ActiveFilterValue; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '启用' },
  { value: 'inactive', label: '已停用' },
]

export interface ListStatusSelectProps<T extends string> {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  /** 触发器的无障碍名称；默认「状态筛选」。 */
  ariaLabel?: string
  /** 断点切换后恢复焦点时需要定位触发器，由调用方传入。 */
  triggerRef?: Ref<HTMLButtonElement>
  /** 触发器的额外样式；断点相关的布局类由此注入。 */
  className?: string
}

/**
 * 列表页的状态筛选下拉：取值必须来自 options 之一，其余值忽略。
 * 账号、站点与域名共用同一份触发器样式与交互。
 */
export function ListStatusSelect<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = '状态筛选',
  triggerRef,
  className,
}: ListStatusSelectProps<T>) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next)
        if (option) onChange(option.value)
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        className={cn(
          'h-9 w-[calc(50%-0.25rem)] min-w-0 sm:h-8 sm:w-36 [&>span]:min-w-0 [&>span]:truncate',
          className,
        )}
        aria-label={ariaLabel}
      >
        <SelectValue placeholder={options[0]?.label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
