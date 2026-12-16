import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'

/** 域名专属的错误码文案；其余错误码沿用全局文案表。 */
export const DOMAIN_ERROR_TEXT: Record<string, string> = {
  duplicate_name: '该域名已存在',
  invalid_input: '输入无效，请检查域名与日期格式',
}

/**
 * 批量删除的错误码覆盖：冲突表示勾选快照已过期（记录被删除或改名），整批未被
 * 删除，确认框收到错误时已自动失效域名列表缓存让列表回到当前数据，因此不再
 * 引导「刷新页面」——重开同一批勾选只会再次冲突，改为引导取消当前勾选后重新
 * 选择（与站点批量删除同一语义；域名没有网址字段，文案里不提）。invalid_input
 * 是删除列表本身无效，不沿用表单文案。
 */
const BATCH_DELETE_ERROR_TEXT: Record<string, string> = {
  batch_conflict:
    '选中域名的信息已变化（可能已被删除或改名），列表已刷新，请取消当前勾选后重新选择。',
  invalid_input: '删除列表无效，请刷新后重试',
}

/** 把域名接口的错误转成用户可读文案；未命中的错误码回退到带错误码的前缀文案。 */
export function describeDomainError(error: unknown, fallbackPrefix: string): string {
  return describeApiError(error, { ...API_ERROR_TEXT, ...DOMAIN_ERROR_TEXT }, fallbackPrefix)
}

/** 把批量删除接口的错误转成用户可读文案；与域名模块共用其余文案。 */
export function describeDomainBatchDeleteError(error: unknown): string {
  return describeApiError(
    error,
    { ...API_ERROR_TEXT, ...DOMAIN_ERROR_TEXT, ...BATCH_DELETE_ERROR_TEXT },
    '批量删除失败',
  )
}
