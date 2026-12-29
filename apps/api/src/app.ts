import { Hono, type Context } from 'hono'
import type { TaskLogRuntime } from '@loom/contracts/task-logs'
import { domains, type Database } from '@loom/database/domains'
import { createAccountRoutes } from './modules/accounts/routes.js'
import { createAuth } from './modules/auth/routes.js'
import { createDomainRoutes } from './modules/domains/routes.js'
import { createNotificationRoutes } from './modules/notifications/routes.js'
import { createOperationLogNotifier } from './modules/notifications/enqueue.js'
import { createPostWriteNotificationDispatch } from './modules/notifications/post-write-dispatch.js'
import { readNotificationSettings } from './modules/notifications/service.js'
import { createOperationLogClientCollector } from './modules/operation-logs/client.js'
import { createOperationLogRoutes } from './modules/operation-logs/routes.js'
import {
  createOperationLogCleanup,
  type OperationLogCleanupController,
} from './modules/operation-logs/service.js'
import { createSiteRoutes } from './modules/sites/routes.js'
import { createSystemSettingsRoutes } from './modules/system-settings/routes.js'
import { createTaskLogRoutes } from './modules/task-logs/routes.js'

export interface AppOptions {
  db: Database
  /** True for HTTPS or a trusted proxy announcing HTTPS; per-request when callable. */
  secureCookies?: boolean | ((c: Context) => boolean)
  /** 首次初始化所需令牌；未配置或过短时拒绝初始化。 */
  setupToken?: string
  /** 新密码的 PBKDF2 迭代次数；缺省 310,000。Workers 运行时上限 100,000，入口需按平台传入。 */
  passwordIterations?: number
  now?: () => Date
  /** 发通知用的 fetch；缺省用全局 fetch（测试可注入假的），不替换应用其它 fetch。 */
  notificationFetch?: typeof fetch
  /** 手动任务日志记录的运行环境；缺省 node，Worker 入口传入 worker。 */
  runtime?: TaskLogRuntime
  clientIdentity?: (c: Context) => string | undefined
  /** 与启动/定时清理共用的过期清理控制器；缺省按本应用实例创建。 */
  operationLogCleanup?: OperationLogCleanupController
  /**
   * 写操作成功后的后台通知派发调度器。缺省在 Workers 上把任务交给 executionCtx.waitUntil，
   * 没有执行上下文时直接运行；测试可注入以接住任务、等待完成再断言。
   */
  scheduleBackgroundTask?: (task: () => Promise<void>, c: Context) => void
}

export function createApp(options: AppOptions) {
  const app = new Hono()
  const { db } = options
  const now = options.now ?? (() => new Date())

  // HTTPS 判断按请求解析；Cookie 标志与来源校验共用同一结论。
  const secureOf = (c: Context): boolean =>
    typeof options.secureCookies === 'function'
      ? options.secureCookies(c)
      : (options.secureCookies ?? true)

  // 浏览器对增删改请求自动携带 Origin（发起请求的网站）。与请求自身的
  // 协议加主机名不一致即为跨站伪造，返回 403；无 Origin 的非浏览器客户端不受影响。
  const MUTATING_METHODS = new Set(['POST', 'PATCH', 'DELETE', 'PUT'])
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin')
    if (origin && MUTATING_METHODS.has(c.req.method)) {
      const expected = `${secureOf(c) ? 'https' : 'http'}://${new URL(c.req.url).host}`
      if (expected !== origin) return c.json({ error: 'origin_mismatch' }, 403)
    }
    await next()
  })

  // 写操作成功后在后台分批派发到期通知（每批最多 10 条、整轮最多 30 条）：
  // 不等待、不改变响应；失败与读取请求不触发。
  app.use(
    '/api/*',
    createPostWriteNotificationDispatch({
      db,
      now,
      fetch: options.notificationFetch,
      scheduleBackgroundTask: options.scheduleBackgroundTask,
    }),
  )

  app.get('/api/health', async (c) => {
    try {
      await domains(db).count()
      return c.json({ status: 'ok', database: 'ok' })
    } catch {
      return c.json({ status: 'error', database: 'error' }, 503)
    }
  })

  // 请求级来源采集器：只读取平台注入的可信来源适配器与当前请求 UA，
  // 不持有跨请求状态；认证与后续业务模块共用同一实例（完全无状态，按调用返回快照）。
  const operationLogClient = createOperationLogClientCollector(options.clientIdentity)
  const onOperationLogRecorded = createOperationLogNotifier(db, {
    now: options.now,
    readSettings: () => readNotificationSettings(db),
  })

  const { routes, requireAuth } = createAuth(db, {
    secureCookies: secureOf,
    setupToken: options.setupToken,
    passwordIterations: options.passwordIterations,
    now: options.now,
    clientIdentity: options.clientIdentity,
    operationLogClient,
    onRecorded: onOperationLogRecorded,
  })
  app.route('/', routes)
  app.route(
    '/',
    createDomainRoutes(db, requireAuth, {
      operationLogClient,
      now: options.now,
      onRecorded: onOperationLogRecorded,
    }),
  )
  app.route(
    '/',
    createSiteRoutes(db, requireAuth, {
      operationLogClient,
      now: options.now,
      onRecorded: onOperationLogRecorded,
    }),
  )
  app.route(
    '/',
    createAccountRoutes(db, requireAuth, {
      operationLogClient,
      now: options.now,
      onRecorded: onOperationLogRecorded,
    }),
  )
  app.route(
    '/',
    createNotificationRoutes(db, requireAuth, {
      now: options.now,
      fetch: options.notificationFetch,
    }),
  )
  app.route(
    '/',
    createOperationLogRoutes(
      db,
      requireAuth,
      options.now,
      options.operationLogCleanup ?? createOperationLogCleanup(db, { now: options.now }),
    ),
  )
  app.route('/', createSystemSettingsRoutes(db, requireAuth, { now: options.now }))
  app.route(
    '/',
    createTaskLogRoutes(db, requireAuth, options.now, {
      runtime: options.runtime,
      fetch: options.notificationFetch,
    }),
  )

  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))
  return app
}
