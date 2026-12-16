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

/**
 * 批量删除的错误码覆盖：冲突表示勾选快照已过期（记录被删除、改名或修改网址），
 * 整批未被删除，确认框收到错误时已自动失效站点列表缓存让表格回到当前数据，
 * 因此不再引导「刷新页面」——重开同一批勾选只会再次冲突，改为引导取消当前
 * 勾选后重新选择。invalid_input 是删除列表本身无效；batch_too_large 是整批
 * 快照超过服务端单请求字节预算（D1 单字符串上限的保守兜底），减少数量可重试。
 */
const BATCH_DELETE_ERROR_TEXT: Record<string, string> = {
  batch_conflict:
    '选中站点的信息已变化（可能已被删除、改名或修改网址），列表已刷新，请取消当前勾选后重新选择。',
  invalid_input: '删除列表无效，请刷新后重试',
  batch_too_large: '本次勾选的站点过多，请减少勾选数量后重试',
}

/** 把站点接口的错误转成用户可读文案；未命中的错误码回退到带错误码的前缀文案。 */
export function describeSiteError(error: unknown, fallbackPrefix: string): string {
  return describeApiError(error, { ...API_ERROR_TEXT, ...SITE_ERROR_TEXT }, fallbackPrefix)
}

/** 把批量删除接口的错误转成用户可读文案；与站点模块共用其余文案。 */
export function describeSiteBatchDeleteError(error: unknown): string {
  return describeApiError(
    error,
    { ...API_ERROR_TEXT, ...SITE_ERROR_TEXT, ...BATCH_DELETE_ERROR_TEXT },
    '批量删除失败',
  )
}

/** 把常用站点排序接口的错误转成用户可读文案；与站点表单共用其余文案。 */
export function describeFavoriteOrderError(error: unknown): string {
  return describeApiError(
    error,
    { ...API_ERROR_TEXT, ...SITE_ERROR_TEXT, ...FAVORITE_ORDER_ERROR_TEXT },
    '保存常用站点顺序失败',
  )
}
