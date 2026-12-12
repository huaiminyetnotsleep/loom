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

// SQLite 读取可能在 NUL 处截断，UTF-8 编码会替换未配对的代理码。u 模式不会误判合法代理对。
const isSafeText = (value: string) => !value.includes('\0') && !/\p{Surrogate}/u.test(value)
const text = z.string().refine(isSafeText, '文本不能包含空字符或无效的 Unicode 字符')
const tagError = '标签不能包含空字符或无效的 Unicode 字符'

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
  is_active: accountFields.shape.is_active.default(true),
})
export const accountPatchSchema = accountFields
  .partial()
  .refine((value) => Object.keys(value).length > 0, '至少提供一个字段')
export type AccountInput = z.infer<typeof accountCreateSchema>
export type AccountPatch = z.infer<typeof accountPatchSchema>

export interface AccountRecord extends AccountInput {
  id: number
  created_at: string
  updated_at: string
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
