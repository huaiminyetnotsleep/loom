/** 焦点恢复所需的最小元素接口；便于在无 DOM 环境下测试选择逻辑。 */
export interface FocusCandidate {
  isConnected: boolean
  getClientRects(): { length: number }
  focus(): void
}

/**
 * 依次尝试候选元素，跳过已断开或不可见的元素，聚焦第一个可用的并返回 true。
 * 全部不可用时返回 false，由调用方决定是否采用默认行为。
 */
export function focusFirstVisible(...candidates: (FocusCandidate | null | undefined)[]): boolean {
  for (const candidate of candidates) {
    if (!candidate || !candidate.isConnected || candidate.getClientRects().length === 0) continue
    candidate.focus()
    return true
  }
  return false
}
