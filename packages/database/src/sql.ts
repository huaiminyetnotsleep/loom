/** SQLite 的 LOWER 只折叠 ASCII；JS 侧保持同一口径，避免非 ASCII 被意外匹配。 */
export const asciiLower = (value: string) =>
  value.replace(/[A-Z]/g, (character) => character.toLowerCase())

/**
 * 多个列上任一包含搜索词的 SQL 条件与参数：用参数化 instr 做字面子串匹配，
 * 搜索词按 ASCII 折叠小写，% _ \ 等字符均按字面匹配；与 operation_log 同一口径，
 * 也避开本地 D1 对较长 LIKE 模式的复杂度限制。列名由仓储用常量传入。
 */
export function literalMatchSql(columns: readonly string[], search: string) {
  const needle = asciiLower(search)
  return {
    condition: `(${columns.map((column) => `instr(LOWER(${column}), ?) > 0`).join(' OR ')})`,
    parameters: columns.map(() => needle),
  }
}

/**
 * 分页列表 SQL：一条语句同时返回当前页与筛选后总数，保证快照一致。
 * 超出最后一页时 page 为空，LEFT JOIN 会留下一行 id 为 NULL 的记录用于携带 total。
 * `table`、`where`、`orderBy`、`selectColumns` 均由仓储用常量拼出，不接收用户输入。
 * `selectColumns` 只控制 filtered 与 page 投影的列，WHERE 仍可引用底层表的其它列
 * （例如大 JSON 列只参与筛选、不进入分页结果与临时结果集）。
 */
export function paginatedSelectSql(
  table: string,
  where: string,
  orderBy: string,
  selectColumns = '*',
): string {
  return `WITH filtered AS (SELECT ${selectColumns} FROM ${table}${where}),
          page AS (SELECT * FROM filtered ORDER BY ${orderBy} LIMIT ? OFFSET ?)
        SELECT page.*, counts.total FROM (SELECT COUNT(*) AS total FROM filtered) AS counts
        LEFT JOIN page ON 1 = 1 ORDER BY ${orderBy}`
}

/** 解析 tags 列；格式损坏的数据直接抛错暴露，不静默降级为空数组。 */
export function parseTags(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.some((tag) => typeof tag !== 'string'))
    throw new Error(`Corrupted tags column: ${raw}`)
  return parsed
}

/** 解析 site_ids 列；必须是安全整数数组，格式损坏的数据直接抛错暴露。 */
export function parseSiteIds(raw: string): number[] {
  const parsed: unknown = JSON.parse(raw)
  if (
    !Array.isArray(parsed) ||
    parsed.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id))
  )
    throw new Error(`Corrupted site_ids column: ${raw}`)
  return parsed
}
