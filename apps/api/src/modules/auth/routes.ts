import { Hono, type Context, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { clearedSessionCookie, readSessionToken, sessionCookie } from '@loom/contracts/auth'
import {
  createOperationLogClientCollector,
  type OperationLogClientCollector,
} from '../operation-logs/client.js'
import type { OperationLogRecordedListener } from '../operation-logs/service.js'
import { createAuthService, type AuthState, type AuthServiceError } from './service.js'

export interface AuthOptions {
  /** HTTPS 或可信代理声明 HTTPS 时为 true；可传入函数按请求判断。 */
  secureCookies: boolean | ((c: Context) => boolean)
  /** 首次初始化所需令牌；来自部署环境，未配置或过短时拒绝初始化。 */
  setupToken?: string
  /** 新密码的 PBKDF2 迭代次数；缺省 310,000，Workers 入口传 100,000（运行时上限）。 */
  passwordIterations?: number
  now?: () => Date
  /** Only a platform adapter may supply a trusted client address. */
  clientIdentity?: (c: Context) => string | undefined
  /** 请求级操作日志客户端采集器；缺省按 clientIdentity 创建，与其它业务模块共用时由 app 传入。 */
  operationLogClient?: OperationLogClientCollector
  /** 操作日志记录成功后的可选回调（通知入队）；不传时行为不变。 */
  onRecorded?: OperationLogRecordedListener
}

/** 认证错误到 HTTP 状态码的统一映射。值需满足 Hono 的状态类型。 */
const errorStatus: Record<AuthServiceError, 400 | 401 | 403 | 409 | 429 | 503> = {
  already_setup: 409,
  invalid_input: 400,
  invalid_setup_token: 403,
  setup_token_unconfigured: 503,
  not_setup: 409,
  locked_out: 429,
  invalid_credentials: 401,
}

export function createAuth(db: Database, options: AuthOptions) {
  const service = createAuthService(db, {
    now: options.now,
    setupToken: options.setupToken,
    passwordIterations: options.passwordIterations,
    onRecorded: options.onRecorded,
  })
  const logClient =
    options.operationLogClient ?? createOperationLogClientCollector(options.clientIdentity)

  // Cookie 安全标志按请求解析；布尔值视为所有请求相同的静态判断。
  const secureOf = (c: Context): boolean =>
    typeof options.secureCookies === 'function' ? options.secureCookies(c) : options.secureCookies

  // 从 Cookie 头读取令牌；HTTP 层不解析业务含义。
  const tokenOf = (c: Context): string | undefined =>
    readSessionToken(c.req.header('cookie')) ?? undefined

  // 每次请求时才提取可信来源；身份提取只能由平台适配层配置。
  const identityOf = (c: Context): string | undefined => options.clientIdentity?.(c)

  const routes = new Hono()

  // 会话状态查询：前端据此决定渲染登录还是首次设置密码。
  routes.get('/api/auth/state', async (c) => {
    return c.json((await service.state(tokenOf(c))) satisfies AuthState)
  })

  // 首次初始化：仅在未设置密码时可用；成功即建立会话，直接进入应用。
  routes.post('/api/auth/setup', async (c) => {
    const body = await c.req.json().catch(() => null)
    const result = await service.setup(body, logClient.fromRequest(c))
    if (!result.ok) return c.json({ error: result.error }, errorStatus[result.error])
    c.header('set-cookie', sessionCookie(result.value.token, result.value.expiresAt, secureOf(c)))
    return c.json({ ok: true }, 201)
  })

  // 登录：先原子预留来源配额，再验证密码并创建会话。
  routes.post('/api/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null)
    const identity = identityOf(c)
    const result = await service.login(body, identity, logClient.fromTrustedAddress(c, identity))
    if (!result.ok) return c.json({ error: result.error }, errorStatus[result.error])
    c.header('set-cookie', sessionCookie(result.value.token, result.value.expiresAt, secureOf(c)))
    return c.json({ ok: true })
  })

  // 登出：删除服务端会话并清除 Cookie；未携带会话时同样返回成功（幂等）。
  routes.post('/api/auth/logout', async (c) => {
    await service.logout(tokenOf(c), logClient.fromRequest(c))
    c.header('set-cookie', clearedSessionCookie(secureOf(c)))
    return c.json({ ok: true })
  })

  // 业务路由统一守卫：Cookie 中的会话令牌经哈希后查库校验。
  const requireAuth: MiddlewareHandler = async (c, next) => {
    if (!(await service.isAuthenticated(tokenOf(c)))) return c.json({ error: 'unauthorized' }, 401)
    await next()
  }

  return { routes, requireAuth }
}
