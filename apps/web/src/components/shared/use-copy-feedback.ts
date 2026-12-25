import { useEffect, useRef, useState } from 'react'

/** 复制反馈所处的阶段；null 表示当前没有反馈在展示。 */
export type CopyFeedbackPhase = 'copying' | 'success' | 'failure' | null

/** begin 的选项。 */
export interface CopyFeedbackBeginOptions {
  /** 立即进入「正在复制」阶段；缺省时保持当前阶段不变。 */
  copying?: boolean
}

/**
 * 复制反馈的共用状态机（CopyButton 的对勾反馈与域名卡片的行内反馈共用）：
 * requestId 防乱序 + 复位定时器 + 卸载时清理定时器。反馈形式（toast / 行内）
 * 与渲染由调用方负责；两处不同的保持时长（1500ms / 2200ms）经 resetMs 各自传入。
 *
 * - begin 使此前所有未结算的请求失效，并清掉挂起的复位定时器；copying 为 true
 *   时立即进入 'copying' 阶段（行内反馈需要），缺省时保持当前阶段（对勾反馈
 *   不能在请求进行期间闪回复制图标）。
 * - complete 只在该请求仍是最新一次时生效：按 ok 写入成功或失败阶段，并安排
 *   resetMs 后复位到 null，返回 true；过期请求一律忽略并返回 false，因此反馈
 *   进行中再次复制时，只有最后一次的反馈生效。调用方可据此决定是否弹提示。
 */
export function useCopyFeedback(resetMs: number) {
  const [phase, setPhase] = useState<CopyFeedbackPhase>(null)
  const requestIdRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current)
    }
  }, [])

  const begin = (options?: CopyFeedbackBeginOptions) => {
    const requestId = ++requestIdRef.current
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (options?.copying) setPhase('copying')
    return requestId
  }

  const complete = (requestId: number, ok: boolean): boolean => {
    if (requestId !== requestIdRef.current) return false
    setPhase(ok ? 'success' : 'failure')
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    const timer = setTimeout(() => {
      if (timerRef.current === timer) timerRef.current = null
      if (requestId === requestIdRef.current) setPhase(null)
    }, resetMs)
    timerRef.current = timer
    return true
  }

  return { phase, begin, complete }
}
