import { z } from 'zod'

/** 前后端共享的站点契约；服务端使用这些 schema 重新校验输入。 */

/** 站点名称的最大字符数（去首尾空格后）。 */
export const SITE_NAME_MAX_LENGTH = 50

/** 分类的最大字符数（去首尾空格后）；英文大小写保持原样。 */
export const SITE_CATEGORY_MAX_LENGTH = 20

/** 备注的最大字符数（保留原样，不去空格）。 */
export const SITE_NOTES_MAX_LENGTH = 2000

/** 网站地址的最大字符数（去首尾空格后）。 */
export const SITE_URL_MAX_LENGTH = 2000

/** 名称去首尾空格后 1–50 个字符。 */
const nameSchema = z
  .string()
  .trim()
  .min(1, '站点名称不能为空')
  .max(SITE_NAME_MAX_LENGTH, `站点名称最多 ${SITE_NAME_MAX_LENGTH} 个字符`)

/**
 * 网址规则：`http://` 或 `https://` 开头（协议名不区分大小写）、能被 URL 解析器
 * 解析且主机名非空。自托管场景需要记录 localhost、内网 IP、短主机名与中文域名，
 * 因此不限制主机名格式；`http:example.com` 这类缺 `//` 的写法由前缀判断拒绝。
 * 保存的值只去首尾空格，保持用户输入原样（不经过解析器规范化）。
 */
export const isHttpUrl = (value: string) => {
  if (!/^https?:\/\//i.test(value)) return false
  try {
    return new URL(value).hostname.length > 0
  } catch {
    return false
  }
}

/** 网址去首尾空格后按上述规则校验，最多 2,000 个字符。 */
const httpUrlSchema = (label: string) =>
  z
    .string()
    .trim()
    .max(SITE_URL_MAX_LENGTH, `${label}最多 ${SITE_URL_MAX_LENGTH} 个字符`)
    .refine(isHttpUrl, `${label}必须是 http:// 或 https:// 开头的完整网址`)

/** 分类去首尾空格后最多 20 个字符；空字符串和 null 都归一化为 null。 */
const categorySchema = z
  .string()
  .trim()
  .max(SITE_CATEGORY_MAX_LENGTH, `分类最多 ${SITE_CATEGORY_MAX_LENGTH} 个字符`)
  .nullish()
  .transform((value) => (value && value.length > 0 ? value : null))

/**
 * 可选网址：先去首尾空格，空值（缺省、null、空白字符串）归一化为 null，
 * 非空值按网址格式校验。null 表示清空字段，而不是校验失败。
 */
const optionalUrlSchema = (label: string) =>
  z
    .string()
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim()
      return trimmed && trimmed.length > 0 ? trimmed : null
    })
    .pipe(z.union([z.null(), httpUrlSchema(label)]))

/** 备注最多 2,000 字符、不去空格（与域名备注一致）；空字符串和 null 都归一化为 null。 */
const notesSchema = z
  .string()
  .max(SITE_NOTES_MAX_LENGTH, `备注最多 ${SITE_NOTES_MAX_LENGTH} 个字符`)
  .nullish()
  .transform((value) => (value && value.length > 0 ? value : null))

/** 创建站点的请求体；category、icon_url、notes 缺省或空值一律保存为 null。 */
export const siteCreateSchema = z.object({
  name: nameSchema,
  url: httpUrlSchema('网站地址'),
  category: categorySchema,
  icon_url: optionalUrlSchema('图标地址'),
  notes: notesSchema,
})

/**
 * 站点部分更新请求体，至少需要提供一个字段。五个文本字段传 null 表示清空；
 * `url` 不接受 null（网址必填，传 null 算校验失败）；新建不接受 `is_active`，
 * 更新时用它在启用与停用之间切换。
 */
