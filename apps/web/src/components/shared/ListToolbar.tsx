import { useRef } from 'react'
import type { FocusEvent, ReactNode, Ref, RefObject } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ListFilterChips } from '@/components/shared/ListFilterChips'
import type { ActiveFilterChip } from '@/components/shared/ListFilterChips'
import { ListSearchInput } from '@/components/shared/ListSearchInput'
import { ListStatusTabs } from '@/components/shared/ListStatusTabs'
import type { ListStatusTabOption } from '@/components/shared/ListStatusTabs'
import { useIsomorphicLayoutEffect } from '@/lib/use-isomorphic-layout-effect'
import { useMediaQuery } from '@/lib/use-media-query'
import { cn } from '@/lib/utils'

/** 与 Tailwind 的 sm 断点一致（40rem = 640px）。 */
const SM_LAYOUT_QUERY = '(min-width: 40rem)'

/**
 * 断点切换移动工具栏 DOM 节点后，浏览器把焦点落回 body 时是否把焦点还给原控件。
 * 只在确实跨过断点、原控件仍连接、且现在没有别的控件持有焦点时恢复。
 */
export function shouldRestoreToolbarFocus(
  breakpointChanged: boolean,
  activeElement: unknown,
  body: unknown,
  lastFocused: { isConnected: boolean } | null,
): boolean {
  if (!breakpointChanged || !lastFocused || !lastFocused.isConnected) return false
  return activeElement === null || activeElement === body
}

export interface ListToolbarProps<T extends string> {
  /** 分段状态筛选的选项与当前值；账号与站点共用共享选项，域名传域名专有状态。 */
  statusOptions: readonly ListStatusTabOption<T>[]
  statusValue: T
  onStatusChange: (value: T) => void
  /** 分段状态筛选的无障碍名称；缺省沿用「状态筛选」。 */
  statusAriaLabel?: string
  /** 搜索框的 id、读屏说明、占位文案与受控值。 */
  searchId: string
  searchLabel: string
  searchPlaceholder: string
  searchValue: string
  onSearchChange: (value: string) => void
  /** 搜索框输入法组合状态变化，用于在组合输入期间暂停防抖搜索。 */
  onSearchCompositionChange: (composing: boolean) => void
  /** 搜索框可输入的最大字符数；缺省沿用共享搜索框的默认值。 */
  searchMaxLength?: number
  /** 第二行的已生效筛选 Chips 与一键清除。 */
  chips: readonly ActiveFilterChip[]
  onClearAll?: () => void
  /** 常驻筛选按钮；Chips 移除/清除后焦点回到这里。 */
  filterButtonRef: RefObject<HTMLButtonElement | null>
  /**
   * 窄屏时让搜索框独占一行、右侧操作组换行；用于操作组较宽时避免占位文案被挤压截断。
   * 缺省沿用「搜索框 + 右侧操作组」同一行。
   */
  searchOwnRowOnNarrow?: boolean
  /** 第一行右侧的操作组：筛选浮层、（站点页）视图切换、新建按钮。 */
  children: ReactNode
}

/**
 * 列表页工具栏的布局外壳：窄屏默认第一行「搜索框 + 右侧操作组」、第二行「分段状态」，
 * 传 `searchOwnRowOnNarrow` 时搜索框在窄屏独占一行、操作组换行（操作组较宽时避免占位被截断）；
 * 640px 起第一行统一为「分段状态 + 搜索框 + 右侧操作组」。
 * 两种断点下都按视觉顺序渲染 DOM，键盘 Tab 顺序与看到的排列一致，且只保留一份交互 DOM；
 * 跨断点时由 keyed 子项移动节点，若焦点被浏览器落回 body 则在布局副作用里还给原控件。
 */
