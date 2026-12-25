import type { Context } from 'hono'
import {
  isOperationLogVersion,
  operationLogClientIpSchema,
  type OperationLogBrowser,
  type OperationLogClientFields,
  type OperationLogDeviceType,
  type OperationLogOperatingSystem,
} from '@loom/contracts/operation-logs'

/** 超过该长度的 User-Agent 按不可识别处理，限制正则处理开销。 */
export const OPERATION_LOG_USER_AGENT_MAX_LENGTH = 1024

/** 含控制字符的畸形请求头不尝试截断或修复。 */
const hasControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * 只接受平台可信适配器给出的合法 IPv4/IPv6；缺失、运行时非字符串、超长或非法值
 * 一律安全降级为 null，不抛出、也不影响调用方的原始限速来源值。
 */
export function parseOperationLogClientIp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const candidate = raw.trim()
  if (candidate.length === 0 || candidate.length > 45) return null
  const parsed = operationLogClientIpSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

/** 设备信息来源（UA 解析结果）；没有浏览器或系统类型时不带对应版本。 */
export type OperationLogDeviceFields = Pick<
  OperationLogClientFields,
  'device_type' | 'browser' | 'browser_version' | 'os' | 'os_version'
>

const emptyDeviceFields = (): OperationLogDeviceFields => ({
  device_type: null,
  browser: null,
  browser_version: null,
  os: null,
  os_version: null,
})

const normalizeVersion = (raw: string | undefined): string | null => {
  if (raw === undefined) return null
  const candidate = raw.replaceAll('_', '.')
  return isOperationLogVersion(candidate) ? candidate : null
}

const matchVersion = (ua: string, pattern: RegExp): string | null => {
  const match = pattern.exec(ua)
  return normalizeVersion(match?.[1])
}

/** 常见爬虫 / 自动化客户端；命中时只记设备类型 bot，不推断浏览器或系统。 */
const BOT_PATTERN =
  /\b(?:[a-z0-9_-]*bot\/[\d.]+|[a-z0-9_-]*spider\/[\d.]+|[a-z0-9_-]*crawler\/[\d.]+|bingpreview|facebookexternalhit|slurp|ia_archiver|applebot|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|whatsapp|pinterestbot|headlesschrome)\b/i

/**
 * 已知但不在封闭浏览器枚举内的浏览器 / 应用内 WebView 标记。
 * 必须在该 UA 同时包含 Chrome/Safari 等内核标记之前判断，避免误归为内核浏览器。
 */
const OTHER_BROWSER_PATTERN =
  /\b(?:Vivaldi|YaBrowser|UCBrowser|UCWEB|MicroMessenger|FBAN|FBAV|FBIOS|Instagram|Line|Electron|Brave|DuckDuckGo|Silk|SogouMobileBrowser|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|VivoBrowser|baiduboxapp|Weibo|TikTok|musical_ly|Snapchat|Twitter|Waterfox|PaleMoon|SeaMonkey|Puffin|Maxthon)[ /]/i

const resolveBrowser = (
  ua: string,
): { browser: OperationLogBrowser | null; browser_version: string | null } => {
  // Chromium 系的伪装顺序：先识别派生浏览器，再落到 Chrome / Safari。
  if (/\bEdg(?:A|iOS)?\/[\d.]+/i.test(ua)) {
    return {
      browser: 'edge',
      browser_version: matchVersion(ua, /\bEdg(?:A|iOS)?\/([\d.]+)/i),
    }
  }
  if (/\bEdge\/[\d.]+/i.test(ua)) {
    return { browser: 'edge', browser_version: matchVersion(ua, /\bEdge\/([\d.]+)/i) }
  }
  if (/\b(?:OPR|OPiOS|OPT)\/[\d.]+/i.test(ua)) {
    return {
      browser: 'opera',
      browser_version: matchVersion(ua, /\b(?:OPR|OPiOS|OPT)\/([\d.]+)/i),
    }
  }
  if (/\bOpera[ /][\d.]+/i.test(ua)) {
    // 旧版 Presto Opera 的 Version/ 才是产品版本；缺失时退回 Opera/ 后的版本。
    return {
      browser: 'opera',
      browser_version:
        matchVersion(ua, /\bVersion\/([\d.]+)/i) ?? matchVersion(ua, /\bOpera[ /]([\d.]+)/i),
    }
  }
  if (/\bSamsungBrowser\/[\d.]+/i.test(ua)) {
    return {
      browser: 'samsung',
      browser_version: matchVersion(ua, /\bSamsungBrowser\/([\d.]+)/i),
    }
  }
  if (OTHER_BROWSER_PATTERN.test(ua)) {
    return { browser: 'other', browser_version: null }
  }
  if (/\b(?:Firefox|FxiOS)\/[\d.]+/i.test(ua)) {
    return {
      browser: 'firefox',
      browser_version: matchVersion(ua, /\b(?:Firefox|FxiOS)\/([\d.]+)/i),
    }
  }
  if (/\b(?:Chrome|CriOS)\/[\d.]+/i.test(ua)) {
    return {
      browser: 'chrome',
      browser_version: matchVersion(ua, /\b(?:Chrome|CriOS)\/([\d.]+)/i),
    }
  }
  if (/\bSafari\/[\d.]+/i.test(ua)) {
    // Safari 仅见于 Apple 平台；其它平台的 Safari/ 内核标记多为旧 Android 浏览器或 WebView。
    if (/\b(?:Macintosh|iPhone|iPad|iPod)\b/i.test(ua)) {
      return { browser: 'safari', browser_version: matchVersion(ua, /\bVersion\/([\d.]+)/i) }
    }
    return { browser: 'other', browser_version: null }
  }
  if (/\b(?:AppleWebKit|Gecko)\//i.test(ua)) {
    return { browser: 'other', browser_version: null }
  }
  return { browser: null, browser_version: null }
}

