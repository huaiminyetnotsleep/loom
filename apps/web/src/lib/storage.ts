// 所有 localStorage 访问都应经过这里：存储可能被浏览器设置或隐私模式禁用，
// 读写失败时按「无数据」处理，调用方的状态仅保留在内存中。

/** 读取 localStorage 中的字符串；未存储或存储不可用时返回 null。 */
export function readStoredValue(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 写入 localStorage；存储不可用或写入失败时静默忽略。 */
export function writeStoredValue(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 忽略写入失败
  }
}
