import { useCallback, useRef, useState } from 'react'
import type { DomainImpactEntry } from './domain-account-impact'

export interface ImpactConfirmTarget<T> {
  impacts: DomainImpactEntry[]
  payload: T
}

export interface ImpactSaveFlowCallbacks<T> {
  check: (payload: T) => Promise<DomainImpactEntry[]>
  save: (payload: T) => void
  onCheckingChange: (checking: boolean) => void
  onConfirmNeeded: (target: ImpactConfirmTarget<T>) => void
  onConfirmClosed: () => void
  onCheckFailed: (error: unknown) => void
}

export interface ImpactSaveFlow<T> {
  /** 发起一次检查；检查与写入期间重复调用都会被忽略。 */
  request: (payload: T) => void
  /** 用户确认受影响域名后按原请求保存，只写一次。 */
  confirm: () => void
  /** 取消确认：放弃本次检查结果、不写入，允许重新发起。 */
  cancel: () => void
  /** 写入已结束（成功或失败）后关闭确认弹窗，不改变忙碌状态，等待 settle。 */
  clearConfirm: () => void
  /** 原保存流程结束（成功或失败）后将流程恢复空闲。 */
  settle: () => void
  /** 关闭表单或切换对象：丢弃在途检查与确认结果，回到空闲。 */
  reset: () => void
  isBusy: () => boolean
}

type Phase = 'idle' | 'checking' | 'confirming' | 'saving'

/**
 * 两个入口共用的“先检查、必要时确认、再保存”状态机（与 React 解耦，便于纯函数测试）。
 * 每次 request 都有递增令牌：reset 或新一轮检查开始后，旧检查的迟到响应会被丢弃，
 * 不能打开确认弹窗、直接保存或上报错误。
 */
export function createImpactSaveFlow<T>(callbacks: ImpactSaveFlowCallbacks<T>): ImpactSaveFlow<T> {
  let phase: Phase = 'idle'
  let token = 0
  let pending: ImpactConfirmTarget<T> | null = null

  const failCheck = (error: unknown) => {
    phase = 'idle'
    callbacks.onCheckingChange(false)
    callbacks.onCheckFailed(error)
  }

  return {
    request(payload: T) {
      if (phase !== 'idle') return
      phase = 'checking'
      const current = ++token
      callbacks.onCheckingChange(true)

      let result: Promise<DomainImpactEntry[]>
      try {
        result = callbacks.check(payload)
      } catch (error) {
        if (current === token) failCheck(error)
        return
      }
      void Promise.resolve(result).then(
        (impacts) => {
          if (current !== token) return
          callbacks.onCheckingChange(false)
          if (impacts.length === 0) {
            phase = 'saving'
            callbacks.save(payload)
            return
          }
          phase = 'confirming'
          pending = { impacts, payload }
          callbacks.onConfirmNeeded(pending)
        },
        (error: unknown) => {
          if (current !== token) return
          failCheck(error)
        },
      )
    },
    confirm() {
      if (phase !== 'confirming' || !pending) return
      phase = 'saving'
      callbacks.save(pending.payload)
    },
    cancel() {
      if (phase !== 'confirming' || !pending) return
      pending = null
      phase = 'idle'
      callbacks.onConfirmClosed()
    },
    clearConfirm() {
      if (!pending) return
      pending = null
      callbacks.onConfirmClosed()
    },
    settle() {
      if (phase === 'checking') return
      phase = 'idle'
      pending = null
    },
    reset() {
      token += 1
      phase = 'idle'
      pending = null
    },
    isBusy() {
      return phase !== 'idle'
    },
  }
}

export interface ImpactSaveFlowOptions<T> {
  check: (payload: T) => Promise<DomainImpactEntry[]>
  save: (payload: T) => void
  onCheckFailed: (error: unknown) => void
}

export interface ImpactSaveFlowController<T> extends ImpactSaveFlow<T> {
  checking: boolean
  confirmOpen: boolean
  impacts: DomainImpactEntry[]
  /** 清理 React 状态并重置状态机（用于打开/切换对象时）。 */
  reset: () => void
  /** 仅重置状态机，不触发 setState（用于卸载清理）。 */
  dispose: () => void
}

const EMPTY_IMPACTS: DomainImpactEntry[] = []

/**
 * 表单组件使用的封装：把状态机的事件接到 React 状态与最新一次渲染的回调上，
 * 避免闭包捕获旧的表单数据或旧的 mutation 回调。
 */
export function useImpactSaveFlow<T>(
  options: ImpactSaveFlowOptions<T>,
): ImpactSaveFlowController<T> {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const [checking, setChecking] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [target, setTarget] = useState<ImpactConfirmTarget<T> | null>(null)

  const flowRef = useRef<ImpactSaveFlow<T> | null>(null)
  if (flowRef.current === null) {
    flowRef.current = createImpactSaveFlow<T>({
      check: (payload) => optionsRef.current.check(payload),
      save: (payload) => optionsRef.current.save(payload),
      onCheckingChange: setChecking,
      onConfirmNeeded: (next) => {
        setTarget(next)
        setConfirmOpen(true)
      },
      onConfirmClosed: () => setConfirmOpen(false),
      onCheckFailed: (error) => optionsRef.current.onCheckFailed(error),
    })
  }
  const flow = flowRef.current

  const reset = useCallback(() => {
    flow.reset()
    setChecking(false)
    setConfirmOpen(false)
    setTarget(null)
  }, [flow])

  const dispose = useCallback(() => {
    flow.reset()
  }, [flow])

  return {
    checking,
    confirmOpen,
    impacts: target?.impacts ?? EMPTY_IMPACTS,
    request: flow.request,
    confirm: flow.confirm,
    cancel: flow.cancel,
    clearConfirm: flow.clearConfirm,
    settle: flow.settle,
    reset,
    dispose,
    isBusy: flow.isBusy,
  }
}
