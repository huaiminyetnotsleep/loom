import { z } from 'zod'
import { normalizeTags, tagQuerySchema, tagsSchema as makeTagsSchema } from './tags.js'

export {
  asciiLowerTag,
  TAG_NAME_MAX_LENGTH,
  TAGS_PER_RECORD_MAX as TAGS_PER_DOMAIN_MAX,
} from './tags.js'

/** 前后端共享的域名契约；服务端使用这些 schema 重新校验输入。 */

/** 域名的最大字符数（规范化前，与站点名称等常见域名上限一致）。 */
export const DOMAIN_NAME_MAX_LENGTH = 253

/** 规范化后的 ASCII 域名格式：至少两段，每段不能以连字符开头或结尾。 */
export const DOMAIN_NAME_PATTERN =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/

/** 去除首尾空格、转小写后校验域名格式和长度。 */
const nameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().min(1).max(DOMAIN_NAME_MAX_LENGTH).regex(DOMAIN_NAME_PATTERN, '域名格式无效'))

/** 接受真实存在的 YYYY-MM-DD 日期；错误文案带上字段名，便于定位问题字段。 */
const isoDateSchema = (label: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label}必须是 YYYY-MM-DD`)
    .refine((value) => {
      const parsed = new Date(`${value}T00:00:00Z`)
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    }, `${label}不存在`)

const expiresOnSchema = isoDateSchema('到期日期')

/** 注册日期可选：缺省或 null 都保存为 null（与备注同一约定）。 */
const registeredOnSchema = isoDateSchema('注册日期')
  .nullish()
  .transform((value) => value ?? null)

/** 创建时备注最多 2,000 字符；未提供或为 null 时归一化为 null。 */
const notesSchema = z
  .string()
  .max(2000)
  .nullish()
  .transform((value) => value ?? null)

export const normalizeDomainTags = (items: unknown[]) => normalizeTags(items, '域名')
const tagsSchema = makeTagsSchema('域名')

/** 创建域名的请求体；tags 缺省按空列表保存，registered_on 缺省保存为 null。 */
export const domainCreateSchema = z.object({
  name: nameSchema,
  expires_on: expiresOnSchema,
  notes: notesSchema,
  tags: tagsSchema.optional(),
  registered_on: registeredOnSchema.optional(),
})

/** 域名部分更新请求体，至少需要提供一个受支持的字段。 */
export const domainPatchSchema = z
  .object({
    name: nameSchema.optional(),
    expires_on: expiresOnSchema.optional(),
    notes: notesSchema.optional(),
    tags: tagsSchema.optional(),
    registered_on: registeredOnSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, '至少提供一个字段')

/** 创建域名校验后的输入类型。 */
export type DomainInput = z.infer<typeof domainCreateSchema>

/** 数据库中的域名记录；到期状态不存入该记录。 */
export interface DomainRecord {
  id: number
  name: string
  expires_on: string
  notes: string | null
  /** 已规范化的标签（小写、无首尾空格、去重保序）。 */
  tags: string[]
  /** 注册日期 `YYYY-MM-DD`，可为空；与到期日的先后关系不校验。 */
  registered_on: string | null
}

/** 状态分别表示正常、即将到期和已过期。 */
export const DOMAIN_STATUSES = ['active', 'expiring_soon', 'expired'] as const
export type DomainStatus = (typeof DOMAIN_STATUSES)[number]

/** 距到期日不超过此天数时标记为即将到期。 */
export const EXPIRING_SOON_DAYS = 30

/** 域名列表可用的排序字段；服务端会映射为固定的 SQL 列。 */
export const domainListSortSchema = z.enum(['id', 'name', 'expires_on'])
export type DomainListSort = z.infer<typeof domainListSortSchema>

/** 排序方向。 */
export const domainListOrderSchema = z.enum(['asc', 'desc'])
export type DomainListOrder = z.infer<typeof domainListOrderSchema>

/** 搜索词去除首尾空格后最多 100 个字符；空白输入等同于未提供。 */
const searchQuerySchema = z
  .string()
  .trim()
  .max(100, '搜索词最多 100 个字符')
  .transform((value) => (value.length > 0 ? value : undefined))
  .optional()

/**
 * 域名列表的查询参数契约。来自 HTTP 的查询值均为字符串，
 * 数字字段在这里完成转换与范围校验；缺省值同时作为分页默认值。
 */
export const domainListQuerySchema = z.object({
  status: z.enum(DOMAIN_STATUSES).optional(),
  q: searchQuerySchema,
  tag: tagQuerySchema,
  sort: domainListSortSchema.default('id'),
  order: domainListOrderSchema.default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

/** 校验后的列表查询参数。 */
export type DomainListQuery = z.infer<typeof domainListQuerySchema>

/** 全部标签及使用它们的域名数量；按名称排序。 */
export interface DomainTagsDto {
  tags: { name: string; count: number }[]
}

/** 向客户端返回的域名记录，附带实时推导的状态。 */
export interface DomainDto extends DomainRecord {
  status: DomainStatus
}

/** 域名列表响应：`total` 为筛选后的总数，不受当前分页影响。 */
export interface DomainListDto {
  domains: DomainDto[]
  total: number
  page: number
  pageSize: number
}

/** 返回当前 UTC 日期，格式为 YYYY-MM-DD。 */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

/** 按 UTC 日历日期增减天数并返回 YYYY-MM-DD。 */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${isoDate}`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** 按 UTC 日期推导状态：到期当天尚未过期，30 天边界包含在即将到期内。 */
export function deriveDomainStatus(expiresOn: string, today: string): DomainStatus {
  if (expiresOn < today) return 'expired'
  if (expiresOn <= addDays(today, EXPIRING_SOON_DAYS)) return 'expiring_soon'
  return 'active'
}

