import { Hono, type Context, type MiddlewareHandler } from 'hono'
import type { ManualNotificationErrorCode, TaskLogRuntime } from '@loom/contracts/task-logs'
import type { Database } from '@loom/database/domains'
import { createFailure } from '../shared/failure.js'
import { createManualNotificationService, type ManualNotificationServiceResult } from './manual.js'
import { createTaskLogService, type TaskLogServiceError } from './service.js'

export interface TaskLogRoutesOptions {
  /** 手动任务日志记录的运行环境；缺省 node，Worker 入口传入 worker。 */
  runtime?: TaskLogRuntime
  /** 发通知用的 fetch；缺省用全局 fetch（测试可注入假的）。 */
  fetch?: typeof fetch
}

const MANUAL_ERROR_STATUS: Record<ManualNotificationErrorCode, 400 | 404 | 409 | 500> = {
  invalid_input: 400,
  channel_not_found: 404,
  channel_disabled: 409,
  confirmation_stale: 409,
  request_conflict: 409,
  request_in_progress: 409,
  not_found: 404,
  settings_corrupted: 500,
  settings_unavailable: 500,
  system_timezone_corrupted: 500,
  system_timezone_unavailable: 500,
  storage_error: 500,
  result_unknown: 500,
}

/** 手动接口响应一律禁缓存（预览内容与执行结果均含敏感信息）。 */
const noStoreJson = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

const manualFailureResponse = (
  result: Extract<ManualNotificationServiceResult<unknown>, { ok: false }>,
) => {
  const body: Record<string, unknown> = { error: result.error }
  if (result.issues) body.details = result.issues
  if (result.existing_task_log_id !== undefined) {
    body.existing_task_log_id = result.existing_task_log_id
  }
  if (result.task_log_id !== undefined) body.task_log_id = result.task_log_id
  return noStoreJson(body, MANUAL_ERROR_STATUS[result.error])
}

/**
 * 任务日志只读路由：提供已认证的列表、详情与手动触发通知（预览 / 执行 / 按请求 ID 查回），
 * 不暴露任何任意外部新增、修改或删除入口；写入只经服务层在服务端进行。
 * 手动预览不写库、不发送；执行先占位再复核发送。读取不触发清理，也不创建任务记录。
 */
export function createTaskLogRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  now?: () => Date,
  options: TaskLogRoutesOptions = {},
) {
  const routes = new Hono()
  // 仅按带通配符的前缀挂一次鉴权：既覆盖列表 /api/task-logs 与详情，
  // 又不会让列表路径命中两条 use 而重复鉴权，也不误匹配相近前缀路径。
  routes.use('/api/task-logs/*', requireAuth)
  const service = createTaskLogService(db, { now })
  const manual = createManualNotificationService(db, {
    now,
    fetch: options.fetch,
    runtime: options.runtime,
  })
  const failure = createFailure<TaskLogServiceError>({
    invalid_input: 400,
    invalid_id: 400,
    not_found: 404,
    storage_error: 500,
    system_timezone_corrupted: 500,
    system_timezone_unavailable: 500,
  })

  // 手动触发：预览（只读、防缓存、无异步副作用）
  const preview = async (c: Context) => {
    const result = await manual.preview(await c.req.json().catch(() => null))
    return result.ok ? noStoreJson(result.value) : manualFailureResponse(result)
  }
  routes.post('/api/task-logs/manual/preview', preview)
  routes.post('/api/task-logs/manual/preview/', preview)

  // 手动触发：执行（校验预览令牌后占位并发送；同一 request_id 原子去重）
  const execute = async (c: Context) => {
    const result = await manual.execute(await c.req.json().catch(() => null))
    return result.ok ? noStoreJson(result.value) : manualFailureResponse(result)
  }
  routes.post('/api/task-logs/manual/execute', execute)
  routes.post('/api/task-logs/manual/execute/', execute)

  // 手动触发：按请求 ID 查回最近 30 天内的任务状态（不返回请求 ID 本身）
  const lookup = async (c: Context) => {
    const result = await manual.lookup(c.req.param('requestId'))
    return result.ok ? noStoreJson(result.value) : manualFailureResponse(result)
  }
  routes.get('/api/task-logs/manual/requests/:requestId', lookup)
  routes.get('/api/task-logs/manual/requests/:requestId/', lookup)

  // 列表：query 由服务层按共享契约校验（时间范围、任务类型 / 触发方式 / 结果组合筛选、分页）。
  routes.get('/api/task-logs', async (c) => {
    const result = await service.list(c.req.query())
    if (!result.ok) return failure(result)
    return c.json(result.value)
  })

  // 详情：仅最近 30×24 小时内的记录，返回完整步骤或手动各渠道结果；窗口外或不存在返回 404。
  routes.get('/api/task-logs/:id', async (c) => {
    const result = await service.get(c.req.param('id'))
    if (!result.ok) return failure(result)
    return c.json(result.value)
  })

  return routes
}
