import { useRef } from 'react'

export interface DialogSessionState {
  open: boolean
  targetKey: string | null
  /** 每次打开（或打开期间换目标）递增；关闭时保持不变，让退出动画继续播放。 */
  seq: number
}

const INITIAL_DIALOG_SESSION: DialogSessionState = {
  open: false,
  targetKey: null,
  seq: 0,
}

/**
 * 会话 key 只在「开始打开」或「打开期间换目标」时递增；open 变回 false 时 seq 保持不变，
 * 这样外层弹窗及其内容仍挂在同一棵树上，Radix Presence 能正常播放退出动画。
 */
export function nextDialogSessionState(
  previous: DialogSessionState,
  open: boolean,
  targetKey: string | null,
): DialogSessionState {
  if (!open) {
    return previous.open ? { ...previous, open: false } : previous
  }
  if (!previous.open || previous.targetKey !== targetKey) {
    return { open: true, targetKey, seq: previous.seq + 1 }
  }
  return previous
}

/**
 * 弹窗会话 key：只在打开（或打开期间换目标）时递增，关闭时不变。
 * 重新打开时 key 已变化，表单/内容会全新挂载，首帧不带上一次的凭据或错误。
 */
export function useDialogSessionKey(open: boolean, targetKey: string | null): number {
  const stateRef = useRef<DialogSessionState>(INITIAL_DIALOG_SESSION)
  stateRef.current = nextDialogSessionState(stateRef.current, open, targetKey)
  return stateRef.current.seq
}
