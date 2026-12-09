import { z } from 'zod'
import { auth, type AuthDatabase } from '@loom/database/auth'
import {
  PASSWORD_MIN_LENGTH,
  SETUP_TOKEN_MIN_LENGTH,
  hashPassword,
  newSessionToken,
  sessionExpiresAt,
  sha256Hex,
  timingSafeEqual,
  verifyPassword,
  type AuthState,
} from '@loom/contracts/auth'

export type { AuthState }

const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `密码至少 ${PASSWORD_MIN_LENGTH} 个字符`)
  .max(256)

export const authSetupSchema = z.object({
  setupToken: z.string().min(1).max(256),
  password: passwordSchema,
})
export const authLoginSchema = z.object({ password: z.string().min(1).max(256) })

/** 新会话数据；令牌原文由路由层写入 Cookie，服务层不接触 HTTP。 */
export interface AuthSession {
  token: string
  expiresAt: string
}

export type AuthServiceError =
  | 'already_setup'
  | 'invalid_input'
  | 'invalid_setup_token'
  | 'setup_token_unconfigured'
  | 'not_setup'
  | 'locked_out'
  | 'invalid_credentials'

export type AuthServiceResult<T> = { ok: true; value: T } | { ok: false; error: AuthServiceError }

/**
 * 认证业务服务：初始化、登录、登出与会话校验。
 * `now` 用于限速窗口与过期清理；可信来源由路由层提取后作为 login 参数传入。
 */
export function createAuthService(
  db: AuthDatabase,
  options: { now?: () => Date; setupToken?: string; passwordIterations?: number } = {},
) {
  const repo = auth(db)
  const now = options.now ?? (() => new Date())

  const startSession = async (): Promise<AuthSession> => {
    const token = newSessionToken()
    const expiresAt = sessionExpiresAt(now())
    await repo.createSession(await sha256Hex(token), expiresAt)
    return { token, expiresAt }
  }

  const isAuthenticated = async (token: string | undefined): Promise<boolean> => {
    if (!token) return false
    return repo.findSession(await sha256Hex(token), now().toISOString())
  }

  return {
    /** 会话状态查询：前端据此决定渲染登录还是首次设置密码。 */
    async state(token: string | undefined): Promise<AuthState> {
      const [user, authenticated] = await Promise.all([repo.getUser(), isAuthenticated(token)])
      return { isSetup: user !== null, isAuthenticated: authenticated }
    },

    /** 校验会话令牌；无令牌视为未认证。 */
    isAuthenticated,

    /** 首次初始化：仅在未设置密码时可用；须先通过初始化令牌校验，成功即建立会话。 */
    async setup(body: unknown): Promise<AuthServiceResult<AuthSession>> {
      if (await repo.getUser()) return { ok: false, error: 'already_setup' }
      const expected = options.setupToken
      // 服务端未配置令牌，或配置值过短不可接受：拒绝初始化并说明原因。
      if (!expected || expected.length < SETUP_TOKEN_MIN_LENGTH)
        return { ok: false, error: 'setup_token_unconfigured' }
      // 先校验令牌：缺失、格式不对与不匹配返回同一错误，不泄露具体原因。
      const parsedToken = authSetupSchema.pick({ setupToken: true }).safeParse(body)
      if (!parsedToken.success) return { ok: false, error: 'invalid_setup_token' }
      // 双方各哈希后常数时间比较，避免时序侧信道。
      const matches = timingSafeEqual(
        await sha256Hex(parsedToken.data.setupToken),
        await sha256Hex(expected),
      )
      if (!matches) return { ok: false, error: 'invalid_setup_token' }
      const parsed = authSetupSchema.safeParse(body)
      if (!parsed.success) return { ok: false, error: 'invalid_input' }
      const user = await hashPassword(parsed.data.password, options.passwordIterations)
      await repo.setUser(
        {
          password_salt: user.salt,
          password_hash: user.hash,
          password_iterations: user.iterations,
        },
        now().toISOString(),
      )
      return { ok: true, value: await startSession() }
    },

    /** 登录：先原子预留来源配额，再验证密码并创建会话。 */
    async login(body: unknown, identity?: string): Promise<AuthServiceResult<AuthSession>> {
      const parsed = authLoginSchema.safeParse(body)
      if (!parsed.success) return { ok: false, error: 'invalid_input' }
      const user = await repo.getUser()
      if (!user) return { ok: false, error: 'not_setup' }
      const current = now()
      const source = identity ? await sha256Hex(identity) : 'unknown-source'
      if (!(await repo.consumeLoginAttempt(source, current)))
        return { ok: false, error: 'locked_out' }

      const valid = await verifyPassword(parsed.data.password, {
        salt: user.password_salt,
        hash: user.password_hash,
        iterations: user.password_iterations,
      })
      if (!valid) return { ok: false, error: 'invalid_credentials' }
      const [, session] = await Promise.all([
        repo.deleteExpiredSessions(current.toISOString()),
        startSession(),
      ])
      return { ok: true, value: session }
    },

    /** 登出：删除当前令牌对应会话；无令牌时同样视为成功（幂等）。 */
    async logout(token: string | undefined): Promise<void> {
      if (token) await repo.deleteSession(await sha256Hex(token))
    },

    /** 创建新会话：生成随机令牌、记录哈希并返回原文与到期时间。 */
    startSession,
  }
}
