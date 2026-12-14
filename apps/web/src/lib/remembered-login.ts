import { ApiError } from '@/api/client'
import { clearRememberedPassword } from './remembered-password'

export interface RememberedLoginCondition {
  initialized: boolean
  isSetup: boolean
  /** 最近一次认证状态拉取失败：此时无法确定系统是否已完成初始化。 */
  authStateUnavailable: boolean
  isAuthenticated: boolean
  savedPassword: string | null
}

/**
 * 只有在已初始化、会话失效且本地存有密码时才自动登录。
 * 认证状态不可用时按「可能已初始化」处理，避免把用户误导向初始化表单。
 */
export function shouldAttemptRememberedLogin({
  initialized,
  isSetup,
  authStateUnavailable,
  isAuthenticated,
  savedPassword,
}: RememberedLoginCondition): boolean {
  return (
    initialized && (isSetup || authStateUnavailable) && !isAuthenticated && savedPassword !== null
  )
}

export type RememberedLoginResult = { status: 'success' } | { status: 'failed'; message: string }

export type RememberedLoginFn = (password: string, remember?: boolean) => Promise<void>

export interface RememberedLoginFailure {
  message: string
  /** 密码本身已失效：清掉保存值，避免每次打开都拿它重试。 */
  clearPassword: boolean
}

export function describeRememberedLoginFailure(error: unknown): RememberedLoginFailure {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_credentials') {
      return { message: '保存的密码已失效，请重新输入', clearPassword: true }
    }
    if (error.code === 'locked_out') {
      return { message: '登录尝试过多，请稍后再试', clearPassword: false }
    }
  }
  return { message: '自动登录失败，请手动登录', clearPassword: false }
}

/**
 * 只合并「进行中」的请求：StrictMode 重复执行 effect 时不会发出第二次登录，
 * 而失败结束后的下一次页面挂载仍可重新尝试（服务端会话过期后需要它）。
 */
let pending: Promise<RememberedLoginResult> | null = null

export function loginWithRememberedPassword(
  password: string,
  login: RememberedLoginFn,
): Promise<RememberedLoginResult> {
  if (pending) return pending

  const attempt = (async (): Promise<RememberedLoginResult> => {
    try {
      // 显式记住：自动登录成功后密码继续保存，下次会话过期还能恢复。
      await login(password, true)
      return { status: 'success' }
    } catch (error) {
      const failure = describeRememberedLoginFailure(error)
      if (failure.clearPassword) clearRememberedPassword()
      return { status: 'failed', message: failure.message }
    }
  })()

  const chained = attempt.finally(() => {
    if (pending === chained) pending = null
  })
  pending = chained
  return chained
}
