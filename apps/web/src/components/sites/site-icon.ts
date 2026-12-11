/** 地址能被 URL 解析且协议为 http/https 时，返回源站 favicon 地址，否则返回 null。 */
export function faviconUrl(siteUrl: string): string | null {
  let url: URL
  try {
    url = new URL(siteUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return `${url.origin}/favicon.ico`
}

/** 名称去首尾空格后的第一个字符（按字符取，不按编码单元）；ASCII 字母转大写。 */
export function siteInitial(name: string): string {
  const first = [...name.trim()][0] ?? ''
  return first >= 'a' && first <= 'z' ? first.toUpperCase() : first
}
