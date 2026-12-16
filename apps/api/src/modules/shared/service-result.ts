/** 服务层校验问题：字段路径与文案。 */
export interface ServiceIssues {
  path: string
  message: string
}

/** 服务层统一结果：成功带值，失败带错误码与可选校验明细。 */
export type ServiceResult<T, E extends string> =
  { ok: true; value: T } | { ok: false; error: E; issues?: ServiceIssues[] }

/** 解析正整数 ID；非正整数返回 null。 */
export const parseId = (raw: string): number | null => {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

/** 数组内出现重复 id。 */
export const hasDuplicateIds = (ids: readonly number[]) => new Set(ids).size !== ids.length

/** 把 Zod 错误整理成稳定的 `{ path, message }` 明细。 */
export const zodIssues = (error: {
  issues: readonly { path: PropertyKey[]; message: string }[]
}): ServiceIssues[] =>
  error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))
