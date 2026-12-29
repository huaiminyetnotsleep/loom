import { z } from 'zod'
import {
  NOTIFICATION_CHANNEL_LIMIT,
  NOTIFICATION_CHANNEL_TYPES,
  NOTIFICATION_ERROR_CODES,
  type NotificationChannelType,
  type NotificationContent,
} from './notifications.js'
import {
  OPERATION_LOG_DAY_MS,
  OPERATION_LOG_DEFAULT_RANGE,
  OPERATION_LOG_MAX_TZ_OFFSET_MINUTES,
  OPERATION_LOG_MAX_WINDOW_DAYS,
  OPERATION_LOG_MAX_WINDOW_MS,
  OPERATION_LOG_MIN_TZ_OFFSET_MINUTES,
  OPERATION_LOG_RANGE_DAYS,
  OPERATION_LOG_RANGES,
  parseOperationLogTodaySnapshot,
  type OperationLogTodaySnapshot,
} from './operation-logs.js'

/**
 * 任务日志共享契约：每次实际任务运行一行，记录开始与完成时的封闭结构化信息。
 * 仅保存固定枚举、安全计数、渠道编号 / 类型 / 固定状态与脱敏错误码；不保存渠道地址、
 * 凭据、域名 / 站点 / 用户 / 渠道名称、通知正文、原始异常或任何自由文本。
 * 服务端与后续前端共用同一份定义。
 */

export const TASK_LOG_TASK_TYPES = [
  'notification_tick',
  'cleanup',
  'manual_notification_test',
  'manual_domain_expiry_reminder',
] as const
export type TaskLogTaskType = (typeof TASK_LOG_TASK_TYPES)[number]

export const TASK_LOG_TRIGGER_SOURCES = ['schedule', 'startup', 'manual'] as const
export type TaskLogTriggerSource = (typeof TASK_LOG_TRIGGER_SOURCES)[number]

/** 每个任务类型允许的触发来源（封闭矩阵）；手动类型只接受 manual。 */
export const TASK_LOG_TRIGGERS_BY_TYPE = {
  notification_tick: ['schedule'],
  cleanup: ['schedule', 'startup'],
  manual_notification_test: ['manual'],
  manual_domain_expiry_reminder: ['manual'],
} as const satisfies Record<TaskLogTaskType, readonly TaskLogTriggerSource[]>

export const TASK_LOG_RUNTIMES = ['node', 'worker'] as const
export type TaskLogRuntime = (typeof TASK_LOG_RUNTIMES)[number]

/** 任务结束后写入的终态结果（不含 running 与读时推导的 unknown）。 */
export const TASK_LOG_FINAL_RESULTS = [
  'success',
  'no_work',
  'skipped',
  'partial',
  'failed',
] as const
export type TaskLogFinalResult = (typeof TASK_LOG_FINAL_RESULTS)[number]

/** 数据库允许存储的结果：运行时为 running，完成后为终态。 */
export const TASK_LOG_STORED_RESULTS = ['running', ...TASK_LOG_FINAL_RESULTS] as const
export type TaskLogStoredResult = (typeof TASK_LOG_STORED_RESULTS)[number]

/** 读取 / 筛选对外呈现的结果：在存储结果之上，running 超时按读时推导为 unknown。 */
export const TASK_LOG_RESULTS = [...TASK_LOG_STORED_RESULTS, 'unknown'] as const
export type TaskLogResult = (typeof TASK_LOG_RESULTS)[number]

/**
 * 任务日志允许的脱敏错误码：沿用通知发送错误码，再加任务层的固定基础设施错误码。
 * 修改该集合须同时修改迁移 0035 的 error_code CHECK 约束。
 */
export const TASK_LOG_ERROR_CODES = [
  ...NOTIFICATION_ERROR_CODES,
  'settings_corrupted',
  'settings_unavailable',
  'timezone_corrupted',
  'timezone_unavailable',
  'storage_error',
] as const
export type TaskLogErrorCode = (typeof TASK_LOG_ERROR_CODES)[number]

/**
 * 明确的受限 / 跳过原因（封闭枚举，不保存任意文本）：
 * - disabled：功能关闭；
 * - too_late：已超过可提醒时段；
 * - already_reminded：当天已提醒过；
 * - no_due_domains：没有命中（今日到期）的域名，手动汇总的无数据也使用此码；
 * - no_enabled_channels：没有启用的通知渠道。
 */
