import { z } from 'zod'
import { siteListQuerySchema } from './sites.js'
import { normalizeTags, tagQuerySchema, tagsSchema } from './tags.js'

export {
  asciiLowerTag,
  TAG_NAME_MAX_LENGTH,
  TAGS_PER_RECORD_MAX as TAGS_PER_ACCOUNT_MAX,
} from './tags.js'

export const ACCOUNT_NAME_MAX_LENGTH = 100
export const ACCOUNT_IDENTIFIER_MAX_LENGTH = 254
export const ACCOUNT_EMAIL_MAX_LENGTH = 254
export const ACCOUNT_PASSWORD_LOCATION_MAX_LENGTH = 200
export const ACCOUNT_NOTES_MAX_LENGTH = 500
/** 单个账号最多关联的站点数量。 */
export const ACCOUNT_SITES_MAX = 100

// SQLite 读取可能在 NUL 处截断，UTF-8 编码会替换未配对的代理码。u 模式不会误判合法代理对。
const isSafeText = (value: string) => !value.includes('\0') && !/\p{Surrogate}/u.test(value)
const text = z.string().refine(isSafeText, '文本不能包含空字符或无效的 Unicode 字符')
const tagError = '标签不能包含空字符或无效的 Unicode 字符'

/**
 * 账号 site_ids 规范化：每项必须是正的安全整数；去重并保持首次出现顺序；
 * 去重后最多 `ACCOUNT_SITES_MAX` 个。错误统一返回在数组本身上，不指向具体项。
 */
export function normalizeSiteIds(items: unknown[]): { siteIds: number[]; error: string | null } {
  const siteIds: number[] = []
  for (const item of items) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0)
      return { siteIds, error: '站点编号必须是正整数' }
    if (!siteIds.includes(item)) siteIds.push(item)
  }
  if (siteIds.length > ACCOUNT_SITES_MAX)
    return { siteIds, error: `每个账号最多关联 ${ACCOUNT_SITES_MAX} 个站点` }
  return { siteIds, error: null }
}

const siteIdsSchema = z.array(z.unknown()).transform((items, ctx) => {
  const result = normalizeSiteIds(items)
  if (result.error) {
    ctx.addIssue({ code: 'custom', message: result.error })
    return z.NEVER
  }
  return result.siteIds
})

export function normalizeAccountTags(items: unknown[]) {
  const result = normalizeTags(items, '账号')
  return result.tags.every(isSafeText) ? result : { tags: [], error: tagError }
}

const optionalText = (label: string, max: number) =>
  text
    .trim()
    .max(max, `${label}最多 ${max} 个字符`)
    .nullish()
    .transform((value) => value || null)

const emailSchema = z.email({ error: '邮箱格式无效', abort: true }).refine((email) => {
  const [local, domain] = email.split('@')
  return (
    local.length <= 64 &&
    domain
      .split('.')
      .every((part) => part.length <= 63 && !part.startsWith('-') && !part.endsWith('-'))
  )
}, '邮箱格式无效')

/** 前后端共用的邮箱格式校验：供服务端 schema 与前端表单套用同一规则。 */
export const isAccountEmail = (value: string) => emailSchema.safeParse(value).success

// 外部账号与管理员凭据无关；只允许记录密码库中的位置，不接受密码字段。
const accountFields = z.strictObject({
  name: optionalText('名称', ACCOUNT_NAME_MAX_LENGTH),
  identifier: text
    .trim()
    .min(1, '登录账号不能为空')
    .max(ACCOUNT_IDENTIFIER_MAX_LENGTH, `登录账号最多 ${ACCOUNT_IDENTIFIER_MAX_LENGTH} 个字符`),
  email: optionalText('邮箱', ACCOUNT_EMAIL_MAX_LENGTH).pipe(emailSchema.nullable()),
  tags: tagsSchema('账号').refine((tags) => tags.every(isSafeText), tagError),
  // 不带 site_ids 时按不关联任何站点处理：创建走 schema 默认值 []。
  site_ids: siteIdsSchema,
  password_location: optionalText('密码位置', ACCOUNT_PASSWORD_LOCATION_MAX_LENGTH),
  // 与站点备注相同：保留原始空格和换行，空字符串表示清空。
  notes: text
    .max(ACCOUNT_NOTES_MAX_LENGTH, `备注最多 ${ACCOUNT_NOTES_MAX_LENGTH} 个字符`)
    .nullish()
    .transform((value) => value || null),
  is_active: z.boolean(),
})

