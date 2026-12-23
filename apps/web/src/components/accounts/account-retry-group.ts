/** 一个可参与整组手动重试的查询目标。 */
export interface AccountRetryTarget {
  /** 查询仍需要展示失败（含无缓存初次失败重试尚未成功）。 */
  failed: boolean
  /** 该项本轮手动重试进行中。 */
  retrying: boolean
  /** 触发该项的手动重试；单项内部负责同步防连点。 */
  retry: () => void
}

export interface AccountRetryGroup {
  /** 仍有失败项且全部都在重试中时整组忙碌并拦截；存在可立即重试的失败项时为 false。 */
  retrying: boolean
  /** 只触发当前失败且未在重试中的项，不触碰已恢复或已在途的项。 */
  retry: () => void
}

/**
 * 由当前错误区域负责的查询集合推导整组重试状态：只要存在失败且未在重试中的项，
 * 就允许再次点击，且点击只发给这些项；所有未恢复项都在重试中才显示整组忙碌。
 */
export function createAccountRetryGroup(targets: readonly AccountRetryTarget[]): AccountRetryGroup {
  const failed = targets.filter((target) => target.failed)
  const retryable = failed.filter((target) => !target.retrying)
  return {
    retrying: failed.length > 0 && retryable.length === 0,
    retry: () => {
      for (const target of retryable) target.retry()
    },
  }
}
