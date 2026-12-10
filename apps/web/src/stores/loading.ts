import { useEffect, useLayoutEffect } from 'react'
import { create } from 'zustand'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export interface GlobalLoadingOptions {
  /** 实底全屏遮罩（如首次鉴权启动），直到整轮加载结束才退出。 */
  solid?: boolean
  /** 延迟展示毫秒数；默认 0（立即展示）。 */
  delayMs?: number
}

export interface LoadingTask extends GlobalLoadingOptions {
  id: symbol
}

interface LoadingStore {
  tasks: LoadingTask[]
  acquire: (id: symbol, options?: GlobalLoadingOptions) => void
  release: (id: symbol) => void
}

/** 全局阻塞加载状态：使用唯一 symbol 令牌计数，兼容 StrictMode 重复挂载。 */
export const useLoadingStore = create<LoadingStore>((set) => ({
  tasks: [],
  acquire: (id, options) =>
    set((state) =>
      state.tasks.some((task) => task.id === id)
        ? state
        : { tasks: [...state.tasks, { id, ...options }] },
    ),
  release: (id) =>
    set((state) =>
      state.tasks.some((task) => task.id === id)
        ? { tasks: state.tasks.filter((task) => task.id !== id) }
        : state,
    ),
}))

/** 在组件处于加载态期间向全局加载遮罩注册占位；卸载或状态结束时自动释放。 */
export function useGlobalLoading(active: boolean, options?: GlobalLoadingOptions) {
  const solid = options?.solid
  const delayMs = options?.delayMs

  useIsomorphicLayoutEffect(() => {
    if (!active) return
    const id = Symbol('global-loading')
    const { acquire, release } = useLoadingStore.getState()
    acquire(id, { solid, delayMs })
    return () => release(id)
  }, [active, solid, delayMs])
}