export const TASK_LOG_REASON_CODES = [
  'disabled',
  'too_late',
  'already_reminded',
  'no_due_domains',
  'no_enabled_channels',
] as const
export type TaskLogReasonCode = (typeof TASK_LOG_REASON_CODES)[number]

/** 自动任务三步骤的封闭名称；每个任务类型只允许登记自己的步骤。 */
export const TASK_LOG_STEP_NAMES = [
  'expiry_scan',
  'release_stuck',
  'dispatch',
  'operation_log_cleanup',
  'notification_record_cleanup',
  'task_log_cleanup',
] as const
export type TaskLogStepName = (typeof TASK_LOG_STEP_NAMES)[number]

export const TASK_LOG_STEPS_BY_TYPE = {
  notification_tick: ['expiry_scan', 'release_stuck', 'dispatch'],
  cleanup: ['operation_log_cleanup', 'notification_record_cleanup', 'task_log_cleanup'],
  manual_notification_test: [],
  manual_domain_expiry_reminder: [],
} as const satisfies Record<TaskLogTaskType, readonly TaskLogStepName[]>

/** 单条任务最多携带的步骤数（防御性上限；允许名单本身不超过 3 个）。 */
export const TASK_LOG_STEPS_MAX = 8

export const TASK_LOG_LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
export const taskLogLocalDateSchema = z
  .string()
  .regex(TASK_LOG_LOCAL_DATE_PATTERN, '目标本地日必须是 YYYY-MM-DD 格式')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, '目标本地日必须是有效日期')

const canonicalUtcTimestampSchema = z
  .string()
  .refine(
    (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value),
    '时间必须是 UTC ISO 格式',
  )
  .refine((value) => {
    const ms = Date.parse(value)
    return Number.isFinite(ms) && new Date(ms).toISOString() === value
  }, '时间必须是有效的 UTC 时刻')

const safeIdSchema = z
  .number()
  .int('编号必须是整数')
  .positive('编号必须是正整数')
  .refine(Number.isSafeInteger, '编号超出范围')

/** 手动触发请求的独立幂等 ID：8–128 位可见 ASCII 标识符；不进入公开日志响应。 */
export const TASK_LOG_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/
export const taskLogRequestIdSchema = z
  .string()
  .regex(TASK_LOG_REQUEST_ID_PATTERN, '请求 ID 必须是 8–128 位字母、数字、下划线或连字符')

/**
 * 开始任务输入。仅接受任务类型、触发来源、运行环境与可空的计划时间 / 请求 ID；
 * 未知键一律拒绝（防止地址、凭据、名称、正文、异常等原始字段混入）。
 * 手动任务必须带 request_id，自动任务禁止带 request_id；自动任务没有去重键。
 */
const taskLogStartBaseSchema = z
  .object({
    task_type: z.enum(TASK_LOG_TASK_TYPES),
    trigger_source: z.enum(TASK_LOG_TRIGGER_SOURCES),
    runtime: z.enum(TASK_LOG_RUNTIMES),
    planned_at: canonicalUtcTimestampSchema.nullable().default(null),
    request_id: taskLogRequestIdSchema.nullable().default(null),
  })
  .strict()

export const taskLogStartInputSchema = taskLogStartBaseSchema.superRefine((input, ctx) => {
  const fail = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message })
  const allowed: readonly TaskLogTriggerSource[] = TASK_LOG_TRIGGERS_BY_TYPE[input.task_type]
  if (!allowed.includes(input.trigger_source)) {
    fail('trigger_source', '该任务类型不允许此触发来源')
  }
  if (input.trigger_source === 'manual') {
    if (input.request_id === null) fail('request_id', '手动任务必须提供请求 ID')
  } else if (input.request_id !== null) {
    fail('request_id', '只有手动任务可以携带请求 ID')
  }
})
export type TaskLogStartInput = z.infer<typeof taskLogStartInputSchema>

const nonNegativeCountSchema = z
  .number()
  .int('统计值必须是整数')
  .min(0, '统计值不能为负')
  .refine(Number.isSafeInteger, '统计值超出范围')

