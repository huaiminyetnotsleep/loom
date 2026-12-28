import { z } from 'zod'
import { normalizeTags, tagQuerySchema, tagsSchema as makeTagsSchema } from './tags.js'
import { addCalendarDays, calendarDayNumber, isValidCalendarDate } from './time-zone.js'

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
    .refine(isValidCalendarDate, `${label}不存在`)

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

/**
 * 域名上的站点或账号关联编号：正的安全整数或 null。创建时缺省与 null 都存
 * null；编辑时以 undefined 区分「未提供」（沿用原值）与显式 null（清空），
 * 因此不做归一化 transform，由服务层按创建与编辑的不同语义合并。
 */
const linkIdSchema = (label: string) =>
  z
    .number()
    .int(`${label}必须是正整数`)
    .positive(`${label}必须是正整数`)
    .refine(Number.isSafeInteger, `${label}超出范围`)
    .nullish()

/**
 * 支持的费用币种（固定十种，不开放自定义）。代码与小数位放在共享契约里，
 * 供服务端校验与前端金额换算/展示共用；中文名与货币符号属于展示层，不在此处。
 */
export const DOMAIN_CURRENCIES = [
  'CNY',
  'USD',
  'HKD',
  'EUR',
  'GBP',
  'SGD',
  'AUD',
  'CAD',
  'TWD',
  'JPY',
] as const

/** 费用币种代码。 */
export type DomainCurrency = (typeof DOMAIN_CURRENCIES)[number]

/** 各币种的小数位；金额按最小货币单位整数存储，展示时按此换算（如 JPY 无小数）。 */
export const DOMAIN_CURRENCY_DECIMALS: Record<DomainCurrency, number> = {
  CNY: 2,
  USD: 2,
  HKD: 2,
  EUR: 2,
  GBP: 2,
  SGD: 2,
  AUD: 2,
  CAD: 2,
  TWD: 2,
  JPY: 0,
}

/** 费用金额上限（最小货币单位整数）；下限为 0。 */
export const DOMAIN_AMOUNT_MAX = 10_000_000_000

/**
 * 购买/续费金额：最小货币单位整数（68.00 存 6800），0 到上限；null 表示未填写。
 * 不用浮点数存储或传输；跨字段的免费与币种搭配规则在服务层按合并后的最终状态判断。
 */
const amountSchema = (label: string) =>
  z
    .number()
    .int(`${label}必须是整数`)
    .min(0, `${label}不能小于 0`)
    .max(DOMAIN_AMOUNT_MAX, `${label}超出范围`)
    .nullable()

/** 费用币种必须是支持的十种之一；null 表示未选择。 */
const currencySchema = z.enum(DOMAIN_CURRENCIES, '不支持的币种').nullable()

export const normalizeDomainTags = (items: unknown[]) => normalizeTags(items, '域名')
const tagsSchema = makeTagsSchema('域名')

/**
 * 创建域名的请求体；tags 缺省按空列表保存，registered_on、四个关联编号与
 * 四个金额/币种字段缺省或 null 都存 null，is_free 缺省存 false。
 */
export const domainCreateSchema = z.object({
  name: nameSchema,
  expires_on: expiresOnSchema,
  notes: notesSchema,
  tags: tagsSchema.optional(),
  registered_on: registeredOnSchema.optional(),
  registrar_site_id: linkIdSchema('注册商站点'),
  registrar_account_id: linkIdSchema('注册商账号'),
  dns_site_id: linkIdSchema('DNS 站点'),
  dns_account_id: linkIdSchema('DNS 账号'),
  is_free: z.boolean().optional(),
  purchase_amount: amountSchema('购买金额').nullish(),
  purchase_currency: currencySchema.nullish(),
  renewal_amount: amountSchema('续费金额').nullish(),
  renewal_currency: currencySchema.nullish(),
})

/**
 * 域名部分更新请求体，至少需要提供一个受支持的字段。金额与币种以 undefined
 * 区分「未提供」（沿用原值）与显式 null（清空）；is_free 只接受布尔值，
 * 缺省表示不改，传 null 按 400 处理（与站点 is_active 同一约定）。
 */
