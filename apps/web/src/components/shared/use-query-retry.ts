import { useCallback, useRef, useSyncExternalStore } from 'react'

/** 查询结果里的 refetch 能力；手动重试统一以 cancelRefetch: false 复用查询自身在途请求。 */
export type QueryRetryRefetch = (options?: { cancelRefetch?: boolean }) => Promise<unknown>

/** 计算错误提示与重试状态所需的查询结果子集。 */
export interface QueryRetryQuery {
  isError: boolean
  isSuccess?: boolean
  refetch: QueryRetryRefetch
}

export interface QueryRetryController {
  /** 本轮手动重试请求进行中；无缓存初次失败重试导致 isError 短暂变 false 时仍为 true。 */
  retrying: boolean
  /** 失败提示应保持展示：查询失败，或本轮手动重试尚未成功/结束。 */
  showError: boolean
  /** 触发一次手动重试；同一范围内进行中时同步拦截重复触发。 */
  retry: () => void
}

interface ActiveRetry {
  scope: unknown
  token: number
}

export interface QueryRetryStore {
  subscribe: (listener: () => void) => () => void
  isRetrying: (scope?: unknown) => boolean
  retry: (scope: unknown, refetch: QueryRetryRefetch) => void
}

/**
 * 手动重试的同步状态存储：同一范围内进行中时拦截重复触发；refetch 使用
 * cancelRefetch: false，即使仍有其它入口触发重试也不会中止重发在途请求。
 * 范围变化（如弹窗切换目标）时旧重试的结束不会清掉新范围的重试状态。
 */
export function createQueryRetryStore(): QueryRetryStore {
  let active: ActiveRetry | null = null
  let token = 0
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  const finish = (entry: ActiveRetry) => {
    if (active?.token !== entry.token) return
    active = null
    notify()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    isRetrying(scope) {
      return active !== null && Object.is(active.scope, scope)
    },
    retry(scope, refetch) {
      if (active !== null && Object.is(active.scope, scope)) return
      const entry = { scope, token: ++token }
      active = entry
      notify()
      let pending: Promise<unknown>
      try {
        pending = Promise.resolve(refetch({ cancelRefetch: false }))
      } catch (error) {
        finish(entry)
        throw error
      }
      void pending.then(
        () => finish(entry),
        () => finish(entry),
      )
    },
  }
}

/**
 * 为一次查询提供手动重试状态：retrying 与 refetch 的整个生命周期同步，
 * showError 在无缓存初次失败重试期间（isError 立刻变 false）以及查询成功后
 * （isSuccess 已为 true）都能给出正确的错误条展示判断。
 */
export function useQueryRetry(query: QueryRetryQuery, scope?: unknown): QueryRetryController {
  const storeRef = useRef<QueryRetryStore | null>(null)
  if (storeRef.current === null) storeRef.current = createQueryRetryStore()
  const store = storeRef.current

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store],
  )
  const getSnapshot = useCallback(() => store.isRetrying(scope), [store, scope])
  const retrying = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const retry = useCallback(() => {
    store.retry(scope, query.refetch)
  }, [store, scope, query.refetch])

  const showError = query.isError || (retrying && query.isSuccess !== true)
  return { retrying, showError, retry }
}
