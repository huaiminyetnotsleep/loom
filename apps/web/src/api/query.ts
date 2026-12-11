/**
 * 构造列表查询串：跳过 undefined，字符串去首尾空格后为空也跳过，
 * 其余（数字、布尔值）转成字符串。域名与站点列表共用。
 */
export function buildSearchParams(
  params: Record<string, string | number | boolean | undefined>,
): URLSearchParams {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed) search.set(key, trimmed)
      continue
    }
    search.set(key, String(value))
  }
  return search
}
