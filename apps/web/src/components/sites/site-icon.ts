import { isHttpUrl } from '@loom/contracts/sites'

/**
 * 地址满足网址规则（http/https 开头且能被 URL 解析、主机名非空）时，
 * 返回源站 favicon 地址，否则返回 null。规则与后端契约共用同一个 `isHttpUrl`；
 * `http:example.com` 这类缺 `//` 的写法不会产生请求地址。
 */
export function faviconUrl(siteUrl: string): string | null {
  if (!isHttpUrl(siteUrl)) return null
  // isHttpUrl 为真时 URL 解析必定成功（它内部就是用解析结果判断的）。
  return `${new URL(siteUrl).origin}/favicon.ico`
}

/** 名称去首尾空格后的第一个字符（按字符取，不按编码单元）；ASCII 字母转大写。 */
export function siteInitial(name: string): string {
  const first = [...name.trim()][0] ?? ''
  return first >= 'a' && first <= 'z' ? first.toUpperCase() : first
}

/**
 * 预览用的网站地址：去首尾空格并通过网址规则时返回该值，否则返回空字符串
 * （SiteIcon 没有可用来源时只显示名称首字）。
 */
export function previewSiteUrl(value: string): string {
  const trimmed = value.trim()
  return isHttpUrl(trimmed) ? trimmed : ''
}

/**
 * 预览用的图标地址：去首尾空格、非空且通过网址规则时返回该值，
 * 否则返回 null（SiteIcon 回退到源站 favicon 或名称首字）。
 */
export function previewIconUrl(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length > 0 && isHttpUrl(trimmed) ? trimmed : null
}
