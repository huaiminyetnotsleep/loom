import {
  isHttpUrl,
  SITE_CATEGORY_MAX_LENGTH,
  SITE_NAME_MAX_LENGTH,
  SITE_NOTES_MAX_LENGTH,
  SITE_URL_MAX_LENGTH,
} from '@loom/contracts/sites'
import type { CreateSiteInput, SiteRow } from '@/api'

/** 表单字段的五个文本值；均为输入框原始值（不去空格）。 */
export interface SiteFormValues {
  name: string
  url: string
  category: string
  iconUrl: string
  notes: string
}

/** 表单字段名；用于把错误文案对应到具体输入框。 */
export type SiteFormField = keyof SiteFormValues

/** 校验错误：字段名到错误文案；空对象表示全部通过。 */
export type SiteFormErrors = Partial<Record<SiteFormField, string>>

/** 表单初始值：编辑取站点当前值（null 显示为空字符串）；新建全空。 */
export function initialFormValues(site?: SiteRow | null): SiteFormValues {
  return {
    name: site?.name ?? '',
    url: site?.url ?? '',
    category: site?.category ?? '',
    iconUrl: site?.icon_url ?? '',
    notes: site?.notes ?? '',
  }
}

/** 表单校验：返回每个字段的错误文案；长度与格式规则与后端契约一致。 */
export function validateSiteForm(values: SiteFormValues): SiteFormErrors {
  const errors: SiteFormErrors = {}

  const name = values.name.trim()
  if (name.length === 0) errors.name = '请输入站点名称'
  else if (name.length > SITE_NAME_MAX_LENGTH)
    errors.name = `站点名称最多 ${SITE_NAME_MAX_LENGTH} 个字符`

  const url = values.url.trim()
  if (url.length === 0) errors.url = '请输入网站地址'
  else if (url.length > SITE_URL_MAX_LENGTH)
    errors.url = `网站地址最多 ${SITE_URL_MAX_LENGTH} 个字符`
  else if (!isHttpUrl(url)) errors.url = '网站地址必须是 http:// 或 https:// 开头的完整网址'

  if (values.category.trim().length > SITE_CATEGORY_MAX_LENGTH)
    errors.category = `分类最多 ${SITE_CATEGORY_MAX_LENGTH} 个字符`

  const iconUrl = values.iconUrl.trim()
  if (iconUrl.length > 0) {
    if (iconUrl.length > SITE_URL_MAX_LENGTH)
      errors.iconUrl = `图标地址最多 ${SITE_URL_MAX_LENGTH} 个字符`
    else if (!isHttpUrl(iconUrl))
      errors.iconUrl = '图标地址必须是 http:// 或 https:// 开头的完整网址'
  }

  if (values.notes.length > SITE_NOTES_MAX_LENGTH)
    errors.notes = `备注最多 ${SITE_NOTES_MAX_LENGTH} 个字符`

  return errors
}

/** 表单值转新建请求体：五个字段都去首尾空格；分类、图标地址、备注为空时传 null。 */
export function toSiteInput(values: SiteFormValues): CreateSiteInput {
  const trimmed = (value: string) => value.trim()
  const nullable = (value: string) => {
    const result = trimmed(value)
    return result.length > 0 ? result : null
  }
  return {
    name: trimmed(values.name),
    url: trimmed(values.url),
    category: nullable(values.category),
    icon_url: nullable(values.iconUrl),
    notes: nullable(values.notes),
  }
}

/** 编辑时站点文本字段是否相对当前记录发生了变化（按规范化后的提交值比较）。 */
export function siteFieldsChanged(values: SiteFormValues, site: SiteRow): boolean {
  const input = toSiteInput(values)
  return (
    input.name !== site.name ||
    input.url !== site.url ||
    input.category !== site.category ||
    input.icon_url !== site.icon_url ||
    input.notes !== site.notes
  )
}