/** 将数据库记录转换为带状态的响应对象；默认使用当前 UTC 日期。 */
export function toDomainDto(record: DomainRecord, today: string = todayUtc()): DomainDto {
  return { ...record, status: deriveDomainStatus(record.expires_on, today) }
}

/**
 * 批量删除单条目标：id 加发起删除时的名称快照（勾选记录保存的就是这两项）。
 * 快照按与创建/编辑相同的规则规范化（去空格、小写、域名格式），库里存的名称
 * 本就经过同一规范化，因此正常勾选不会被误判冲突。服务端在删除语句内逐一核对
 * 快照，任何一条记录已不存在或名称已变化时整批不删并返回 409，避免把陈旧勾选
 * 删到已经换主的记录上。
 */
export const domainBatchDeleteItemSchema = z.object({
  id: z.number().int('域名 id 必须是整数').positive('域名 id 必须是正整数'),
  name: nameSchema,
})

/** 批量删除的目标条目。 */
export type DomainBatchDeleteItem = z.infer<typeof domainBatchDeleteItemSchema>

/**
 * 批量删除请求的条目上限（与站点批量删除的 SITE_BATCH_DELETE_MAX_ITEMS 一致，
 * 同为 1,000）。前端勾选超过上限时服务端直接拒绝，不静默截断、也不分批发送——
 * 单次请求保证整批原子。
 */
export const DOMAIN_BATCH_DELETE_MAX_ITEMS = 1000

/** 批量删除请求体：`domainIds` 携带每条目标的 id 与名称快照，不允许重复条目。 */
export const domainBatchDeleteSchema = z.object({
  domainIds: z
    .array(domainBatchDeleteItemSchema)
    .min(1, '删除列表不能为空')
    .max(DOMAIN_BATCH_DELETE_MAX_ITEMS, `一次最多删除 ${DOMAIN_BATCH_DELETE_MAX_ITEMS} 条`),
})

/** 校验后的批量删除输入。 */
export type DomainBatchDeleteInput = z.infer<typeof domainBatchDeleteSchema>

/** 批量删除响应：实际删除的条数（整批原子，要么全部成功要么整批不删）。 */
export interface DomainBatchDeleteResultDto {
  deletedCount: number
}
