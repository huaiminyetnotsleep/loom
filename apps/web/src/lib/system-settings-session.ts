/** 系统设置的共享缓存键：登录后全局统一读取，保存后直接写入服务端返回的规范值。 */
export const systemSettingsQueryKey = ['system-settings'] as const

export interface SystemSettingsRequestSession {
  readonly epoch: number
  readonly isAuthenticated: boolean
}

const UNAUTHENTICATED_SESSION: SystemSettingsRequestSession = { epoch: 0, isAuthenticated: false }
let readSession = (): SystemSettingsRequestSession => UNAUTHENTICATED_SESSION

/**
 * 由认证 store 注册会话状态读取函数，使接口层无需导入认证 store 及其依赖
 * 也能在请求发起和 401 返回时判断所属会话。
 */
export function registerSystemSettingsSessionReader(
  reader: () => SystemSettingsRequestSession,
): void {
  readSession = reader
}

export function readSystemSettingsSession(): SystemSettingsRequestSession {
  return readSession()
}

const activeRequestsByEpoch = new Map<number, Set<() => void>>()

/**
 * 按发起请求时的会话代次登记系统设置请求的取消函数。
 * 会话切换时用于主动中止旧会话遗留的读取与保存，避免它们继续占用资源或影响新会话。
 */
export function registerSystemSettingsRequest(epoch: number, cancel: () => void): () => void {
  let requests = activeRequestsByEpoch.get(epoch)
  if (!requests) {
    requests = new Set()
    activeRequestsByEpoch.set(epoch, requests)
  }
  requests.add(cancel)
  return () => {
    const current = activeRequestsByEpoch.get(epoch)
    if (!current) return
    current.delete(cancel)
    if (current.size === 0) activeRequestsByEpoch.delete(epoch)
  }
}

/** 取消不属于当前会话代次的系统设置请求；当前会话的请求保持不动。 */
export function cancelOtherEpochSystemSettingsRequests(currentEpoch: number): void {
  for (const [epoch, requests] of [...activeRequestsByEpoch]) {
    if (epoch === currentEpoch) continue
    activeRequestsByEpoch.delete(epoch)
    for (const cancel of [...requests]) {
      try {
        cancel()
      } catch {
        // 单个请求取消失败不应阻止其余旧请求清理。
      }
    }
  }
}
