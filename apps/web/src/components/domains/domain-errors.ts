import { ApiError } from '@/api/client'
import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'
import type { DomainLinkGroup } from './domain-form'

/** 域名专属的错误码文案；其余错误码沿用全局文案表。 */
export const DOMAIN_ERROR_TEXT: Record<string, string> = {
  duplicate_name: '该域名已存在',
  invalid_input: '输入无效，请检查域名与日期格式',
}

/** 域名表单四个关联字段的请求体 path；400 `details` 的 `path` 按此识别。 */
export type DomainLinkFieldPath =
  'registrar_site_id' | 'registrar_account_id' | 'dns_site_id' | 'dns_account_id'

const DOMAIN_LINK_FIELD_PATHS: readonly DomainLinkFieldPath[] = [
  'registrar_site_id',
  'registrar_account_id',
  'dns_site_id',
  'dns_account_id',
]

function isLinkFieldPath(path: string): path is DomainLinkFieldPath {
  return DOMAIN_LINK_FIELD_PATHS.some((candidate) => candidate === path)
}

/**
 * 保存失败的分流结果：`details` 里 `path` 是四个关联字段之一的条目按字段归位
 * （每组最多一条，先到先得）交给 `link`，整体 `message` 清空；一个下拉都指不到时
 * `link` 为空，`message` 沿用现有的整体文案规则。
 */
export function splitDomainSaveError(
  error: unknown,
  fallbackPrefix: string,
): { link: Partial<Record<DomainLinkFieldPath, string>>; message: string | null } {
  const link: Partial<Record<DomainLinkFieldPath, string>> = {}
  if (error instanceof ApiError && error.details) {
    for (const { path, message } of error.details) {
      if (isLinkFieldPath(path) && link[path] === undefined) link[path] = message
    }
  }
  if (Object.keys(link).length > 0) return { link, message: null }
  return { link: {}, message: describeDomainError(error, fallbackPrefix) }
}

/**
 * 用户改了某一组的站点或账号后，清掉该组两条关联字段的 400 文案（旧文案不再指向
 * 当前选择），另一组的文案保持不动；没有可清的文案时原样返回同一引用，避免多余
 * 的状态更新。
 */
export function withoutGroupLinkErrors(
  prev: Partial<Record<DomainLinkFieldPath, string>>,
  group: DomainLinkGroup,
): Partial<Record<DomainLinkFieldPath, string>> {
  const paths: readonly DomainLinkFieldPath[] =
    group === 'registrar'
      ? ['registrar_site_id', 'registrar_account_id']
      : ['dns_site_id', 'dns_account_id']
  if (paths.every((path) => prev[path] === undefined)) return prev
  const rest = { ...prev }
  for (const path of paths) delete rest[path]
  return rest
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
