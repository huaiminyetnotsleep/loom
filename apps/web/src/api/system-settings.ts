import type { SystemSettingsDto, SystemSettingsUpdateInput } from '@loom/contracts/system-settings'
import { parseLegacyOffsetTimeZone, parseTimeZoneSetting } from '@loom/contracts/time-zone'
import {
  readSystemSettingsSession,
  registerSystemSettingsRequest,
  systemSettingsQueryKey,
} from '@/lib/system-settings-session'
import { request } from './client'

export { systemSettingsQueryKey }

/** 系统设置请求的有界等待时间：仅在系统设置读取/保存路径生效，不改变全局 fetch 或 QueryClient 默认值。 */
export const SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS = 10_000

const MAX_TIME_ZONE_NAME_LENGTH = 64
const TIME_ZONE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/
const OFFSET_LIKE_TIME_ZONE_PATTERN = /^(?:etc\/)?(?:utc|gmt)[+-]/i
const NON_REGION_TIME_ZONE_PATTERN = /^(?:etc|systemv|posix|right)\//i
const UTC_NAME_ALIASES = new Set(['UTC', 'GMT', 'Etc/UTC', 'Etc/GMT'])

function isStructuredTimeZoneName(name: string): boolean {
  if (name.length === 0 || name.length > MAX_TIME_ZONE_NAME_LENGTH) return false
  if (name.trim() !== name) return false
  if (!TIME_ZONE_NAME_PATTERN.test(name)) return false
  if (OFFSET_LIKE_TIME_ZONE_PATTERN.test(name)) return false
  if (NON_REGION_TIME_ZONE_PATTERN.test(name)) return UTC_NAME_ALIASES.has(name)
  return name.includes('/') || UTC_NAME_ALIASES.has(name)
}

/** 系统设置请求超过等待上限（含对挂起读取的真实中止）。 */
export class SystemSettingsRequestTimeoutError extends Error {
  constructor() {
    super('System settings request timed out')
    this.name = 'SystemSettingsRequestTimeoutError'
  }
}

/** 服务端返回了无法识别的系统设置结构。 */
export class InvalidSystemSettingsResponseError extends Error {
  constructor() {
    super('Invalid system settings response')
    this.name = 'InvalidSystemSettingsResponseError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 校验系统设置响应结构，避免非法响应冒充有效配置：
 * - IANA/UTC 只接受非空、去首尾空白且不过长的名称（浏览器不支持的合法名称留给设置页提示重选）；
 * - 旧固定偏移只接受契约允许的整数分钟范围并规范零偏移。
 */
export function parseSystemSettingsDto(value: unknown): SystemSettingsDto | null {
  if (!isRecord(value)) return null
  const timeZone = value.timeZone
  if (!isRecord(timeZone)) return null
  if (timeZone.kind === 'iana') {
    const name = timeZone.name
    if (typeof name !== 'string' || !isStructuredTimeZoneName(name)) {
      return null
    }
    // 当前运行时认识的名字按契约规范化（如 UTC 别名）；不认识的合法结构留给设置页提示重选。
    const canonical = parseTimeZoneSetting(name)
    return { timeZone: canonical ?? { kind: 'iana', name } }
  }
  if (timeZone.kind === 'fixed-offset') {
    const parsed = parseLegacyOffsetTimeZone(timeZone.offsetMinutes)
    return parsed === null ? null : { timeZone: parsed }
  }
  return null
}

function requireSystemSettingsDto(value: unknown): SystemSettingsDto {
  const parsed = parseSystemSettingsDto(value)
  if (parsed === null) throw new InvalidSystemSettingsResponseError()
  return parsed
}

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError')
}

interface BoundSystemSettingsRequestSession {
  readonly epoch: number
  readonly isCurrent: () => boolean
}

/** 绑定请求发起时的认证会话，用于判断迟到的 401 是否仍属于当前会话。 */
function captureSystemSettingsRequestSession(): BoundSystemSettingsRequestSession {
  const { epoch, isAuthenticated: startedAuthenticated } = readSystemSettingsSession()
  return {
    epoch,
    isCurrent: () => {
      const current = readSystemSettingsSession()
      return startedAuthenticated && current.isAuthenticated && current.epoch === epoch
    },
  }
}

/**
 * 给系统设置读取/保存加有界等待，并把外部取消信号与内部中止控制器连接起来：
 * - 超时、外部取消或会话切换都会中止传给 fetch 的 signal，真正取消挂起请求；
 * - 无论成功、失败、超时还是取消都移除外部 signal 监听、会话取消登记并清理 timer；
 * - 外部主动取消时立即以 AbortError 结束，不留下永远 pending 的 Promise。
 */
function runWithSystemSettingsTimeout<T>(
  operation: (signal: AbortSignal, shouldTriggerUnauthorized: () => boolean) => Promise<T>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  session: BoundSystemSettingsRequestSession,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let unregister: (() => void) | undefined

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      signal?.removeEventListener('abort', onAbort)
      unregister?.()
      unregister = undefined
    }
    const finish = (settle: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      settle()
    }
    function onAbort() {
      const error = abortError()
      controller.abort(error)
      finish(() => reject(error))
    }
    function onSessionCancel() {
      const error = abortError()
      controller.abort(error)
      finish(() => reject(error))
    }
    function onTimeout() {
      const error = new SystemSettingsRequestTimeoutError()
      controller.abort(error)
      finish(() => reject(error))
    }