/** 步骤可选的有界统计：只允许既有结果里的固定计数字段与完成标记。 */
export const taskLogStepStatsSchema = z.strictObject({
  domain_count: nonNegativeCountSchema.optional(),
  inserted: nonNegativeCountSchema.optional(),
  released: nonNegativeCountSchema.optional(),
  sent: nonNegativeCountSchema.optional(),
  failed: nonNegativeCountSchema.optional(),
  retried: nonNegativeCountSchema.optional(),
  expired: nonNegativeCountSchema.optional(),
  skipped: nonNegativeCountSchema.optional(),
  /** 派发处理过程中抛出同步 / 异步异常、未能完成状态写回的条数。 */
  processing_errors: nonNegativeCountSchema.optional(),
  /** 释放卡住记录时因尝试次数耗尽转入终态 failed 的条数（含满次 pending）。 */
  exhausted: nonNegativeCountSchema.optional(),
  deleted: nonNegativeCountSchema.optional(),
  batches: nonNegativeCountSchema.optional(),
  complete: z.boolean().optional(),
})
export type TaskLogStepStats = z.infer<typeof taskLogStepStatsSchema>

/** 自动任务步骤：封闭步骤名、固定终态结果、脱敏错误码与有界统计。 */
export const taskLogStepSchema = z
  .strictObject({
    name: z.enum(TASK_LOG_STEP_NAMES),
    result: z.enum(TASK_LOG_FINAL_RESULTS),
    error_code: z.enum(TASK_LOG_ERROR_CODES).nullable().default(null),
    reason_code: z.enum(TASK_LOG_REASON_CODES).nullable().default(null),
    stats: taskLogStepStatsSchema.nullable().default(null),
  })
  .superRefine((step, ctx) => {
    if (step.result === 'failed') {
      if (step.error_code === null)
        ctx.addIssue({
          code: 'custom',
          path: ['error_code'],
          message: '失败的步骤必须带错误码',
        })
    } else if (step.result !== 'partial' && step.error_code !== null) {
      // partial 允许没有错误码（例如清理达到上限），只有明确失败才强制错误码。
      ctx.addIssue({ code: 'custom', path: ['error_code'], message: '未失败的步骤不能带错误码' })
    }
    if (step.result === 'skipped' && step.reason_code === null) {
      ctx.addIssue({ code: 'custom', path: ['reason_code'], message: '跳过的步骤必须带受限原因' })
    }
  })
export type TaskLogStep = z.infer<typeof taskLogStepSchema>

const taskLogStepsArraySchema = z
  .array(taskLogStepSchema)
  .min(1, '步骤不能为空')
  .max(TASK_LOG_STEPS_MAX, `步骤最多 ${TASK_LOG_STEPS_MAX} 个`)
  .superRefine((steps, ctx) => {
    const names = new Set<TaskLogStepName>()
    for (const step of steps) {
      if (names.has(step.name)) {
        ctx.addIssue({ code: 'custom', message: '步骤名不能重复' })
        return
      }
      names.add(step.name)
    }
  })

/** 手动任务各渠道结果：固定 sent / failed，失败必须带通知发送错误码，成功不带。 */
export const TASK_LOG_CHANNEL_STATUSES = ['sent', 'failed'] as const
export type TaskLogChannelStatus = (typeof TASK_LOG_CHANNEL_STATUSES)[number]

export const taskLogChannelResultSchema = z
  .strictObject({
    channel_id: safeIdSchema,
    type: z.enum(NOTIFICATION_CHANNEL_TYPES),
    status: z.enum(TASK_LOG_CHANNEL_STATUSES),
    error_code: z.enum(NOTIFICATION_ERROR_CODES).nullable().default(null),
  })
  .superRefine((channel, ctx) => {
    if (channel.status === 'sent') {
      if (channel.error_code !== null)
        ctx.addIssue({ code: 'custom', path: ['error_code'], message: '成功渠道不能带错误码' })
    } else if (channel.error_code === null) {
      ctx.addIssue({ code: 'custom', path: ['error_code'], message: '失败渠道必须带错误码' })
    }
  })
export type TaskLogChannelResult = z.infer<typeof taskLogChannelResultSchema>