// 默认值只用于创建；PATCH 缺省字段不参与写入。
export const accountCreateSchema = accountFields.extend({
  tags: accountFields.shape.tags.default([]),
  site_ids: accountFields.shape.site_ids.default([]),
  is_active: accountFields.shape.is_active.default(true),
})
export const accountPatchSchema = accountFields
  .partial()
  .refine((value) => Object.keys(value).length > 0, '至少提供一个字段')
export type AccountInput = z.infer<typeof accountCreateSchema>
export type AccountPatch = z.infer<typeof accountPatchSchema>

/** 账号上挂的站点引用；`sites` 的顺序始终与 `site_ids` 一致。 */
export interface AccountSiteRef {
  id: number
  name: string
}

/** 库里的账号记录：创建请求体的解析结果（site_ids 缺省时解析为 []）加上 id、时间与站点引用。 */
export interface AccountRecord extends AccountInput {
  id: number
  created_at: string
  updated_at: string
  /** 关联站点的引用列表（按 site_ids 顺序），由服务端按当前站点实时带出。 */
  sites: AccountSiteRef[]
}
export type AccountDto = AccountRecord

export const accountListQuerySchema = siteListQuerySchema
  .pick({ active: true, page: true, pageSize: true })
  .extend({
    q: siteListQuerySchema.shape.q.refine(
      (q) => !q || isSafeText(q),
      '搜索词不能包含空字符或无效的 Unicode 字符',
    ),
    tag: tagQuerySchema.refine((tag) => !tag || isSafeText(tag), tagError),
    // 按站点筛选账号：站点列表查询值是字符串，转为正的安全整数；缺省表示不筛选。
    site: z.coerce
      .number()
      .int('站点筛选必须是正整数')
      .positive('站点筛选必须是正整数')
      .refine(Number.isSafeInteger, '站点筛选超出范围')
      .optional(),
    // 按邮箱筛选账号：去首尾空格后精确匹配（比较在服务端不区分大小写）；
    // 纯空白视为未提供。不校验邮箱格式：筛选值只是普通文本，匹配不上返回空列表。
    email: z
      .string()
      .trim()
      .max(ACCOUNT_EMAIL_MAX_LENGTH, `邮箱筛选最多 ${ACCOUNT_EMAIL_MAX_LENGTH} 个字符`)
      .transform((value) => (value.length > 0 ? value : undefined))
      .optional(),
  })
  .refine(({ page, pageSize }) => Number.isSafeInteger((page - 1) * pageSize), {
    path: ['page'],
    message: '页码超出范围',
  })
export type AccountListQuery = z.infer<typeof accountListQuerySchema>

export interface AccountListDto {
  accounts: AccountDto[]
  total: number
  page: number
  pageSize: number
}

export interface AccountTagsDto {
  tags: { name: string; count: number }[]
}

/** 至少挂了一个账号的站点及数量；按站点名称排序（不区分大小写）。 */
export interface AccountSitesDto {
  sites: { id: number; name: string; count: number }[]
}

/**
 * 出现过的绑定邮箱及账号数量；按邮箱排序（不区分大小写）。大小写不同的同一
 * 邮箱算一个，`email` 取字典序最小的原始写法；没有邮箱的账号不计入。
 */
export interface AccountEmailsDto {
  emails: { email: string; count: number }[]
}
