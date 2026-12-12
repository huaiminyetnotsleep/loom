import { z } from 'zod'

/** 单个标签的最大字符数（规范化后）。 */
export const TAG_NAME_MAX_LENGTH = 20

/** 每条记录规范化去重后最多保留的标签数量。 */
export const TAGS_PER_RECORD_MAX = 10

/** 标签与搜索保持同一口径：SQLite 的 LOWER 只折叠 ASCII，JS 侧只折叠英文大小写。 */
export const asciiLowerTag = (value: string) =>
  value.replace(/[A-Z]/g, (character) => character.toLowerCase())

/** 标签规范化：去首尾空格并折叠英文大小写。 */
const normalizeTag = (value: string) => asciiLowerTag(value.trim())

/**
 * 标签数组输入：每项规范化后去重并保持首次出现顺序；单个 1–20 字符，
 * 去重后最多 10 个。所有校验错误都挂在数组本身上，`details[].path` 指向 tags。
 */
export function normalizeTags(
  items: unknown[],
  label: string,
): { tags: string[]; error: string | null } {
  const tags: string[] = []
  for (const item of items) {
    if (typeof item !== 'string') return { tags, error: '标签必须是字符串' }
    const tag = normalizeTag(item)
    if (!tag) return { tags, error: '标签不能为空' }
    if (tag.length > TAG_NAME_MAX_LENGTH)
      return { tags, error: `标签最多 ${TAG_NAME_MAX_LENGTH} 个字符` }
    if (!tags.includes(tag)) tags.push(tag)
  }
  if (tags.length > TAGS_PER_RECORD_MAX)
    return { tags, error: `每个${label}最多 ${TAGS_PER_RECORD_MAX} 个标签` }
  return { tags, error: null }
}

export const tagsSchema = (label: string) =>
  z.array(z.unknown()).transform((items, ctx) => {
    const result = normalizeTags(items, label)
    if (result.error) {
      ctx.addIssue({ code: 'custom', message: result.error })
      return z.NEVER
    }
    return result.tags
  })

/**
 * 标签筛选值：规范化规则与标签名一致（去空格、折叠英文大小写），
 * 纯空白视为未提供，超过长度上限返回 400。
 */
export const tagQuerySchema = z
  .string()
  .transform((value, ctx) => {
    const tag = normalizeTag(value)
    if (tag.length > TAG_NAME_MAX_LENGTH) {
      ctx.addIssue({ code: 'custom', message: `标签筛选最多 ${TAG_NAME_MAX_LENGTH} 个字符` })
      return z.NEVER
    }
    return tag.length > 0 ? tag : undefined
  })
  .optional()
