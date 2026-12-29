import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from 'hono'
import type { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { OPERATION_LOG_DAY_MS } from '@loom/contracts/operation-logs'
import { applyMigrations } from '@loom/database/node-migrations'
import type { Database } from '@loom/database/domains'
import type { AppOptions } from '../app.js'
import { sqliteDatabase } from './adapters.js'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')

/** 仅在文件不存在时跳过，已有环境变量优先。 */
export function loadDotEnv(path: string | URL): string[] {
  const previous = new Set(Object.keys(process.env))
  try {
    process.loadEnvFile(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
  return Object.keys(process.env).filter((key) => !previous.has(key))
}

/** 读取目录下按名称排序的单语句迁移文件；目录可以是路径或 file: URL。 */
function readMigrations(directory: string | URL) {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({
      name,
      sql:
        typeof directory === 'string'
          ? readFileSync(join(directory, name), 'utf8')
          : readFileSync(new URL(name, directory), 'utf8'),
    }))
}

/** 打开 SQLite 数据库、执行迁移，并返回共享仓储使用的 `Database`。 */
export function openSqliteDatabase(options: {
  dbPath: string
  migrationsDir: string | URL
  /** 首次启动时自动创建数据库文件所在目录（本地开发）。 */
  ensureDir?: boolean
}): Database {
  if (options.ensureDir) mkdirSync(dirname(options.dbPath), { recursive: true })
  const sqlite = new DatabaseSync(options.dbPath)
  sqlite.exec('PRAGMA foreign_keys = ON')
  applyMigrations(sqlite, readMigrations(options.migrationsDir))
  return sqliteDatabase(sqlite)
}

/**
 * 解析 LOOM_TRUST_PROXY：'1' 开启，其余（含未设置）关闭；未知值告警后按关闭处理。
 * 应用无法可靠地自动判断前面是否有反向代理，因此交由部署方声明。
 */
export function parseTrustProxy(value: string | undefined): boolean {
  if (value === '1') return true
  if (value === undefined || value === '' || value === '0') return false
  console.warn(`忽略无效的 LOOM_TRUST_PROXY 值 ${JSON.stringify(value)}，按关闭处理`)
  return false
}

/** 请求本身是 HTTPS，或代理在 X-Forwarded-Proto 中声明外部为 HTTPS。 */
export function isSecureRequest(c: Context): boolean {
  if (c.req.url.startsWith('https:')) return true
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim()
  return proto === 'https'
}

/** 取 X-Forwarded-For 的最后一项；由可信代理追加，是唯一可信的访客地址。 */
export function lastForwardedFor(c: Context): string | undefined {
  const header = c.req.header('x-forwarded-for')
  if (!header) return undefined
  return header.split(',').at(-1)?.trim() || undefined
}

const TRUST_PROXY_HINT = [
  '检测到 X-Forwarded-For 请求头，但 LOOM_TRUST_PROXY 未开启：所有登录将共用同一限速来源。',
  '确认部署在可信反向代理之后后，请设置 LOOM_TRUST_PROXY=1。',
].join('')

/** Node 平台适配：按请求自动判断 Cookie 安全标志，按代理开关选择可信来源。 */
export function nodeAppOptions(
  env: { LOOM_TRUST_PROXY?: string; LOOM_SECURE_COOKIES?: string } = process.env,
): Pick<AppOptions, 'secureCookies' | 'clientIdentity'> {
  if (env.LOOM_SECURE_COOKIES !== undefined)
    console.warn('LOOM_SECURE_COOKIES 已废弃：Secure Cookie 现按请求自动判断，无需配置')
  const trustProxy = parseTrustProxy(env.LOOM_TRUST_PROXY)
  let hintPrinted = false
  return {
    secureCookies: isSecureRequest,
    clientIdentity: (c) => {
      if (trustProxy) return lastForwardedFor(c)
      if (c.req.header('x-forwarded-for') && !hintPrinted) {
        hintPrinted = true
        console.warn(TRUST_PROXY_HINT)
      }
      return getConnInfo(c).remote.address
    },
  }
}

/** Node/Docker 过期清理间隔：每 24 小时一次（启动时另立即执行一次）。 */
export const OPERATION_LOG_CLEANUP_INTERVAL_MS = OPERATION_LOG_DAY_MS

/** 只需要 `run` 的清理控制器形状，便于平台层测试替换。 */
export interface CleanupRunner {
  run(): Promise<unknown>
}

export interface OperationLogCleanupScheduleOptions {
  intervalMs?: number
  /** 每轮清理结束后执行（如清理 30 天前的通知记录）；抛错或拒绝都被忽略。 */
  afterRun?: () => Promise<unknown> | unknown
}

/**
 * Node/Docker 启动后清理调度：立即执行一次，此后每 24 小时一次。
 * 定时器调用 `unref()`，不阻止进程退出；返回停止函数（测试或关闭时使用）。
 * 清理控制器自身捕获并告警失败，这里也吞掉意外拒绝，不影响服务运行；
 * 配置了 `afterRun` 时在每轮清理结束后继续执行它（两项互不影响）。
 */
export function startOperationLogCleanup(
  cleanup: CleanupRunner,
  options: OperationLogCleanupScheduleOptions = {},
): () => void {
  const runAfter = () => {
    if (!options.afterRun) return
    try {
      void Promise.resolve(options.afterRun()).catch(() => undefined)
    } catch {
      // 附加清理失败不得影响 Node 服务运行
    }
  }
  const tick = () => {
    try {
      void Promise.resolve(cleanup.run())
        .catch(() => undefined)
        .then(runAfter)
    } catch {
      // 清理不得影响 Node 服务运行
      runAfter()
    }
  }
  tick()
  const timer = setInterval(tick, options.intervalMs ?? OPERATION_LOG_CLEANUP_INTERVAL_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** Node/Docker 通知定时流程间隔：每 1 小时一次，对齐到 UTC 整点（每小时 00 分）。 */
export const NOTIFICATION_TICK_INTERVAL_MS = 60 * 60 * 1000

export type NotificationTickRunner = () => Promise<unknown> | unknown

export interface NotificationTickScheduleOptions {
  now?: () => Date
  /** 到点时以计划整点调用（用于记录 TaskLog planned_at）；缺省调用无参 tick()。 */
  onDue?: (plannedAt: Date) => Promise<unknown> | unknown
}

/**
 * Node/Docker 通知定时调度：对齐到下一个 UTC 整点执行第一次，此后每小时整点一次；
 * 启动时不立刻执行（到期扫描不能在任意时刻补跑，只能靠固定节拍加扫描函数自身判断）。
 * 每次回调都先核对实际时钟是否已到本次计划的目标整点：提前唤醒不执行扫描，只按当前时钟
 * 重新对齐下一次；晚到则执行一趟并按当时时钟重新计算下一个整点，时钟漂移或回拨不会累积偏移，
 * 也不会因为提前触发而重复执行。时钟无效时按一个完整间隔重排，不忙等、不执行扫描。
 * 传给业务扫描的仍是实际触发时刻（不把计划目标时间当作业务 now）。定时器调用 `unref()`，
 * 不阻止进程退出；每趟的同步抛错与异步拒绝都被接住，不影响服务运行；返回停止函数，
 * 停止后清除尚未触发的定时器。
 */
export function startNotificationTick(
  tick: NotificationTickRunner,
  options: NotificationTickScheduleOptions = {},
): () => void {
  const now = options.now ?? (() => new Date())
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let scheduledForMs: number | undefined

  const runSafely = (plannedMs: number) => {
    try {
      const task = options.onDue ? options.onDue(new Date(plannedMs)) : tick()
      void Promise.resolve(task).catch(() => undefined)
    } catch {
      // 定时流程失败不得影响 Node 服务运行
    }
  }

  const scheduleNext = () => {
    if (stopped) return
    const currentMs = now().getTime()
    const nextTickMs = Number.isFinite(currentMs)
      ? (Math.floor(currentMs / NOTIFICATION_TICK_INTERVAL_MS) + 1) * NOTIFICATION_TICK_INTERVAL_MS
      : undefined
    const delay =
      nextTickMs !== undefined && Number.isFinite(nextTickMs - currentMs)
        ? nextTickMs - currentMs
        : NOTIFICATION_TICK_INTERVAL_MS
    scheduledForMs = nextTickMs
    timer = setTimeout(() => {
      if (stopped) return
      timer = undefined
      const actualMs = now().getTime()
      const targetMs = scheduledForMs
      scheduledForMs = undefined
      const due = targetMs !== undefined && Number.isFinite(actualMs) && actualMs >= targetMs
      if (!due) {
        // 提前唤醒、时钟回拨或计划时时钟无效：本次不执行扫描，按当前时钟安全重排。
        scheduleNext()
        return
      }
      runSafely(targetMs)
      scheduleNext()
    }, delay)
    timer.unref?.()
  }

  scheduleNext()
  return () => {
    stopped = true
    scheduledForMs = undefined
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }
}

/** 启动 Node HTTP 服务；传入 `staticRoot` 时同时托管 SPA 静态资源。 */
export function serveNode(app: Hono, options: { port: number; staticRoot?: string }) {
  if (options.staticRoot) {
    app.get(
      '/*',
      serveStatic({
        root: options.staticRoot,
        rewriteRequestPath: (path) => (path === '/' ? '/index.html' : path),
      }),
    )
    app.get('/*', serveStatic({ path: join(options.staticRoot, 'index.html') }))
  }
  serve({ fetch: app.fetch, port: options.port }, (info) => {
    console.log(`API listening on http://localhost:${info.port}`)
  })
}
