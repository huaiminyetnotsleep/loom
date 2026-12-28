import { initialTimeZoneSetting } from '@loom/contracts/time-zone'

/** 读取浏览器报告的 IANA 时区名；浏览器异常或未提供时返回 undefined。 */
export function readBrowserTimeZone(): unknown {
  try {
    const timeZone: unknown = new Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof timeZone === 'string' ? timeZone : undefined
  } catch {
    return undefined
  }
}

/**
 * 首次初始化时提交给服务端的时区字符串：浏览器时区合法则采用规范化的 IANA 名或 UTC，
 * 无法识别（缺失、非法或固定偏移形式）则回退 UTC。
 */
export function resolveSetupTimeZone(browserTimeZone?: unknown): string {
  return initialTimeZoneSetting(browserTimeZone).name
}

/** 首次初始化提交时获取一次浏览器时区；无法识别时返回 `'UTC'`。 */
export function detectSetupTimeZone(): string {
  return resolveSetupTimeZone(readBrowserTimeZone())
}
