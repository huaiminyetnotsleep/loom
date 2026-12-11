/** SQLite 的 LOWER 只折叠 ASCII；JS 侧保持同一口径，避免非 ASCII 被意外匹配。 */
export const asciiLower = (value: string) =>
  value.replace(/[A-Z]/g, (character) => character.toLowerCase())

/** 转义 LIKE 的通配符与转义符本身，与 SQL 中的 ESCAPE '\' 配合使用。 */
export const escapeLike = (value: string) =>
  value.replace(/[\\%_]/g, (character) => `\\${character}`)