    const shouldTriggerUnauthorized = () => {
      // 401 已返回，不再需要会话切换时的网络取消；先解除登记，避免当前会话触发
      // 过期处理时把刚返回的 401 改写成 AbortError，旧会话 401 也不会再影响新会话。
      unregister?.()
      unregister = undefined
      return session.isCurrent()
    }

    timer = setTimeout(onTimeout, timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    unregister = registerSystemSettingsRequest(session.epoch, onSessionCancel)

    let pending: Promise<T>
    try {
      pending = operation(controller.signal, shouldTriggerUnauthorized)
    } catch (error) {
      finish(() => reject(error))
      return
    }
    pending.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    )
  })
}

/**
 * 请求系统设置并把响应体解析失败（非 JSON 等）归为不可识别的响应，
 * 避免把损坏数据误当成可回退缓存的普通网络错误。
 */
async function requestSystemSettings(
  init?: Parameters<typeof request>[1],
): Promise<SystemSettingsDto> {
  let payload: unknown
  try {
    payload = await request<unknown>('/api/system-settings', init)
  } catch (error) {
    if (error instanceof SyntaxError) throw new InvalidSystemSettingsResponseError()
    throw error
  }
  return requireSystemSettingsDto(payload)
}

/**
 * 读取系统设置：有界等待并校验响应结构；超时会中止挂起请求，外部取消会清理监听与 timer。
 */
export async function getSystemSettings(
  signal?: AbortSignal,
  timeoutMs: number = SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS,
): Promise<SystemSettingsDto> {
  const session = captureSystemSettingsRequestSession()
  return runWithSystemSettingsTimeout(
    (requestSignal, shouldTriggerUnauthorized) =>
      requestSystemSettings({ signal: requestSignal, shouldTriggerUnauthorized }),
    signal,
    timeoutMs,
    session,
  )
}

/**
 * 保存系统时区：请求体严格只包含 `{ timeZone: string }`，
 * 不把任何 schema transform 后的对象（如 `{ kind, name }`）传给服务端；
 * 同样有界等待并校验服务端返回的权威值。
 */
export async function updateSystemSettings(
  input: SystemSettingsUpdateInput,
  signal?: AbortSignal,
  timeoutMs: number = SYSTEM_SETTINGS_REQUEST_TIMEOUT_MS,
): Promise<SystemSettingsDto> {
  const session = captureSystemSettingsRequestSession()
  return runWithSystemSettingsTimeout(
    (requestSignal, shouldTriggerUnauthorized) =>
      requestSystemSettings({
        method: 'PUT',
        body: JSON.stringify({ timeZone: input.timeZone }),
        signal: requestSignal,
        shouldTriggerUnauthorized,
      }),
    signal,
    timeoutMs,
    session,
  )
}