const taskLogChannelsArraySchema = z
  .array(taskLogChannelResultSchema)
  .min(1, '渠道结果不能为空')
  .max(NOTIFICATION_CHANNEL_LIMIT, `渠道结果最多 ${NOTIFICATION_CHANNEL_LIMIT} 个`)
  .superRefine((channels, ctx) => {
    const ids = new Set<number>()
    for (const channel of channels) {
      if (ids.has(channel.channel_id)) {
        ctx.addIssue({ code: 'custom', message: '渠道编号不能重复' })
        return
      }
      ids.add(channel.channel_id)
    }
  })

/**
 * 完成任务输入：只接受终态结果、固定脱敏错误码 / 受限原因、目标本地日、手动命中数、
 * 有界步骤与手动各渠道结果；拒绝任何时间戳、耗时、请求 ID 或额外自由字段
 * （由服务端生成时间与耗时）。
 * - failed 必须带错误码；partial 可以不带错误码（部分渠道失败 / 清理未清完等异常不是伪造成
 *   storage_error 的理由）；其余结果不能带错误码；
 * - skipped 必须能指出受限原因（顶层或自动步骤中的 reason_code）；
 * - target_local_date 仅用于通知定时 tick 与手动今日到期提醒，测试通知与清理不能伪造目标日；
 * - domain_count 仅用于手动今日汇总的命中数；手动今日提醒成功必须带目标日与正命中数；
 * - 成功的自动任务必须带步骤，成功的手动任务必须带非空渠道结果且全部 sent；
 * - 异常或前置跳过允许没有渠道结果；自动任务只记步骤，手动任务只记渠道结果。
 */
const taskLogFinishBaseSchema = z
  .object({
    task_type: z.enum(TASK_LOG_TASK_TYPES),
    result: z.enum(TASK_LOG_FINAL_RESULTS),
    error_code: z.enum(TASK_LOG_ERROR_CODES).nullable().default(null),
    reason_code: z.enum(TASK_LOG_REASON_CODES).nullable().default(null),
    target_local_date: taskLogLocalDateSchema.nullable().default(null),
    domain_count: nonNegativeCountSchema.nullable().default(null),
    steps: taskLogStepsArraySchema.nullable().default(null),
    channels: taskLogChannelsArraySchema.nullable().default(null),
  })
  .strict()

export const taskLogFinishInputSchema = taskLogFinishBaseSchema.superRefine((input, ctx) => {
  const fail = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message })
  if (input.result === 'failed') {
    if (input.error_code === null) fail('error_code', '失败的任务必须带错误码')
  } else if (input.result !== 'partial' && input.error_code !== null) {
    // partial 允许没有错误码，避免为清理未清完或部分渠道成功编造失败原因。
    fail('error_code', '未失败的任务不能带错误码')
  }

  if (
    input.result === 'skipped' &&
    input.reason_code === null &&
    !(input.steps !== null && input.steps.some((step) => step.reason_code !== null))
  ) {
    fail('reason_code', '跳过的任务必须带受限原因')
  }

  if (
    input.target_local_date !== null &&
    input.task_type !== 'notification_tick' &&
    input.task_type !== 'manual_domain_expiry_reminder'
  ) {
    fail('target_local_date', '该任务类型不能记录目标本地日')
  }
  if (input.domain_count !== null && input.task_type !== 'manual_domain_expiry_reminder') {
    fail('domain_count', '只有手动今日到期提醒记录命中数')
  }

  const allowedSteps: readonly TaskLogStepName[] = TASK_LOG_STEPS_BY_TYPE[input.task_type]
  if (allowedSteps.length === 0) {
    if (input.steps !== null) fail('steps', '手动任务不记录步骤')
    if (input.result === 'success') {
      if (input.channels === null) {
        fail('channels', '成功的任务必须记录渠道结果')
      } else if (input.channels.some((channel) => channel.status === 'failed')) {
        fail('channels', '成功任务不能包含失败渠道')
      }
    }
    if (
      input.result === 'failed' &&
      input.channels !== null &&
      input.channels.some((channel) => channel.status === 'sent')
    ) {
      fail('channels', '失败任务不能包含成功渠道')
    }
    if (input.task_type === 'manual_domain_expiry_reminder' && input.result === 'success') {
      if (input.target_local_date === null) fail('target_local_date', '成功的今日汇总必须带目标日')
      if (input.domain_count === null || input.domain_count < 1) {
        fail('domain_count', '成功的今日汇总必须带正的命中数')
      }
    }
  } else {
    if (input.channels !== null) fail('channels', '自动任务不记录渠道结果')
    if (input.steps !== null) {
      for (const step of input.steps) {
        if (!allowedSteps.includes(step.name)) {
          fail('steps', '步骤不属于该任务类型')
          break
        }
      }
    } else if (input.result === 'success') {
      fail('steps', '成功的自动任务必须记录步骤')
    }
  }
})
export type TaskLogFinishInput = z.infer<typeof taskLogFinishInputSchema>

