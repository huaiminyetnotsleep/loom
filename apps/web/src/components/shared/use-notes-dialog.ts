import { useRef, useState } from 'react'
import type { MouseEvent, RefObject } from 'react'
import { focusFirstVisible } from '@/lib/focus'

/**
 * 备注弹窗没有 DialogTrigger，需要自己记录触发它的按钮，并在关闭后恢复焦点。
 * 域名表格、站点表格与站点卡片共用这一套状态机。
 */
export function useNotesDialog<T>(fallbackFocusRef?: RefObject<HTMLElement | null>) {
  const [target, setTarget] = useState<T | null>(null)
  const openerRef = useRef<HTMLButtonElement | null>(null)

  const openNotes = (event: MouseEvent<HTMLButtonElement>, item: T) => {
    openerRef.current = event.currentTarget
    setTarget(item)
  }

  const closeNotes = () => setTarget(null)

  // 三种关闭方式（关闭按钮、Esc、遮罩）都会走到这里；原按钮已断开时退回稳定控件。
  const restoreNotesFocus = (event: Event) => {
    if (focusFirstVisible(openerRef.current, fallbackFocusRef?.current)) {
      event.preventDefault()
    }
  }

  return { target, openNotes, closeNotes, restoreNotesFocus }
}
