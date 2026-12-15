import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'

/** 站点专属的错误码文案；其余错误码沿用全局文案表。 */
export const SITE_ERROR_TEXT: Record<string, string> = {
  duplicate_name: '该站点名称已存在',
  invalid_input: '输入无效，请检查名称和网站地址',
}

/** 排序请求的错误码覆盖：invalid_input 与名称、网址无关，不沿用表单文案。 */
const FAVORITE_ORDER_ERROR_TEXT: Record<string, string> = {
  invalid_input: '排序数据无效，请刷新后重试',
}

/** 把站点接口的错误转成用户可读文案；未命中的错误码回退到带错误码的前缀文案。 */
export function describeSiteError(error: unknown, fallbackPrefix: string): string {
  return describeApiError(error, { ...API_ERROR_TEXT, ...SITE_ERROR_TEXT }, fallbackPrefix)
}

/** 把常用站点排序接口的错误转成用户可读文案；与站点表单共用其余文案。 */
export function describeFavoriteOrderError(error: unknown): string {
  return describeApiError(
    error,
    { ...API_ERROR_TEXT, ...SITE_ERROR_TEXT, ...FAVORITE_ORDER_ERROR_TEXT },
    '保存常用站点顺序失败',
  )
}