/** 列表 / 详情共用的结构化安全摘要：固定字段与类型，不包含原始 JSON、渠道明细或自由文本。 */
export const taskLogOutcomeSummarySchema = z.strictObject({
  reason_code: z.enum(TASK_LOG_REASON_CODES).nullable(),
  target_local_date: taskLogLocalDateSchema.nullable(),
  domain_count: nonNegativeCountSchema.nullable(),
  inserted: nonNegativeCountSchema.nullable(),
  released: nonNegativeCountSchema.nullable(),
  sent: nonNegativeCountSchema.nullable(),
  failed: nonNegativeCountSchema.nullable(),
  retried: nonNegativeCountSchema.nullable(),
  expired: nonNegativeCountSchema.nullable(),
  skipped: nonNegativeCountSchema.nullable(),
  processing_errors: nonNegativeCountSchema.nullable().default(null),
  exhausted: nonNegativeCountSchema.nullable().default(null),
  deleted: nonNegativeCountSchema.nullable(),
  batches: nonNegativeCountSchema.nullable(),
  complete: z.boolean().nullable(),
})
export type TaskLogOutcomeSummaryDto = z.infer<typeof taskLogOutcomeSummarySchema>

/**
 * 从同一份已校验的终态输入生成摘要（服务端唯一来源，不接收外部独立摘要字段）：
 * - 通知定时 tick：expiry_scan 的 domain_count / inserted，release_stuck 的 released / exhausted，
 *   dispatch 的 sent / failed / retried / expired / skipped / processing_errors；
 * - 清理：各步骤 deleted / batches 合计，complete 为 false 表示尚未确认清完（不是失败）；
 * - 手动：渠道 sent / failed 计数，今日提醒的 domain_count 与所有任务的目标本地日；
 * - reason_code 优先取任务级，自动任务未显式提供时取第一个带原因的步骤。
 */
export function buildTaskLogOutcomeSummary(input: TaskLogFinishInput): TaskLogOutcomeSummaryDto {
  const steps = input.steps ?? []
  const step = (name: TaskLogStepName) => steps.find((item) => item.name === name)
  const summary: TaskLogOutcomeSummaryDto = {
    reason_code:
      input.reason_code ??
      (input.result === 'skipped'
        ? (steps.find((item) => item.reason_code !== null)?.reason_code ?? null)
        : null),
    target_local_date: input.target_local_date,
    domain_count: null,
    inserted: null,
    released: null,
    exhausted: null,
    sent: null,
    failed: null,
    retried: null,
    expired: null,
    skipped: null,
    processing_errors: null,
    deleted: null,
    batches: null,
    complete: null,
  }

  if (input.task_type === 'notification_tick') {
    const expiry = step('expiry_scan')?.stats
    summary.domain_count = expiry?.domain_count ?? null
    summary.inserted = expiry?.inserted ?? null
    const release = step('release_stuck')?.stats
    summary.released = release?.released ?? null
    summary.exhausted = release?.exhausted ?? null
    const dispatch = step('dispatch')?.stats
    summary.sent = dispatch?.sent ?? null
    summary.failed = dispatch?.failed ?? null
    summary.retried = dispatch?.retried ?? null
    summary.expired = dispatch?.expired ?? null
    summary.skipped = dispatch?.skipped ?? null
    summary.processing_errors = dispatch?.processing_errors ?? null
    return summary
  }

  if (input.task_type === 'cleanup') {
    for (const item of steps) {
      if (item.stats?.deleted !== undefined) {
        summary.deleted = (summary.deleted ?? 0) + item.stats.deleted
      }
      if (item.stats?.batches !== undefined) {
        summary.batches = (summary.batches ?? 0) + item.stats.batches
      }
    }
    if (steps.some((item) => item.stats?.complete === false)) {
      summary.complete = false
    } else if (steps.length > 0 && steps.every((item) => item.stats?.complete === true)) {
      summary.complete = true
    }
    return summary
  }

  summary.domain_count = input.domain_count
  if (input.channels !== null) {
    summary.sent = input.channels.filter((channel) => channel.status === 'sent').length
    summary.failed = input.channels.filter((channel) => channel.status === 'failed').length
  }
  return summary
}

