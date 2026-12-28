import { useState } from 'react'
import type { Ref } from 'react'
import { cn } from '@/lib/utils'
import { CheckIcon, ChevronsUpDownIcon } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/** 可筛选下拉的一个选项。 */
export interface FilterableSelectOption {
  /** 选项的取值；选中后经 onValueChange 上交。 */
  value: string
  /** 选项与触发器里显示的文案，也是输入筛选的匹配对象。 */
  label: string
  /** 选项行右侧的标注文字（如数量）；不出现在触发器里。 */
  hint?: string
  /** 额外搜索关键词（如别名、偏移）；与标签一起参与输入筛选。 */
  keywords?: string
  /** 置灰且不可选中。 */
  disabled?: boolean
}

export interface FilterableSelectProps<
  Option extends FilterableSelectOption = FilterableSelectOption,
> {
  options: Option[]
  /** 当前选中的取值；null 表示未选，触发器显示占位文案。 */
  value: string | null
  /** 用户选中一个选项（点击或键盘确认）后的回调，收到该选项的取值。 */
  onValueChange: (value: string) => void
  /**
   * 可选的专用筛选函数；默认使用 filterSelectOptions 的不区分大小写包含匹配。
   * 用于个别调用方（如时区偏移精确匹配）自定义筛选而不改变其他调用方行为。
   */
  filterOptions?: (options: Option[], query: string) => Option[]
  /** 未选中时触发器显示的占位文案。 */
  placeholder: string
  /** 触发器与浮层（筛选输入框、选项列表）的无障碍名称。 */
  ariaLabel: string
  /** 浮层里没有匹配时的提示文案。 */
  emptyLabel?: string
  /** 触发器的 id；表单里供测试或描述关联定位。 */
  id?: string
  disabled?: boolean
  /**
   * 仅语义禁用：外观与 disabled 一致，但不用原生 disabled，进行中不会把焦点甩到 body；
   * 同时拦截打开与选择。用于保存进行中保持焦点。
   */
  ariaDisabled?: boolean
  /** 浮层打开状态变化（含首次打开）；可让调用方在打开时才计算较重的选项。 */
  onOpenChange?: (open: boolean) => void
  /** 置真时触发器按既有约定变红（与 ui/select 触发器一致）。 */
  ariaInvalid?: boolean
  ariaDescribedBy?: string
  /** 关闭浮层后归还焦点或断点切换后定位触发器时由调用方传入。 */
  triggerRef?: Ref<HTMLButtonElement>
  /** 触发器的额外样式；宽度等布局类由此注入。 */
  className?: string
  /** 浮层的额外样式；宽度上限等由此注入。 */
  contentClassName?: string
}

/** 触发器外观与 ui/select 的 SelectTrigger 一致，仅把右侧图标换成上下箭头。 */
const TRIGGER_CLASSES =
  'flex h-8 w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4'

/**
 * 输入筛选：不区分大小写的「包含」匹配，查询两侧去空白后按子串查找
 * （中文同样按子串匹配）。抽成纯函数以便单测。
 */
export function filterSelectOptions<Option extends FilterableSelectOption>(
  options: Option[],
  query: string,
): Option[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return options
  return options.filter((option) => {
    const haystack =
      option.keywords === undefined
        ? option.label.toLowerCase()
        : `${option.label} ${option.keywords}`.toLowerCase()
    return haystack.includes(needle)
  })
}

/**
 * 可以输入筛选的单选下拉：触发器外观沿用 ui/select，点开后是 Popover 浮层，
 * 顶部输入框自动聚焦、输入即筛选，方向键移动高亮、Enter 选中并关闭、Esc 关闭，
 * 鼠标点击同样选中并关闭；每次打开时清空上一次的筛选文字，保证再次打开是完整
 * 列表（不在关闭时清空，避免浮层在消失动画里闪出完整列表），关闭后焦点还给触发器。
 * 选项仍由调用方给出并负责把当前值补进候选，本组件只按取值显示当前项文案。
 */
export function FilterableSelect<Option extends FilterableSelectOption = FilterableSelectOption>({
  options,
  value,
  onValueChange,
  filterOptions,
  placeholder,
  ariaLabel,
  emptyLabel = '没有匹配的选项',
  id,
  disabled,
  ariaDisabled = false,
  onOpenChange,
  ariaInvalid,
  ariaDescribedBy,
  triggerRef,
  className,
  contentClassName,
}: FilterableSelectProps<Option>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const selected = value === null ? undefined : options.find((option) => option.value === value)
  const visibleOptions = filterOptions
    ? filterOptions(options, query)
    : filterSelectOptions(options, query)

  const handleOpenChange = (next: boolean) => {
    if (ariaDisabled && next) return
    // 打开即清空上一次的筛选文字，这次打开看到的就是完整列表；不在关闭时清空，
    // 以免浮层在消失动画里闪出完整列表。选中关闭也走这里，各关闭路径一致。
    if (next) setQuery('')
    setOpen(next)
    onOpenChange?.(next)
  }

  const handleSelect = (next: string) => {
    if (ariaDisabled) return
    onValueChange(next)
    // 经 handleOpenChange 关闭，与 Esc、点外面是同一条路径。
    handleOpenChange(false)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          ref={triggerRef}
          id={id}
          disabled={disabled}
          aria-disabled={ariaDisabled || undefined}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-invalid={ariaInvalid || undefined}
          aria-describedby={ariaDescribedBy}
          data-placeholder={value === null ? '' : undefined}
          className={cn(TRIGGER_CLASSES, className)}
        >
          <span className="min-w-0 truncate">{selected?.label ?? placeholder}</span>
          <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      {/* 浮层本体保底 min-w-32，窄触发器不至于太窄；「至少与触发器同宽」的下限
          放在内层 Command 上撑开（与 ui/select 的 Content/Viewport 分工一致），
          两个 min-w 写在同一元素上会被 cn 合并掉一个。 */}
      <PopoverContent className={cn('min-w-32 max-w-[calc(100vw-2rem)]', contentClassName)}>
        {/* ariaLabel 兼作浮层内的可读名称：根节点的 label 生成输入框
            aria-labelledby 指向的隐藏 label；列表的 label 覆盖 cmdk
            默认的英文 "Suggestions"。 */}
        <Command
          shouldFilter={false}
          loop
          label={ariaLabel}
          className="min-w-(--radix-popover-trigger-width)"
        >
          <CommandInput value={query} onValueChange={setQuery} placeholder="输入以筛选" />
          <CommandList label={ariaLabel}>
            <CommandEmpty>{emptyLabel}</CommandEmpty>
            {visibleOptions.map((option) => (
              <CommandItem
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                title={option.label}
                onSelect={() => handleSelect(option.value)}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.hint !== undefined && (
                  <span className="shrink-0 text-muted-foreground tabular-nums">{option.hint}</span>
                )}
                <CheckIcon
                  aria-hidden="true"
                  className={cn(
                    'size-4 shrink-0',
                    option.value === value ? 'opacity-100' : 'opacity-0',
                  )}
                />
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