export const domainPatchSchema = z
  .object({
    name: nameSchema.optional(),
    expires_on: expiresOnSchema.optional(),
    notes: notesSchema.optional(),
    tags: tagsSchema.optional(),
    registered_on: registeredOnSchema.optional(),
    registrar_site_id: linkIdSchema('注册商站点'),
    registrar_account_id: linkIdSchema('注册商账号'),
    dns_site_id: linkIdSchema('DNS 站点'),
    dns_account_id: linkIdSchema('DNS 账号'),
    is_free: z.boolean().optional(),
    purchase_amount: amountSchema('购买金额').optional(),
    purchase_currency: currencySchema.optional(),
    renewal_amount: amountSchema('续费金额').optional(),
    renewal_currency: currencySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, '至少提供一个字段')

/** 创建域名校验后的输入类型。 */
export type DomainInput = z.infer<typeof domainCreateSchema>

/**
 * 数据库中的域名记录；到期状态不存入该记录。四个关联列都是可空外键：
 * 注册商与 DNS 各一对（站点、账号），删除被引用的行时自动置空。
 * 费用字段：免费域名金额与币种一律为 null；付费域名金额按最小货币单位整数存，
 * 金额为 null 时对应币种也为 null。
 */
export interface DomainRecord {
  id: number
  name: string
  expires_on: string
  notes: string | null
  /** 已规范化的标签（小写、无首尾空格、去重保序）。 */
  tags: string[]
  /** 注册日期 `YYYY-MM-DD`，可为空；与到期日的先后关系不校验。 */
  registered_on: string | null
  registrar_site_id: number | null
  registrar_account_id: number | null
  dns_site_id: number | null
  dns_account_id: number | null
  /** 是否免费；免费时四个金额/币种字段一律为 null。 */
  is_free: boolean
  /** 购买金额（最小货币单位整数），可为空。 */
  purchase_amount: number | null
  /** 购买币种，可为空；有购买金额时必有值。 */
  purchase_currency: DomainCurrency | null
  /** 续费金额（最小货币单位整数），可为空。 */
  renewal_amount: number | null
  /** 续费币种，可为空；有续费金额时必有值。 */
  renewal_currency: DomainCurrency | null
}

/** 域名上引用的站点概要（id 与名称），未关联时为 null。 */
export interface DomainSiteRef {
  id: number
  name: string
}

/** 域名上引用的账号概要；名称可空，identifier 必有。 */
export interface DomainAccountRef {
  id: number
  name: string | null
  identifier: string
}

/** 域名记录连同两组引用概要；仓储在读取时按外键实时带出，不入库。 */
export type DomainRecordWithRefs = DomainRecord & {
  registrar_site: DomainSiteRef | null
  registrar_account: DomainAccountRef | null
  dns_site: DomainSiteRef | null
  dns_account: DomainAccountRef | null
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
  // 按站点筛选域名：注册商或 DNS 是该站点的域名都算；缺省表示不筛选。
  site: z.coerce
    .number()
    .int('站点筛选必须是正整数')
    .positive('站点筛选必须是正整数')
    .refine(Number.isSafeInteger, '站点筛选超出范围')
    .optional(),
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

/** 至少被一个域名当作注册商或 DNS 的站点及域名数量；按站点名称排序。 */
export interface DomainSitesDto {
  sites: { id: number; name: string; count: number }[]
}

/** 向客户端返回的域名记录，附带实时推导的状态与两组引用概要。 */
export interface DomainDto extends DomainRecordWithRefs {
  status: DomainStatus
}

/**
 * 域名列表响应：`total` 为筛选后的总数，不受当前分页影响。
 * `today` 是本请求筛选、合计与 DTO 状态共用的系统日历日快照（`YYYY-MM-DD`），
 * 空列表也会返回；前端以它作为状态、倒计时与进度的唯一日期基准。
 */
export interface DomainListDto {
  domains: DomainDto[]
  total: number
  page: number
  pageSize: number
  today: string
}

/**
 * 返回当前的 UTC 日期 `YYYY-MM-DD`，仅供不涉及系统时区的工具/旧测试使用。
 * 业务状态、倒计时与筛选必须显式传入系统日历日（由生效时区换算），不存在省略日期的默认路径。
 */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

/** 把 YYYY-MM-DD 解析为 UTC 当日零点的时间戳；格式非法时返回 NaN。 */
export function parseUtcDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

/**
 * 按纯日历日计算到期日相对系统日历日 today 的天数：负数表示已过期。
 * 两个入参都是 `YYYY-MM-DD` 纯日期字符串，必须显式给出 today；
 * 只做整数日历日相减，不做实际小时除以 24，非法日期返回 NaN。
 */
export function daysUntilExpiry(expiresOn: string, today: string): number {
  const expiresDay = calendarDayNumber(expiresOn)
  const todayDay = calendarDayNumber(today)
  if (expiresDay === null || todayDay === null) return Number.NaN
  return expiresDay - todayDay
}

/** 剩余天数的中文到期倒计时文案；负数表示已过期。 */
export function formatExpiryDays(daysLeft: number): string {
  if (daysLeft < 0) return `已过期 ${Math.abs(daysLeft)} 天`
  if (daysLeft === 0) return '今天到期'
  return `还有 ${daysLeft} 天到期`
}

/** 按纯日历日期增减天数并返回 YYYY-MM-DD；支持域名契约可存的 0000–9999 年。 */
export function addDays(isoDate: string, days: number): string {
  try {
    return addCalendarDays(isoDate, days)
  } catch {
    throw new Error(`Invalid date: ${isoDate}`)
  }
}

/** 按系统日历日推导状态：到期当天尚未过期，30 天边界包含在即将到期内。 */
export function deriveDomainStatus(expiresOn: string, today: string): DomainStatus {
  const daysLeft = daysUntilExpiry(expiresOn, today)
  if (Number.isFinite(daysLeft)) {
    if (daysLeft < 0) return 'expired'
    if (daysLeft <= EXPIRING_SOON_DAYS) return 'expiring_soon'
    return 'active'
  }
  return expiresOn < today ? 'expired' : 'active'
}

/** 将数据库记录（连同引用概要）转换为带状态的响应对象；today 必须是与请求同一快照的系统日历日。 */
export function toDomainDto(record: DomainRecordWithRefs, today: string): DomainDto {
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