/** 从存储列解析摘要；损坏、缺字段、多字段或非法值直接抛固定错误，不静默返回部分数据。 */
export function parseTaskLogOutcomeSummary(raw: string): TaskLogOutcomeSummaryDto {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('Corrupted task_log summary')
  }
  const parsed = taskLogOutcomeSummarySchema.safeParse(value)
  if (!parsed.success) throw new Error('Corrupted task_log summary')
  return parsed.data
}

const corrupted = (column: 'steps' | 'channels'): never => {
  throw new Error(`Corrupted task_log ${column}`)
}

/**
 * 从存储列解析步骤并核对任务类型、封闭字段与唯一性；
 * 格式损坏、类型不匹配或字段非法直接抛错暴露，不静默降级。
 */
export function parseTaskLogSteps(taskType: TaskLogTaskType, raw: string): TaskLogStep[] {
  const allowed: readonly TaskLogStepName[] = TASK_LOG_STEPS_BY_TYPE[taskType]
  if (allowed.length === 0) return corrupted('steps')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return corrupted('steps')
  }
  const parsed = taskLogStepsArraySchema.safeParse(value)
  if (!parsed.success) return corrupted('steps')
  if (parsed.data.some((step) => !allowed.includes(step.name))) return corrupted('steps')
  return parsed.data
}

/** 从存储列解析手动渠道结果；格式损坏、任务类型不允许或字段非法直接抛错暴露。 */
export function parseTaskLogChannels(
  taskType: TaskLogTaskType,
  raw: string,
): TaskLogChannelResult[] {
  const allowed: readonly TaskLogStepName[] = TASK_LOG_STEPS_BY_TYPE[taskType]
  if (allowed.length > 0) return corrupted('channels')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return corrupted('channels')
  }
  const parsed = taskLogChannelsArraySchema.safeParse(value)
  if (!parsed.success) return corrupted('channels')
  return parsed.data
}

/** 运行超过该时长仍为 running 的任务，在读取时保守推导为 unknown（不写库、不新建定时任务）。 */
export const TASK_LOG_RUNNING_TIMEOUT_MS = 60 * 60 * 1000

/** 推导 unknown 的截止字符串：严格早于该时刻的 running 视为超时未知。 */
export const taskLogUnknownCutoff = (nowMs: number): string =>
  new Date(nowMs - TASK_LOG_RUNNING_TIMEOUT_MS).toISOString()

/** 读取时把存储结果映射为对外结果：超时的 running 为 unknown，迟到结算仍按存储状态更新。 */
export const resolveTaskLogResult = (
  stored: TaskLogStoredResult,
  startedAt: string,
  unknownCutoff: string,
): TaskLogResult => (stored === 'running' && startedAt < unknownCutoff ? 'unknown' : stored)

export const TASK_LOG_DAY_MS = OPERATION_LOG_DAY_MS
export const TASK_LOG_MAX_WINDOW_DAYS = OPERATION_LOG_MAX_WINDOW_DAYS
export const TASK_LOG_MAX_WINDOW_MS = OPERATION_LOG_MAX_WINDOW_MS
export const TASK_LOG_RANGES = OPERATION_LOG_RANGES
export type TaskLogRange = (typeof TASK_LOG_RANGES)[number]
export const TASK_LOG_DEFAULT_RANGE = OPERATION_LOG_DEFAULT_RANGE
export const TASK_LOG_RANGE_DAYS = OPERATION_LOG_RANGE_DAYS
export const TASK_LOG_MIN_TZ_OFFSET_MINUTES = OPERATION_LOG_MIN_TZ_OFFSET_MINUTES
export const TASK_LOG_MAX_TZ_OFFSET_MINUTES = OPERATION_LOG_MAX_TZ_OFFSET_MINUTES

/**
 * 任务日志列表查询参数：沿用操作日志的时间范围、今日快照与分页口径。
 * - range：today（服务端按系统生效时区计算的当地自然日起点至今）或 7d / 14d / 30d；
 *   缺省 7d，服务端最大窗口固定为 30×24 小时。
 * - tzOffset：仅为与操作日志查询口径保持一致而保留的旧客户端参数，仍按边界校验但一律忽略。
 * - type / trigger / result：按任务类型、触发来源、结果独立组合筛选；result 包含读时推导的
 *   unknown，running 只匹配尚未超时的运行中任务。
 */
