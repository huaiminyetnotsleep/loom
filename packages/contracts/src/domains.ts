import { z } from 'zod'

/** 前后端共享的域名契约；服务端使用这些 schema 重新校验输入。 */

/** 规范化后的 ASCII 域名格式：至少两段，每段不能以连字符开头或结尾。 */
export const DOMAIN_NAME_PATTERN =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/

/** 去除首尾空格、转小写后校验域名格式和长度。 */
const nameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().min(1).max(253).regex(DOMAIN_NAME_PATTERN, '域名格式无效'))

/** 接受真实存在的 YYYY-MM-DD 日期，不接受仅格式正确的无效日期。 */
const expiresOnSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '到期日期必须是 YYYY-MM-DD')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, '到期日期不存在')

/** 创建时备注最多 2,000 字符；未提供或为 null 时归一化为 null。 */
const notesSchema = z
  .string()
  .max(2000)
  .nullish()
  .transform((value) => value ?? null)

/** 创建域名的请求体。 */
export const domainCreateSchema = z.object({
  name: nameSchema,
  expires_on: expiresOnSchema,
  notes: notesSchema,
})

/** 域名部分更新请求体，至少需要提供一个受支持的字段。 */
export const domainPatchSchema = z
  .object({
    name: nameSchema.optional(),
    expires_on: expiresOnSchema.optional(),
    notes: notesSchema.optional(),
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
  sort: domainListSortSchema.default('id'),
  order: domainListOrderSchema.default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

/** 校验后的列表查询参数。 */
export type DomainListQuery = z.infer<typeof domainListQuerySchema>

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
