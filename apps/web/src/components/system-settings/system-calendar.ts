import {
  addLocalDays,
  localDateAt,
  localDayStart,
  type EffectiveTimeZone,
} from '@loom/contracts/time-zone'

/** 系统日历日与跨日刷新机制：供后续依赖自然日的业务复用。 */

/**
 * 下一个系统当地自然日起点的真实时刻（毫秒）。
 * 用契约的当地日期加减与 `localDayStart` 计算，不按 +24 小时推算，
 * 因此夏令时 23/25 小时日与午夜跳时（含整日缺失）都按实际日界处理。
 */
export function nextLocalDayBoundary(instant: Date | number, timeZone: EffectiveTimeZone): number {
  const ms = instant instanceof Date ? instant.getTime() : instant
  if (!Number.isFinite(ms)) throw new RangeError('Invalid instant')
  let localDate = addLocalDays(localDateAt(ms, timeZone), 1)
  let boundary = localDayStart(localDate, timeZone).getTime()
  for (let attempt = 0; attempt < 4 && boundary <= ms; attempt += 1) {
    localDate = addLocalDays(localDate, 1)
    boundary = localDayStart(localDate, timeZone).getTime()
  }
  if (!Number.isFinite(boundary) || boundary <= ms) {
    throw new RangeError('Unable to locate next local day boundary')
  }
  return boundary
}

/** 距下一个当地自然日起点的毫秒数（永不为负）。 */
export function msUntilNextLocalDay(instant: Date | number, timeZone: EffectiveTimeZone): number {
  const ms = instant instanceof Date ? instant.getTime() : instant
  return Math.max(0, nextLocalDayBoundary(ms, timeZone) - ms)
}

/** 安全计算某时刻的当地纯日期；非法时区或时刻返回 null，不替代为其他时区。 */
export function localDateAtSafe(
  instant: Date | number,
  timeZone: EffectiveTimeZone | null,
): string | null {
  if (timeZone === null) return null
  try {
    return localDateAt(instant, timeZone)
  } catch {
    return null
  }
}

export interface LocalDayTimerApi {
  set: (callback: () => void, delayMs: number) => unknown
  clear: (handle: unknown) => void
}

function createDefaultTimerApi(): LocalDayTimerApi {
  const handles = new Map<symbol, ReturnType<typeof setTimeout>>()
  return {
    set(callback, delayMs) {
      const token = Symbol('local-day-timer')
      const handle = setTimeout(() => {
        handles.delete(token)
        callback()
      }, delayMs)
      handles.set(token, handle)
      return token
    },
    clear(token) {
      if (typeof token !== 'symbol') return
      const handle = handles.get(token)
      if (handle === undefined) return
      clearTimeout(handle)
      handles.delete(token)
    },
  }
}

export interface LocalDayRefreshOptions {
  timeZone: EffectiveTimeZone | null
  onChange: (localDate: string | null) => void
  now?: () => number
  timers?: LocalDayTimerApi
  /** 订阅重新校准事件（focus/visibility/pageshow）；返回取消订阅函数。 */
  subscribe?: (listener: () => void) => () => void
}

export interface LocalDayRefresh {
  /** 立即按当前真实时刻重新计算当地日期并重排下一个日界定时器。 */
  refresh: () => void
  /** 清理定时器并取消事件订阅；可重复调用。 */
  dispose: () => void
}

/**
 * 可测试的跨日刷新控制器：
 * - 定时器在下一个当地自然日边界触发，触发后按真实时刻重新计算日期并重排下一次
 *   （休眠后迟到的定时器不会按固定 24 小时步进）；
 * - 时区切换由调用方销毁旧控制器并创建新控制器，旧定时器与订阅随 dispose 清理；
 * - 外部重新校准（focus/visibility/pageshow）立即重算并重置定时器。
 */
export function createLocalDayRefresh(options: LocalDayRefreshOptions): LocalDayRefresh {
  const now = options.now ?? (() => Date.now())
  const timers = options.timers ?? createDefaultTimerApi()
  let disposed = false
  let timerHandle: unknown = null
  let unsubscribe: (() => void) | null = null

  const clearTimer = () => {
    if (timerHandle === null) return
    timers.clear(timerHandle)
    timerHandle = null
  }

  function refresh() {
    if (disposed) return
    const date = localDateAtSafe(now(), options.timeZone)
    options.onChange(date)
    clearTimer()
    scheduleNext()
  }

  function scheduleNext() {
    if (disposed || options.timeZone === null) return
    let delay: number
    try {
      delay = msUntilNextLocalDay(now(), options.timeZone)
    } catch {
      return
    }
    timerHandle = timers.set(() => {
      timerHandle = null
      if (disposed) return
      refresh()
    }, delay)
  }

  if (options.subscribe) unsubscribe = options.subscribe(refresh)
  refresh()

  return {
    refresh,
    dispose() {
      if (disposed) return
      disposed = true
      clearTimer()
      unsubscribe?.()
      unsubscribe = null
    },
  }
}

/**
 * 浏览器重新校准事件：页面重新可见、窗口重新聚焦或从往返缓存恢复时通知监听者。
 * 休眠/恢复后即使定时器被暂停，也会在恢复交互时立即重新计算当地日期。
 */
export function subscribeBrowserRefresh(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') listener()
  }
  const onFocus = () => listener()
  const onPageShow = () => listener()
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('focus', onFocus)
  window.addEventListener('pageshow', onPageShow)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('pageshow', onPageShow)
  }
}
