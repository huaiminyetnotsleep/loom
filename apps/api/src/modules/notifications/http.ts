/** 出站通知请求的统一封装：只依赖全局 fetch，不跟随跳转，限制响应体读取长度。 */

export const NOTIFICATION_REQUEST_TIMEOUT_MS = 10_000
export const NOTIFICATION_RESPONSE_MAX_BYTES = 64 * 1024

export interface NotificationHttpResponse {
  status: number
  headers: Headers
  body: string
}

export type NotificationHttpOutcome =
  | { kind: 'response'; response: NotificationHttpResponse }
  | { kind: 'timeout' }
  | { kind: 'network' }

export interface PostNotificationRequestInput {
  url: string
  headers: Record<string, string>
  body: string
  fetch?: typeof fetch
}

const TIMEOUT_SIGNAL = Symbol('notification-request-timeout')

const cancelAndReleaseReader = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<void> => {
  try {
    await reader.cancel()
  } catch {
    // 取消失败（例如流出错或已关闭）不影响调用方结果。
  }
  try {
    reader.releaseLock()
  } catch {
    // 仍有挂起读取或已释放时忽略释放失败。
  }
}

const readLimitedBody = async (
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> => {
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let total = 0
  let releasePromise: Promise<void> | undefined

  const release = (): Promise<void> => {
    if (releasePromise === undefined) {
      releasePromise = cancelAndReleaseReader(reader)
    }
    return releasePromise
  }

  const onAbort = (): void => {
    void release()
  }

  if (signal.aborted) {
    await release()
    return ''
  }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      const remaining = maxBytes - total
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          text += decoder.decode(value.subarray(0, remaining), { stream: true })
        }
        await release()
        break
      }
      total += value.byteLength
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return text
  } catch (error) {
    await release()
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (releasePromise === undefined) {
      try {
        reader.releaseLock()
      } catch {
        // 正常读完后的释放失败不影响结果。
      }
    }
  }
}

/**
 * 用 AbortController + setTimeout 实现超时（不用 AbortSignal.timeout，它在 Workers 上
 * 于无请求上下文的定时任务里不可靠）。超时、网络异常都归一为结果，不向业务层抛出。
 */
export async function postNotificationRequest(
  input: PostNotificationRequestInput,
): Promise<NotificationHttpOutcome> {
  const fetchImpl = input.fetch ?? globalThis.fetch
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(TIMEOUT_SIGNAL)
    }, NOTIFICATION_REQUEST_TIMEOUT_MS)
  })
  try {
    const response = await Promise.race([
      fetchImpl(input.url, {
        method: 'POST',
        headers: input.headers,
        body: input.body,
        redirect: 'manual',
        signal: controller.signal,
      }),
      timeoutPromise,
    ])
    const body = await Promise.race([
      readLimitedBody(response, NOTIFICATION_RESPONSE_MAX_BYTES, controller.signal),
      timeoutPromise,
    ])
    return {
      kind: 'response',
      response: { status: response.status, headers: response.headers, body },
    }
  } catch (error) {
    if (timedOut || error === TIMEOUT_SIGNAL) return { kind: 'timeout' }
    return { kind: 'network' }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