export const taskLogListQuerySchema = z
  .object({
    range: z.enum(TASK_LOG_RANGES).default(TASK_LOG_DEFAULT_RANGE),
    tzOffset: z.coerce
      .number()
      .int('时区偏移必须是整数')
      .min(TASK_LOG_MIN_TZ_OFFSET_MINUTES, '时区偏移超出范围')
      .max(TASK_LOG_MAX_TZ_OFFSET_MINUTES, '时区偏移超出范围')
      .optional(),
    type: z.enum(TASK_LOG_TASK_TYPES).optional(),
    trigger: z.enum(TASK_LOG_TRIGGER_SOURCES).optional(),
    result: z.enum(TASK_LOG_RESULTS).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(({ page, pageSize }) => Number.isSafeInteger((page - 1) * pageSize), {
    message: '分页偏移超出范围',
    path: ['page'],
  })
export type TaskLogListQuery = z.infer<typeof taskLogListQuerySchema>

/** 列表项：带安全结构化摘要，不含步骤 / 渠道明细、原始 JSON 或内部请求 ID。 */
export interface TaskLogSummaryDto {
  id: number
  task_type: TaskLogTaskType
  trigger_source: TaskLogTriggerSource
  runtime: TaskLogRuntime
  result: TaskLogResult
  error_code: TaskLogErrorCode | null
  planned_at: string | null
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  /** 终态任务为结构化摘要；仍为 running（尚未完成）时为 null。 */
  summary: TaskLogOutcomeSummaryDto | null
}

/** 详情：在列表项之上带完整有界步骤或手动各渠道结果。 */
export interface TaskLogDetailDto extends TaskLogSummaryDto {
  steps: TaskLogStep[] | null
  channels: TaskLogChannelResult[] | null
}

export type TaskLogTodaySnapshot = OperationLogTodaySnapshot
export const parseTaskLogTodaySnapshot = parseOperationLogTodaySnapshot

/** 列表响应：total 为应用时间窗口与筛选后的总数；today 快照只在 range=today 时附带。 */
export interface TaskLogListDto {
  logs: TaskLogSummaryDto[]
  total: number
  page: number
  pageSize: number
  range: TaskLogRange
  from: string
  to: string
  today?: TaskLogTodaySnapshot
}

// ---------------------------------------------------------------------------
// 手动触发（测试通知 / 域名到期提醒）
// ---------------------------------------------------------------------------
//
// POST /api/task-logs/manual/preview
//   请求体 ManualNotificationPreviewRequest → ManualNotificationPreviewDto（防缓存）
// POST /api/task-logs/manual/execute
//   请求体 ManualNotificationExecuteRequest → ManualNotificationExecuteDto
// GET  /api/task-logs/manual/requests/:requestId
//   → TaskLogDetailDto（按请求 ID 查回本次任务状态；仅最近 30 天，不返回请求 ID 本身）
//
// 手动类型固定为两种；只接受显式渠道 ID 列表与服务器已有数据，不接受任何地址、凭据、
// 正文或日期。预览不写库、不发送、不产生异步副作用；执行先以 task_log 占位再去重外呼。

/** 允许手动触发的两种任务类型（封闭集合，不提供类型外的入口）。 */
export const MANUAL_NOTIFICATION_TASK_TYPES = [
  'manual_notification_test',
  'manual_domain_expiry_reminder',
] as const
export type ManualNotificationTaskType = (typeof MANUAL_NOTIFICATION_TASK_TYPES)[number]

export const MANUAL_NOTIFICATION_PREVIEW_PATH = '/api/task-logs/manual/preview'
export const MANUAL_NOTIFICATION_EXECUTE_PATH = '/api/task-logs/manual/execute'
export const MANUAL_NOTIFICATION_REQUESTS_PATH = '/api/task-logs/manual/requests'

/** 规范化路径是否属于需要与写后全局派发隔离的手动通知端点（允许一级尾斜杠）。 */
export function isManualNotificationPath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return (
    normalized === MANUAL_NOTIFICATION_PREVIEW_PATH ||
    normalized === MANUAL_NOTIFICATION_EXECUTE_PATH ||
    normalized.startsWith(`${MANUAL_NOTIFICATION_REQUESTS_PATH}/`)
  )
}

/** 确认令牌：服务端 HMAC-SHA256 的不透明版本化摘要，不包含配置或密钥及其可利用派生值。 */
export const TASK_LOG_CONFIRM_TOKEN_PATTERN = /^v1\.[A-Za-z0-9_-]{43}$/
export const taskLogConfirmTokenSchema = z
  .string()
  .regex(TASK_LOG_CONFIRM_TOKEN_PATTERN, '确认令牌格式无效')

const manualChannelIdsSchema = z
  .array(safeIdSchema)
  .min(1, '至少选择一个渠道')
  .max(NOTIFICATION_CHANNEL_LIMIT, `最多选择 ${NOTIFICATION_CHANNEL_LIMIT} 个渠道`)
  .refine((ids) => new Set(ids).size === ids.length, '渠道编号不能重复')

/** 预览请求体：只允许任务类型与显式渠道 ID 列表，未知键一律拒绝。 */
export const manualNotificationPreviewRequestSchema = z.strictObject({
  task_type: z.enum(MANUAL_NOTIFICATION_TASK_TYPES),
  channel_ids: manualChannelIdsSchema,
})
export type ManualNotificationPreviewRequest = z.infer<
  typeof manualNotificationPreviewRequestSchema
>

/** 执行请求体：在预览请求之上增加请求 ID（幂等占位）与预览确认令牌。 */
export const manualNotificationExecuteRequestSchema = z.strictObject({
  task_type: z.enum(MANUAL_NOTIFICATION_TASK_TYPES),
  channel_ids: manualChannelIdsSchema,
  request_id: taskLogRequestIdSchema,
  confirm_token: taskLogConfirmTokenSchema,
})
export type ManualNotificationExecuteRequest = z.infer<
  typeof manualNotificationExecuteRequestSchema
>

/** 预览 / 执行可预判的跳过原因（执行仍会写入一条任务日志）。 */
export const MANUAL_NOTIFICATION_SKIP_REASONS = ['disabled', 'no_due_domains'] as const
export type ManualNotificationSkipReason = (typeof MANUAL_NOTIFICATION_SKIP_REASONS)[number]

/** 手动接口的业务错误码（401 unauthorized 与 403 origin_mismatch 由应用统一返回）。 */
export const MANUAL_NOTIFICATION_ERROR_CODES = [
  'invalid_input',
  'channel_not_found',
  'channel_disabled',
  'confirmation_stale',
  'request_conflict',
  'request_in_progress',
  'not_found',
  'settings_corrupted',
  'settings_unavailable',
  'system_timezone_corrupted',
  'system_timezone_unavailable',
  'storage_error',
  'result_unknown',
] as const
export type ManualNotificationErrorCode = (typeof MANUAL_NOTIFICATION_ERROR_CODES)[number]

/** 预览中的单个渠道：只含渠道列表已公开的元数据与实际会发送的消息内容，不含配置或地址。 */
export interface ManualNotificationPreviewChannelDto {
  id: number
  type: NotificationChannelType
  name: string
  hint: string
  /** 无跳过原因时为该渠道将发送的内容；跳过时为 null。 */
  content: NotificationContent | null
}

export interface ManualNotificationPreviewDto {
  task_type: ManualNotificationTaskType
  /** 规范化后的渠道编号（升序、去重后的显式选择）。 */
  channel_ids: number[]
  channels: ManualNotificationPreviewChannelDto[]
  /** 仅域名到期提醒且通知总开关开启时提供：服务端系统时区的今天（不依赖关键操作类别）。 */
  target_local_date: string | null
  /** 仅域名到期提醒且通知总开关开启时提供：按今天命中现行 17 个提醒节点的域名数。 */
  domain_count: number | null
  skip_reason: ManualNotificationSkipReason | null
  /** 不透明确认令牌；执行时原样回传，服务器重算后不一致返回 409 confirmation_stale。 */
  confirm_token: string
}

export interface ManualNotificationExecuteDto {
  task_log: TaskLogDetailDto
  /** 同一请求 ID 的精确重放返回已存在记录时为 true，此时不再次外呼。 */
  replayed: boolean
}
