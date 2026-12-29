import type { Context, ExecutionContext } from 'hono'
import { applyD1Migrations } from '@loom/database/d1-migrations'
import { createApp, type AppOptions } from './app.js'
import {
  createOperationLogCleanup,
  type OperationLogCleanupController,
} from './modules/operation-logs/service.js'
import {
  plannedAtFromMs,
  runRecordedCleanup,
  runRecordedNotificationTick,
} from './modules/task-logs/automatic.js'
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

/** 每小时 UTC 整点触发通知定时流程的 Cron 表达式（wrangler.jsonc 中登记）。 */
const NOTIFICATION_TICK_CRON = '0 * * * *'
/** 每日 UTC 03:00 触发清理的 Cron 表达式（wrangler.jsonc 中登记）。 */
const DAILY_CLEANUP_CRON = '0 3 * * *'

type ScheduledTask = 'notification' | 'cleanup'

interface ScheduledDispatch {
  task: ScheduledTask
  /** 控制器里的 scheduledTime 仅在为规范 UTC 毫秒时刻时采用，否则为 null。 */
  plannedAt: string | null
}

/**
 * 从 scheduled 事件控制器按白名单识别任务：只认两条登记的真实表达式，其余输入一律返回 undefined
 * （包括拿不到或空值、未知表达式，以及已退役的旧 5 分钟表达式）。
 * 命中时校验 scheduledTime：只有有限的整数毫秒且能往返为契约 UTC 时间时才作为 planned_at。
 */
const scheduledTaskOf = (controller: unknown): ScheduledDispatch | undefined => {
  if (typeof controller !== 'object' || controller === null || !('cron' in controller)) {
    return undefined
  }
  const cron = controller.cron
  let task: ScheduledTask
  if (cron === NOTIFICATION_TICK_CRON) task = 'notification'
  else if (cron === DAILY_CLEANUP_CRON) task = 'cleanup'
  else return undefined
  const scheduledTime = 'scheduledTime' in controller ? controller.scheduledTime : undefined
  return { task, plannedAt: plannedAtFromMs(scheduledTime) }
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
      runtime: 'worker',
    } satisfies AppOptions)
    return app.fetch(request, env, context)
  },

  /**
   * Cron 定时（wrangler.jsonc 内置两条触发）：先按 cron 表达式白名单分流，只认两条真实表达式；
   * 其余输入（缺失、空值、未知表达式及已退役的旧 5 分钟表达式）直接无操作返回，不打开数据库、
   * 不触发迁移、也不登记任何后台任务。命中后才走与 fetch 共用的迁移就绪检查，首次触发早于任何
   * 请求时也能安全建表；迁移失败向上抛出交由平台记录，不当作清理失败吞掉。
   * - 每小时 UTC 整点那条（`0 * * * *`）：只做到期扫描 → 释放卡住的记录 → 派发（上限 20 条）。
   * - 每日那条（`0 3 * * *`）：只做操作日志、30 天前通知记录与 30×24 小时前任务日志清理。
   * 03:00 UTC 两条同时到点时是两个独立事件、按各自的任务分别处理：整点那条只跑通知，
   * 每日那条只做清理，不会重复派发。两类任务各记录一条任务日志；各步骤失败只输出固定告警
   * 并正常返回；本轮固定使用本次事件的 D1 适配器并等待完成。
   */
  async scheduled(controller: unknown, env: WorkerEnv) {
    const dispatch = scheduledTaskOf(controller)
    if (!dispatch) return
    const binding = env.DB
    if (!binding) throw new Error('database_unavailable')
    await ensureMigrated(binding)
    const db = d1Database(binding)
    if (dispatch.task === 'notification') {
      await runRecordedNotificationTick(db, { runtime: 'worker', plannedAt: dispatch.plannedAt })
      return
    }
    await runRecordedCleanup(db, {
      runtime: 'worker',
      triggerSource: 'schedule',
      plannedAt: dispatch.plannedAt,
      operationLogCleanup: cleanupOf(),
    })
  },
}
