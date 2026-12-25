import { useRef } from 'react'
import type { RefObject } from 'react'
import { X } from 'lucide-react'

export interface ActiveFilterChip {
  key: string
  label: string
  value: string
  onRemove: () => void
}

export interface ListFilterChipsProps {
  chips: readonly ActiveFilterChip[]
  onClearAll?: () => void
  /** 最后一个芯片移除或全部清除后接住焦点的常驻筛选按钮。 */
  fallbackFocusRef: RefObject<HTMLElement | null>
}

/**
 * 芯片的焦点续接：目标按钮（相邻芯片或常驻筛选按钮）已存在于 DOM 时先聚焦再执行移除，
 * 这样被点的按钮卸载后焦点不会掉到 body，也不需要在副作用里等待下一次提交。
 */
export function useListFilterChipsFocus(
  chips: readonly ActiveFilterChip[],
  fallbackFocusRef: RefObject<HTMLElement | null>,
) {
  const removeButtonsRef = useRef(new Map<string, HTMLButtonElement>())
  const refCallbacksRef = useRef(new Map<string, (node: HTMLButtonElement | null) => void>())

  const getRemoveButtonRef = (key: string) => {
    let callback = refCallbacksRef.current.get(key)
    if (!callback) {
      callback = (node) => {
        if (node) removeButtonsRef.current.set(key, node)
        else removeButtonsRef.current.delete(key)
      }
      refCallbacksRef.current.set(key, callback)
    }
    return callback
  }

  const focusAndRemove = (index: number) => {
    const remaining = chips.filter((_, chipIndex) => chipIndex !== index)
    const target =
      remaining.length === 0
        ? fallbackFocusRef.current
        : (removeButtonsRef.current.get(remaining[Math.min(index, remaining.length - 1)].key) ??
          fallbackFocusRef.current)
    target?.focus()
    chips[index].onRemove()
  }

  const focusAndClearAll = (onClearAll: () => void) => {
    fallbackFocusRef.current?.focus()
    onClearAll()
  }

  return { getRemoveButtonRef, focusAndRemove, focusAndClearAll }
}

/** 列表页统一的已生效筛选 Chips：支持逐项移除与一键清除，三个列表页共用。 */
export function ListFilterChips({ chips, onClearAll, fallbackFocusRef }: ListFilterChipsProps) {
  const { getRemoveButtonRef, focusAndRemove, focusAndClearAll } = useListFilterChipsFocus(
    chips,
    fallbackFocusRef,
  )
  if (chips.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="status" aria-label="已生效筛选">
      {chips.map((chip, index) => (
        <span
          key={chip.key}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-2 text-xs text-foreground"
        >
          <span className="text-muted-foreground">{chip.label}:</span>
          <span className="max-w-40 truncate">{chip.value}</span>
          <button
            type="button"
            ref={getRemoveButtonRef(chip.key)}
            aria-label={`移除${chip.label}筛选`}
            onClick={() => focusAndRemove(index)}
            className="ml-0.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        </span>
      ))}
      {onClearAll && (
        <button
          type="button"
          onClick={() => focusAndClearAll(onClearAll)}
          className="px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          清除筛选
        </button>
      )}
    </div>
  )
}