export function ListToolbar<T extends string>({
  statusOptions,
  statusValue,
  onStatusChange,
  statusAriaLabel,
  searchId,
  searchLabel,
  searchPlaceholder,
  searchValue,
  onSearchChange,
  onSearchCompositionChange,
  searchMaxLength,
  chips,
  onClearAll,
  filterButtonRef,
  searchOwnRowOnNarrow = false,
  children,
}: ListToolbarProps<T>) {
  const smLayout = useMediaQuery(SM_LAYOUT_QUERY)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const previousSmLayoutRef = useRef(smLayout)

  useIsomorphicLayoutEffect(() => {
    const changed = previousSmLayoutRef.current !== smLayout
    previousSmLayoutRef.current = smLayout
    if (
      !shouldRestoreToolbarFocus(
        changed,
        document.activeElement,
        document.body,
        lastFocusedRef.current,
      )
    ) {
      return
    }
    lastFocusedRef.current?.focus({ preventScroll: true })
  }, [smLayout])

  const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target
    if (target instanceof HTMLElement && event.currentTarget.contains(target)) {
      lastFocusedRef.current = target
    }
  }

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    // relatedTarget 为 null 可能是浏览器移动节点时的短暂失焦，保留 lastFocused 以便布局副作用恢复；
    // 焦点明确移到工具栏之外时才清掉记录。
    if (next instanceof Node && !event.currentTarget.contains(next)) {
      lastFocusedRef.current = null
    }
  }

  const statusSlot = (
    <div key="status" className="max-w-full sm:order-1">
      <ListStatusTabs
        options={statusOptions}
        value={statusValue}
        onChange={onStatusChange}
        ariaLabel={statusAriaLabel}
      />
    </div>
  )

  const controlsSlot = (
    <div
      key="controls"
      className={cn(
        'flex w-full items-center gap-2 sm:contents',
        searchOwnRowOnNarrow && 'max-sm:flex-wrap',
      )}
    >
      <div
        className={cn(
          'min-w-0 flex-1 sm:order-2 sm:min-w-36 sm:max-w-xs',
          searchOwnRowOnNarrow && 'max-sm:basis-full',
        )}
      >
        <ListSearchInput
          id={searchId}
          label={searchLabel}
          placeholder={searchPlaceholder}
          value={searchValue}
          onChange={onSearchChange}
          onCompositionChange={onSearchCompositionChange}
          maxLength={searchMaxLength}
        />
      </div>

      <div
        className={cn(
          'flex shrink-0 items-center gap-2 sm:order-3 sm:ml-auto',
          searchOwnRowOnNarrow && 'max-sm:ml-auto',
        )}
      >
        {children}
      </div>
    </div>
  )

  return (
    <div className="mb-4 flex flex-col gap-2.5">
      <div
        className="flex flex-wrap items-center gap-2"
        onFocusCapture={handleFocus}
        onBlurCapture={handleBlur}
      >
        {smLayout ? [statusSlot, controlsSlot] : [controlsSlot, statusSlot]}
      </div>

      <ListFilterChips chips={chips} onClearAll={onClearAll} fallbackFocusRef={filterButtonRef} />
    </div>
  )
}

export interface ListCreateButtonProps {
  /** 按钮文案，如「新建账号」。 */
  children: ReactNode
  onClick: () => void
  /** 对话框关闭后恢复焦点的兜底目标。 */
  buttonRef?: Ref<HTMLButtonElement>
}

/** 列表页工具栏的新建入口：图标与类串三个列表页一致，仅文案不同。 */
export function ListCreateButton({ children, onClick, buttonRef }: ListCreateButtonProps) {
  return (
    <Button
      ref={buttonRef}
      className="h-9 shrink-0 touch-manipulation px-3 sm:h-8 sm:px-2.5"
      onClick={onClick}
    >
      <Plus aria-hidden="true" />
      {children}
    </Button>
  )
}

export interface ListToolbarFieldProps {
  /** 字段名，显示为控件上方的小字说明。 */
  label: string
  /** 字段控件，如 ListFacetSelect 或排序下拉。 */
  children: ReactNode
}

/** 筛选浮层里单个字段的包装：字段名小字加控件，间距三个列表页一致。 */
export function ListToolbarField({ label, children }: ListToolbarFieldProps) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  )
}
