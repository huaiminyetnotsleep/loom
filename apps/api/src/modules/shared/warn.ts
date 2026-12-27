/** 输出固定告警；告警输出本身失败也不能掩盖错误或影响调用方。 */
export const warnFixed = (message: string) => {
  try {
    console.warn(message)
  } catch {
    // 告警输出本身失败时忽略
  }
}
