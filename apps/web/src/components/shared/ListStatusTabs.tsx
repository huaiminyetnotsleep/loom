import { cn } from '@/lib/utils'

export interface ListStatusTabOption<T extends string> {
  value: T
  label: string
}

/**
 * 「全部／启用／已停用」分段选项：账号与站点工具栏共用这一份。
 * 域名工具栏的选项含域名专有状态（即将到期、已过期、正常），单独定义在 DomainToolbar。
 */
export const STATUS_OPTIONS: readonly ListStatusTabOption<'all' | 'active' | 'inactive'>[] = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '启用' },
  { value: 'inactive', label: '已停用' },
]

export interface ListStatusTabsProps<T extends string> {
  options: readonly ListStatusTabOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel?: string
}

/** 列表页统一的分段状态筛选：域名、站点、账号工具栏共用同一套样式与交互。 */
export function ListStatusTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = '状态筛选',
}: ListStatusTabsProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex h-9 max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-muted/70 p-0.5 sm:h-8"
    >
      {options.map((option) => {
        const active = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'h-full shrink-0 touch-manipulation rounded-md px-2.5 text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-background font-medium text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
