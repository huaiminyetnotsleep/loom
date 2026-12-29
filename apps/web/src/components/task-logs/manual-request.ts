/** 自动预览在连续更改选择后的防抖等待。 */
export const MANUAL_PREVIEW_DEBOUNCE_MS = 400
/** 预览只读请求的超时上限。 */
export const MANUAL_PREVIEW_TIMEOUT_MS = 15_000
/** 执行请求的超时上限：覆盖 20 个渠道、每批 5 个并发、最多约 40 秒的发送。 */
export const MANUAL_EXECUTE_TIMEOUT_MS = 60_000
/** 按请求 ID 查回执行结果的超时上限。 */
export const MANUAL_LOOKUP_TIMEOUT_MS = 15_000

export class ManualRequestTimeoutError extends Error {
  constructor() {
    super('Manual request timed out')
    this.name = 'ManualRequestTimeoutError'
  }
}

export class ManualRequestAbortedError extends Error {
  constructor() {
    super('Manual request aborted')
    this.name = 'ManualRequestAbortedError'
  }
}

export interface BoundedRequestOptions<T> {
  timeoutMs: number
  signal?: AbortSignal
  invoke: (signal: AbortSignal) => Promise<T>
}

/**
 * 有界请求：单次尝试、超时中止、可被外部取消；不会自动重试。
 * 即使底层 fetch 实现忽略 AbortSignal，也会在超时或取消时立即以确定错误结束。
 */
export async function runBoundedRequest<T>({
  timeoutMs,
  signal,
  invoke,
}: BoundedRequestOptions<T>): Promise<T> {
  if (signal?.aborted) throw new ManualRequestAbortedError()
  const controller = new AbortController()
  let timedOut = false
  let aborted = false
  let rejectCancel: ((reason: Error) => void) | null = null

  const cancel = new Promise<never>((_, reject) => {
    rejectCancel = reject
  })

  const onExternalAbort = () => {
    if (aborted || timedOut) return
    aborted = true
    controller.abort()
    rejectCancel?.(new ManualRequestAbortedError())
  }

  signal?.addEventListener('abort', onExternalAbort, { once: true })
  const timer = setTimeout(() => {
    if (aborted || timedOut) return
    timedOut = true
    controller.abort()
    rejectCancel?.(new ManualRequestTimeoutError())
  }, timeoutMs)

  try {
    const invocation = Promise.resolve().then(() => invoke(controller.signal))
    return await Promise.race([invocation, cancel])
  } catch (error) {
    if (timedOut) throw new ManualRequestTimeoutError()
    if (aborted) throw new ManualRequestAbortedError()
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onExternalAbort)
  }
}