export const sitePatchSchema = z
  .object({
    name: nameSchema.optional(),
    url: httpUrlSchema('网站地址').optional(),
    category: categorySchema.optional(),
    icon_url: optionalUrlSchema('图标地址').optional(),
    notes: notesSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, '至少提供一个字段')

/** 创建站名校验后的输入类型。 */
export type SiteInput = z.infer<typeof siteCreateSchema>

/** 数据库中的站点记录；启用开关以布尔值表示。 */
export interface SiteRecord {
  id: number
  name: string
  url: string
  category: string | null
  icon_url: string | null
  notes: string | null
  is_active: boolean
}

/** 向客户端返回的站点记录，与 `SiteRecord` 相同。 */
export type SiteDto = SiteRecord

/** 搜索词去除首尾空格后最多 100 个字符；空白输入等同于未提供。 */
const searchQuerySchema = z
  .string()
  .trim()
  .max(100, '搜索词最多 100 个字符')
  .transform((value) => (value.length > 0 ? value : undefined))
  .optional()

/** 分类筛选值：去首尾空格、保留英文大小写；纯空白视为未提供，超长返回 400。 */
const categoryQuerySchema = z
  .string()
  .trim()
  .max(SITE_CATEGORY_MAX_LENGTH, `分类筛选最多 ${SITE_CATEGORY_MAX_LENGTH} 个字符`)
  .transform((value) => (value.length > 0 ? value : undefined))
  .optional()

/**
 * 站点列表的查询参数契约。来自 HTTP 的查询值均为字符串，
 * `active` 只接受字符串 `true`/`false` 并转成布尔值；缺省值同时作为分页默认值。
 */
export const siteListQuerySchema = z.object({
  q: searchQuerySchema,
  category: categoryQuerySchema,
  active: z
    .enum(['true', 'false'], '启用筛选只接受 true 或 false')
    .transform((value) => value === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

/** 校验后的列表查询参数。 */
export type SiteListQuery = z.infer<typeof siteListQuerySchema>

/** 站点列表响应：`total` 为筛选后的总数，不受当前分页影响。 */
export interface SiteListDto {
  sites: SiteDto[]
  total: number
  page: number
  pageSize: number
}

/** 全部非空分类及其站点数量；按名称排序。 */
export interface SiteCategoriesDto {
  categories: { name: string; count: number }[]
}

/**
 * 常用站点列表：按收藏顺序稳定排列的站点 id（数据库按 `favorite_position`、`id`
 * 排序）。null（未收藏）不出现；顺序由加入顺序与显式重排共同决定，客户端直接按该顺序展示。
 */
export interface SiteFavoritesDto {
  siteIds: number[]
}

/** 常用站点单个 id：正整数。重复与集合一致性由服务层结合数据库状态判定。 */
const favoriteOrderIdSchema = z.number().int('站点 id 必须是整数').positive('站点 id 必须是正整数')

/**
 * 重排请求单数组的条目上限（`siteIds` 与 `expectedSiteIds` 各自适用）。收藏总数
 * 本身没有上限；前端在收藏超过该上限时直接禁用排序并提示原因，不发注定 400 的
 * 请求。上限只为拒绝异常载荷，不限制正常规模（远超常用站点数量）。
 */
export const SITE_FAVORITE_ORDER_MAX_ITEMS = 1000

/**
 * 常用站点重排请求体：`siteIds` 为完整目标顺序，`expectedSiteIds` 为发起时的
 * 完整原顺序（并发保护）。两者必须是同一集合的重排；数组绑定 JSON 后整批写入，
 * 上限见 `SITE_FAVORITE_ORDER_MAX_ITEMS`。
 */
export const siteFavoriteOrderSchema = z
  .object({
    siteIds: z
      .array(favoriteOrderIdSchema)
      .min(1, '目标顺序不能为空')
      .max(SITE_FAVORITE_ORDER_MAX_ITEMS, `目标顺序最多 ${SITE_FAVORITE_ORDER_MAX_ITEMS} 项`),
    expectedSiteIds: z
      .array(favoriteOrderIdSchema)
      .min(1, '预期原顺序不能为空')
      .max(SITE_FAVORITE_ORDER_MAX_ITEMS, `预期原顺序最多 ${SITE_FAVORITE_ORDER_MAX_ITEMS} 项`),
  })
  .refine((value) => value.siteIds.length === value.expectedSiteIds.length, {
    message: '目标顺序与预期原顺序长度不一致',
    path: ['siteIds'],
  })

/** 校验后的常用站点重排输入。 */
export type SiteFavoriteOrderInput = z.infer<typeof siteFavoriteOrderSchema>
