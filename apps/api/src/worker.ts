import type { Context, ExecutionContext } from 'hono'
import { applyD1Migrations } from '@loom/database/d1-migrations'
import { createApp, type AppOptions } from './app.js'
import {
  createOperationLogCleanup,
  type OperationLogCleanupController,
} from './modules/operation-logs/service.js'
import {
  runNotificationRecordCleanup,
  runScheduledNotificationTick,
} from './modules/notifications/scheduled.js'
import { d1Database, type D1Binding } from './platform/adapters.js'
import { D1_MIGRATIONS } from './platform/d1-migrations.generated.js'

interface WorkerEnv {
  DB?: D1Binding
  LOOM_SETUP_TOKEN?: string
}

/**
 * Cloudflare 边缘会覆盖 `CF-Connecting-IP`，可作为登录限速的可信来源。
 * 本地 `wrangler dev` 或非 Cloudflare 运行时缺少该头时返回 undefined，
 * 由服务层落入共享桶；这些环境不应直接暴露到公网。
 */
const clientIdentity = (c: Context): string | undefined =>
  c.req.header('cf-connecting-ip') ?? undefined

/**
 * 每个隔离实例只做一次迁移检查；失败时清除，让下一次请求或定时触发重试。
 */
let migrationReady: Promise<unknown> | undefined

async function ensureMigrated(binding: D1Binding): Promise<void> {
  if (!migrationReady) {
    migrationReady = applyD1Migrations(binding, D1_MIGRATIONS).catch((error) => {
      migrationReady = undefined
      throw error
    })
  }
  await migrationReady
}

/**
 * 同一 isolate 内 fetch 访问兜底与 scheduled 定时清理共用一份控制器，
 * 限频与并发去重状态随 isolate 存续（不会每个请求都重建）。
 * 每轮清理在开始时接收本次事件的 D1 适配器，本轮所有批次固定使用该适配器，
 * 不通过全局变量跨事件转发或持有请求专属 I/O；Worker 只打包共享服务层，
 * 不引入任何 Node 专用模块。
 */
let cleanupController: OperationLogCleanupController | undefined

const cleanupOf = (): OperationLogCleanupController =>
  (cleanupController ??= createOperationLogCleanup())

/** 每 5 分钟触发通知定时流程的 Cron 表达式（wrangler.jsonc 中登记）。 */
const NOTIFICATION_TICK_CRON = '*/5 * * * *'

/** 从 scheduled 事件控制器读取触发的 Cron 表达式；拿不到时按每日清理路径处理。 */
const cronOf = (controller: unknown): string | undefined => {
  if (typeof controller !== 'object' || controller === null || !('cron' in controller))
    return undefined
  return typeof controller.cron === 'string' ? controller.cron : undefined
}

export default {
  async fetch(request: Request, env: WorkerEnv, context: ExecutionContext) {
    const binding = env.DB
    if (!binding) {
      return new Response(JSON.stringify({ error: 'database_unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    try {
      await ensureMigrated(binding)
    } catch (error) {
      // 迁移失败：返回与缺库一致的结构化 503，细节进日志、不进响应。
      console.error('数据库迁移执行失败', error)
      return new Response(JSON.stringify({ error: 'database_migrations_failed' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    const app = createApp({
      db: d1Database(binding),
      operationLogCleanup: cleanupOf(),
      secureCookies: new URL(request.url).protocol === 'https:',
      setupToken: env.LOOM_SETUP_TOKEN,
      // Cloudflare Workers 运行时限制 PBKDF2 迭代次数不超过 100,000（本地 workerd 不强制，
      // 因此该差异只在真实环境暴露）；Node/Docker 无此限制，维持默认 310,000。
      passwordIterations: 100_000,
      clientIdentity,
    } satisfies AppOptions)
    return app.fetch(request, env, context)
  },

  /**
   * Cron 定时（wrangler.jsonc 内置两条触发）：先走与 fetch 共用的迁移就绪检查，
   * 首次触发早于任何请求时也能安全建表；迁移失败向上抛出交由平台记录，不当作清理失败吞掉。
   * - 每 5 分钟那条（Cron 表达式见 wrangler.jsonc）：到期扫描 → 释放卡住的记录 → 派发（上限 20 条）。
   * - 每日那条（`0 3 * * *`，以及缺少或不认识的 cron 信息时）：操作日志过期清理 +
   *   30 天前通知记录清理。
   * 各步骤失败只输出固定告警并正常返回；本轮固定使用本次事件的 D1 适配器并等待完成。
   */
  async scheduled(controller: unknown, env: WorkerEnv) {
    const binding = env.DB
    if (!binding) throw new Error('database_unavailable')
    await ensureMigrated(binding)
    const db = d1Database(binding)
    if (cronOf(controller) === NOTIFICATION_TICK_CRON) {
      await runScheduledNotificationTick(db, new Date())
      return
    }
    await cleanupOf().run(db)
    await runNotificationRecordCleanup(db, new Date())
  },
}