const resolveOs = (
  ua: string,
): { os: OperationLogOperatingSystem | null; os_version: string | null } => {
  if (/\b(?:iPhone|iPad|iPod)\b/i.test(ua)) {
    return {
      os: 'ios',
      os_version: matchVersion(ua, /\b(?:CPU (?:iPhone )?OS|iPhone OS) ([\d._]+)/i),
    }
  }
  if (/\bAndroid\b/i.test(ua)) {
    return {
      os: 'android',
      os_version: matchVersion(ua, /\bAndroid(?:[ /]([\d.]+))?/i),
    }
  }
  if (/\bCrOS\b/i.test(ua)) {
    return {
      os: 'chromeos',
      os_version: matchVersion(ua, /\bCrOS\s+\S+\s+([\d.]+)/i),
    }
  }
  if (/\bWindows Phone\b/i.test(ua)) {
    return {
      os: 'other',
      os_version: matchVersion(ua, /\bWindows Phone(?: OS)? ([\d.]+)/i),
    }
  }
  if (/\bWindows NT\b/i.test(ua)) {
    return { os: 'windows', os_version: matchVersion(ua, /\bWindows NT ([\d.]+)/i) }
  }
  if (/\bMac OS X\b/i.test(ua)) {
    return { os: 'macos', os_version: matchVersion(ua, /\bMac OS X ([\d._]+)/i) }
  }
  if (/\bLinux\b/i.test(ua)) {
    return { os: 'linux', os_version: null }
  }
  if (/\b(?:FreeBSD|OpenBSD|NetBSD|SunOS|Solaris)\b/i.test(ua)) {
    return { os: 'other', os_version: null }
  }
  return { os: null, os_version: null }
}

const resolveDeviceType = (
  ua: string,
  os: OperationLogOperatingSystem | null,
  browser: OperationLogBrowser | null,
): OperationLogDeviceType | null => {
  if (/\biPad\b|\bTablet\b|\bKindle\b|\bSilk\b|\bPlayBook\b/i.test(ua)) return 'tablet'
  if (/\bAndroid\b/i.test(ua) && !/\bMobile\b/i.test(ua)) return 'tablet'
  if (
    /\biPhone\b|\biPod\b|\bWindows Phone\b|\bIEMobile\b|\bBlackBerry\b|\bOpera Mini\b|\bMobi\b|\bMobile\b/i.test(
      ua,
    )
  )
    return 'mobile'
  if (/\bWindows NT\b|\bMacintosh\b|\bX11\b|\bLinux\b|\bCrOS\b/i.test(ua)) return 'desktop'
  if (os !== null || browser !== null) return 'other'
  return null
}

/**
 * 解析客户端自报的 User-Agent，只输出契约封闭枚举与可识别版本。
 * 缺失、空白、控制字符、超长或无法识别时全部降级为 null；不保存或回显原始 UA，
 * 不调用任何外部查询，也不根据 UA 之外的信号推断设备。
 */
export function parseOperationLogUserAgent(
  userAgent: string | undefined,
): OperationLogDeviceFields {
  if (
    userAgent === undefined ||
    userAgent.length > OPERATION_LOG_USER_AGENT_MAX_LENGTH ||
    hasControlCharacter(userAgent)
  )
    return emptyDeviceFields()
  const ua = userAgent.trim()
  if (ua.length === 0) return emptyDeviceFields()
  if (BOT_PATTERN.test(ua)) return { ...emptyDeviceFields(), device_type: 'bot' }
  const { browser, browser_version } = resolveBrowser(ua)
  const { os, os_version } = resolveOs(ua)
  return {
    device_type: resolveDeviceType(ua, os, browser),
    browser,
    browser_version,
    os,
    os_version,
  }
}

/**
 * 请求级来源采集器：每次调用只返回普通字段快照，不在实例或模块中保存请求/身份状态，
 * 并发请求互不影响。IP 只来自平台注入的可信适配器（Node/Docker `nodeAppOptions`
 * 或 Worker `CF-Connecting-IP`），不直接读取任何转发头。
 */
export interface OperationLogClientCollector {
  /** 从当前请求提取来源 IP 与设备信息；平台适配器异常只降级为空，不抛出。 */
  fromRequest(c: Context): OperationLogClientFields
  /** 使用已由平台适配器解析的可信地址（如已用于登录限速），避免重复调用适配器。 */
  fromTrustedAddress(c: Context, address: string | undefined): OperationLogClientFields
}

export function createOperationLogClientCollector(
  clientIdentity?: (c: Context) => string | undefined,
): OperationLogClientCollector {
  const fields = (c: Context, address: string | undefined): OperationLogClientFields => ({
    client_ip: parseOperationLogClientIp(address),
    ...parseOperationLogUserAgent(c.req.header('user-agent')),
  })
  return {
    fromRequest(c) {
      let address: string | undefined
      try {
        address = clientIdentity?.(c)
      } catch {
        // 取不到可信来源只影响 client_ip，事件仍按其余字段记录，不得影响业务。
        address = undefined
      }
      return fields(c, address)
    },
    fromTrustedAddress(c, address) {
      return fields(c, address)
    },
  }
}
