import {
  isNotificationChannelType,
  NOTIFICATION_CHANNEL_LIMIT,
  notificationContentSchema,
  type NotificationContent,
} from '@loom/contracts/notifications'
import {
  MANUAL_NOTIFICATION_EXECUTE_PATH,
  MANUAL_NOTIFICATION_PREVIEW_PATH,
  MANUAL_NOTIFICATION_REQUESTS_PATH,
  MANUAL_NOTIFICATION_TASK_TYPES,
  parseTaskLogTodaySnapshot,
  TASK_LOG_CONFIRM_TOKEN_PATTERN,
  TASK_LOG_ERROR_CODES,
  TASK_LOG_RANGES,
  TASK_LOG_REQUEST_ID_PATTERN,
  TASK_LOG_RESULTS,
  TASK_LOG_RUNTIMES,
  TASK_LOG_STEPS_BY_TYPE,
  TASK_LOG_STEPS_MAX,
  TASK_LOG_TASK_TYPES,
  TASK_LOG_TRIGGER_SOURCES,
  TASK_LOG_TRIGGERS_BY_TYPE,
  taskLogChannelResultSchema,
  taskLogOutcomeSummarySchema,
  taskLogStepSchema,
  type ManualNotificationExecuteDto,
  type ManualNotificationExecuteRequest,
  type ManualNotificationPreviewChannelDto,
  type ManualNotificationPreviewDto,
  type ManualNotificationPreviewRequest,
  type ManualNotificationSkipReason,
  type ManualNotificationTaskType,
  type TaskLogChannelResult,
  type TaskLogDetailDto,
  type TaskLogErrorCode,
  type TaskLogListDto,
  type TaskLogOutcomeSummaryDto,
  type TaskLogRange,
  type TaskLogResult,
  type TaskLogRuntime,
  type TaskLogStep,
  type TaskLogStepName,
  type TaskLogSummaryDto,
  type TaskLogTaskType,
  type TaskLogTriggerSource,
} from '@loom/contracts/task-logs'
import { request } from './client'
import { buildSearchParams } from './query'

/** 任务日志列表查询参数；未提供或为空的字段不会写入 URL。 */
export interface TaskLogListParams {
  range?: TaskLogRange
  type?: TaskLogTaskType
  trigger?: TaskLogTriggerSource
  result?: TaskLogResult
  page?: number
  pageSize?: number
}

/**
 * 列表查询所在的系统时区与当地日期作用域：只用于隔离客户端缓存与请求，
 * 不发送给服务端（today 的日界由服务端按系统时区计算并随响应返回快照）。
 */
export interface TaskLogListTimeBasis {
  localDate: string
  timeZoneKey: string
}

/** 任务日志列表与详情的缓存键前缀；退出登录/会话过期时由 queryClient.clear() 一并清空。 */
export const taskLogsQueryKey = ['task-logs'] as const

/**
 * 带条件与时间基准的列表查询键：同一组参数在不同系统当地日期或生效时区下
 * 使用不同缓存，旧日期/旧时区的在途响应不会混入当前列表。
 */
export const taskLogListQueryKey = (
  params: TaskLogListParams,
  timeBasis: TaskLogListTimeBasis | null = null,
) => [...taskLogsQueryKey, 'list', params, timeBasis] as const

/** 单条详情查询键；与列表前缀共享，切换对象时 React Query 不会复用上一条详情。 */
export const taskLogDetailQueryKey = (id: number) => [...taskLogsQueryKey, 'detail', id] as const

/** 响应校验失败；原始响应内容不会进入界面。 */
export class InvalidTaskLogResponseError extends Error {
  constructor(message = '任务日志响应格式无效') {
    super(message)
    this.name = 'InvalidTaskLogResponseError'
  }
}

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTaskType = (value: unknown): value is TaskLogTaskType =>
  typeof value === 'string' && (TASK_LOG_TASK_TYPES as readonly string[]).includes(value)

const isTriggerSource = (value: unknown): value is TaskLogTriggerSource =>
  typeof value === 'string' && (TASK_LOG_TRIGGER_SOURCES as readonly string[]).includes(value)

const isRuntime = (value: unknown): value is TaskLogRuntime =>
  typeof value === 'string' && (TASK_LOG_RUNTIMES as readonly string[]).includes(value)

const isResult = (value: unknown): value is TaskLogResult =>
  typeof value === 'string' && (TASK_LOG_RESULTS as readonly string[]).includes(value)

const isErrorCode = (value: unknown): value is TaskLogErrorCode =>
  typeof value === 'string' && (TASK_LOG_ERROR_CODES as readonly string[]).includes(value)

const isRange = (value: unknown): value is TaskLogRange =>
  typeof value === 'string' && (TASK_LOG_RANGES as readonly string[]).includes(value)

const isPositiveId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** 服务端时间统一为规范 UTC ISO 串；拒绝非规范格式、非法日期与溢出日期。 */
const isCanonicalTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string' || !TIMESTAMP_PATTERN.test(value)) return false
  const time = Date.parse(value)
  if (Number.isNaN(time)) return false
  return new Date(time).toISOString() === value
}

const SUMMARY_FIELDS = Object.keys(taskLogOutcomeSummarySchema.shape)
const SUMMARY_FIELD_KEYS: ReadonlySet<string> = new Set(SUMMARY_FIELDS)

type SummaryParseResult = { ok: true; value: TaskLogOutcomeSummaryDto | null } | { ok: false }

/** 旧记录可能缺少后来新增的摘要字段：缺失统一按 null 补齐后再严格校验。 */
function parseSummary(value: unknown): SummaryParseResult {
  if (value === null) return { ok: true, value: null }
  if (!isRecord(value)) return { ok: false }
  for (const key of Object.keys(value)) {
    if (!SUMMARY_FIELD_KEYS.has(key)) return { ok: false }
  }
  const normalized: UnknownRecord = {}
  for (const field of SUMMARY_FIELDS) {
    const raw = value[field]
    normalized[field] = raw === undefined ? null : raw
  }
  const parsed = taskLogOutcomeSummarySchema.safeParse(normalized)
  if (!parsed.success) return { ok: false }
  return { ok: true, value: parsed.data }
}

type BaseParseResult = { ok: true; value: TaskLogSummaryDto } | { ok: false }

function parseSummaryDto(value: unknown): BaseParseResult {
  if (!isRecord(value)) return { ok: false }
  const {
    id,
    task_type: taskType,
    trigger_source: triggerSource,
    runtime,
    result,
    error_code: errorCode,
    planned_at: plannedAt,
    started_at: startedAt,
    finished_at: finishedAt,
    duration_ms: durationMs,
  } = value
  if (!isPositiveId(id) || !isTaskType(taskType) || !isRuntime(runtime) || !isResult(result)) {
    return { ok: false }
  }
  if (!isTriggerSource(triggerSource)) return { ok: false }
  if (errorCode !== null && !isErrorCode(errorCode)) return { ok: false }
  if (plannedAt !== null && !isCanonicalTimestamp(plannedAt)) return { ok: false }
  if (!isCanonicalTimestamp(startedAt)) return { ok: false }
  if (finishedAt !== null && !isCanonicalTimestamp(finishedAt)) return { ok: false }
  if (durationMs !== null && !isNonNegativeInt(durationMs)) return { ok: false }
  const allowedTriggers: readonly TaskLogTriggerSource[] = TASK_LOG_TRIGGERS_BY_TYPE[taskType]
  if (!allowedTriggers.includes(triggerSource)) {
    return { ok: false }
  }
  const summary = parseSummary(value.summary)
  if (!summary.ok) return { ok: false }
  return {
    ok: true,
    value: {
      id,
      task_type: taskType,
      trigger_source: triggerSource,
      runtime,
      result,
      error_code: errorCode,
      planned_at: plannedAt,
      started_at: startedAt,
      finished_at: finishedAt,
      duration_ms: durationMs,
      summary: summary.value,
    },
  }
}

type StepsParseResult = { ok: true; value: TaskLogStep[] | null } | { ok: false }

function parseSteps(taskType: TaskLogTaskType, value: unknown): StepsParseResult {
  if (value === null) return { ok: true, value: null }
  if (!Array.isArray(value)) return { ok: false }
  const allowed: readonly TaskLogStepName[] = TASK_LOG_STEPS_BY_TYPE[taskType]
  if (allowed.length === 0) return { ok: false }
  if (value.length === 0 || value.length > TASK_LOG_STEPS_MAX) return { ok: false }
  const parsedSteps: TaskLogStep[] = []
  const seen = new Set<TaskLogStepName>()
  for (const rawStep of value) {
    const parsed = taskLogStepSchema.safeParse(rawStep)
    if (!parsed.success) return { ok: false }
    if (!allowed.includes(parsed.data.name) || seen.has(parsed.data.name)) return { ok: false }
    seen.add(parsed.data.name)
    parsedSteps.push(parsed.data)
  }
  return { ok: true, value: parsedSteps }
}

type ChannelsParseResult = { ok: true; value: TaskLogChannelResult[] | null } | { ok: false }

function parseChannels(taskType: TaskLogTaskType, value: unknown): ChannelsParseResult {
  if (value === null) return { ok: true, value: null }
  if (!Array.isArray(value)) return { ok: false }
  // 自动任务不产生渠道结果；手动类型每个渠道一条。
  if (TASK_LOG_STEPS_BY_TYPE[taskType].length > 0) return { ok: false }
  if (value.length === 0 || value.length > NOTIFICATION_CHANNEL_LIMIT) return { ok: false }
  const parsedChannels: TaskLogChannelResult[] = []
  const seen = new Set<number>()
  for (const rawChannel of value) {
    const parsed = taskLogChannelResultSchema.safeParse(rawChannel)
    if (!parsed.success) return { ok: false }
    if (seen.has(parsed.data.channel_id)) return { ok: false }
    if (!isNotificationChannelType(parsed.data.type)) return { ok: false }
    seen.add(parsed.data.channel_id)
    parsedChannels.push(parsed.data)
  }
  return { ok: true, value: parsedChannels }
}

function parseListResponse(value: unknown): TaskLogListDto {
  if (!isRecord(value)) throw new InvalidTaskLogResponseError()
  const { logs, total, page, pageSize, range, from, to, today } = value
  if (
    !Array.isArray(logs) ||
    !isNonNegativeInt(total) ||
    !isPositiveId(page) ||
    !isPositiveId(pageSize) ||
    pageSize > 100 ||
    !isRange(range) ||
    !isCanonicalTimestamp(from) ||
    !isCanonicalTimestamp(to) ||
    Date.parse(from) > Date.parse(to)
  ) {
    throw new InvalidTaskLogResponseError()
  }
  const parsedLogs: TaskLogSummaryDto[] = []
  for (const rawLog of logs) {
    const parsed = parseSummaryDto(rawLog)
    if (!parsed.ok) throw new InvalidTaskLogResponseError()
    parsedLogs.push(parsed.value)
  }
  const parsedToday = parseTaskLogTodaySnapshot(today)
  if (range === 'today' && parsedToday === null) {
    throw new InvalidTaskLogResponseError()
  }
  const result: TaskLogListDto = {
    logs: parsedLogs,
    total,
    page,
    pageSize,
    range,
    from,
    to,
  }
  return range === 'today' && parsedToday !== null ? { ...result, today: parsedToday } : result
}

function parseDetailResponse(value: unknown, expectedId: number | null = null): TaskLogDetailDto {
  const base = parseSummaryDto(value)
  if (!base.ok || !isRecord(value)) throw new InvalidTaskLogResponseError()
  if (expectedId !== null && base.value.id !== expectedId) throw new InvalidTaskLogResponseError()
  const steps = parseSteps(base.value.task_type, value.steps)
  const channels = parseChannels(base.value.task_type, value.channels)
  if (!steps.ok || !channels.ok) throw new InvalidTaskLogResponseError()
  return {
    ...base.value,
    steps: steps.value,
    channels: channels.value,
  }
}

/** 构造列表查询串：跳过空值，字符串去首尾空格；数字保留（含 0）；不发送浏览器时区偏移。 */
export function buildTaskLogListSearchParams(params: TaskLogListParams): URLSearchParams {
  return buildSearchParams({
    range: params.range,
    type: params.type,
    trigger: params.trigger,
    result: params.result,
    page: params.page,
    pageSize: params.pageSize,
  })
}

/** 获取任务日志列表；服务端默认最近 7 天、第 1 页、每页 20 条、按实际开始时间倒序。 */
export async function listTaskLogs(params: TaskLogListParams = {}): Promise<TaskLogListDto> {
  const search = buildTaskLogListSearchParams(params).toString()
  const payload: unknown = await request<unknown>(
    search ? `/api/task-logs?${search}` : '/api/task-logs',
  )
  return parseListResponse(payload)
}

/** 按需获取单条任务日志详情（含步骤或渠道结果）；记录不存在或超出保留期时服务端返回 404。 */
export async function getTaskLog(id: number): Promise<TaskLogDetailDto> {
  const payload: unknown = await request<unknown>(`/api/task-logs/${id}`)
  return parseDetailResponse(payload, id)
}

// ---------------------------------------------------------------------------
// 手动触发通知（预览 / 确认执行 / 按请求 ID 查回）
// ---------------------------------------------------------------------------

/** 手动接口请求体校验失败（请求编号不合法等），不会发起网络请求。 */
export class InvalidTaskLogRequestError extends Error {
  constructor(message = '任务日志请求无效') {
    super(message)
    this.name = 'InvalidTaskLogRequestError'
  }
}

/** 手动接口请求选项：可中止（超时）与按会话归属处理 401。 */
export interface ManualNotificationRequestOptions {
  signal?: AbortSignal
  shouldTriggerUnauthorized?: () => boolean
}

const manualRequestOptions = (options: ManualNotificationRequestOptions) => ({
  ...(options.signal ? { signal: options.signal } : {}),
  ...(options.shouldTriggerUnauthorized
    ? { shouldTriggerUnauthorized: options.shouldTriggerUnauthorized }
    : {}),
})

const MANUAL_TASK_TYPE_SET: ReadonlySet<string> = new Set(MANUAL_NOTIFICATION_TASK_TYPES)

const isManualTaskType = (value: unknown): value is ManualNotificationTaskType =>
  typeof value === 'string' && MANUAL_TASK_TYPE_SET.has(value)

const isManualSkipReason = (value: unknown): value is ManualNotificationSkipReason =>
  value === 'disabled' || value === 'no_due_domains'

const isLocalDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

const PREVIEW_KEYS: ReadonlySet<string> = new Set([
  'task_type',
  'channel_ids',
  'channels',
  'target_local_date',
  'domain_count',
  'skip_reason',
  'confirm_token',
])
const PREVIEW_CHANNEL_KEYS: ReadonlySet<string> = new Set(['id', 'type', 'name', 'hint', 'content'])
const EXECUTE_RESPONSE_KEYS: ReadonlySet<string> = new Set(['task_log', 'replayed'])

const hasOnlyKeys = (value: UnknownRecord, allowed: ReadonlySet<string>): boolean =>
  Object.keys(value).every((key) => allowed.has(key))

/** 预览正文只接受契约内的纯文本字段，拒绝禁用地址、凭据或额外自由字段混入。 */
function isSafeNotificationContent(value: unknown): value is NotificationContent {
  return notificationContentSchema.safeParse(value).success
}

type PreviewChannelParseResult =
  { ok: true; value: ManualNotificationPreviewChannelDto } | { ok: false }

function parsePreviewChannel(value: unknown): PreviewChannelParseResult {
  if (!isRecord(value) || !hasOnlyKeys(value, PREVIEW_CHANNEL_KEYS)) return { ok: false }
  const { id, type, name, hint, content } = value
  if (!isPositiveId(id) || !isNotificationChannelType(type)) return { ok: false }
  if (typeof name !== 'string' || name.length === 0 || name.length > 200) return { ok: false }
  if (typeof hint !== 'string' || hint.length > 200) return { ok: false }
  if (content !== null && !isSafeNotificationContent(content)) return { ok: false }
  return {
    ok: true,
    value: {
      id,
      type,
      name,
      hint,
      content: content === null ? null : content,
    },
  }
}

/** 规范化渠道编号列表：1–20 个、严格升序的正整数且无重复。 */
function isNormalizedChannelIds(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > NOTIFICATION_CHANNEL_LIMIT) {
    return false
  }
  let previous = 0
  for (const id of value) {
    if (!isPositiveId(id) || id <= previous) return false
    previous = id
  }
  return true
}

function parseManualPreviewResponse(value: unknown): ManualNotificationPreviewDto {
  if (!isRecord(value) || !hasOnlyKeys(value, PREVIEW_KEYS)) {
    throw new InvalidTaskLogResponseError()
  }
  const {
    task_type: taskType,
    channel_ids: channelIds,
    channels,
    target_local_date: targetLocalDate,
    domain_count: domainCount,
    skip_reason: skipReason,
    confirm_token: confirmToken,
  } = value
  if (!isManualTaskType(taskType)) throw new InvalidTaskLogResponseError()
  if (!isNormalizedChannelIds(channelIds)) throw new InvalidTaskLogResponseError()
  if (
    !Array.isArray(channels) ||
    channels.length !== channelIds.length ||
    channels.length > NOTIFICATION_CHANNEL_LIMIT
  ) {
    throw new InvalidTaskLogResponseError()
  }
  const parsedChannels: ManualNotificationPreviewChannelDto[] = []
  for (let index = 0; index < channels.length; index += 1) {
    const parsed = parsePreviewChannel(channels[index])
    if (!parsed.ok || parsed.value.id !== channelIds[index]) {
      throw new InvalidTaskLogResponseError()
    }
    parsedChannels.push(parsed.value)
  }
  if (skipReason !== null && !isManualSkipReason(skipReason)) {
    throw new InvalidTaskLogResponseError()
  }
  if (targetLocalDate !== null && !isLocalDate(targetLocalDate)) {
    throw new InvalidTaskLogResponseError()
  }
  if (domainCount !== null && !isNonNegativeInt(domainCount)) {
    throw new InvalidTaskLogResponseError()
  }
  if (typeof confirmToken !== 'string' || !TASK_LOG_CONFIRM_TOKEN_PATTERN.test(confirmToken)) {
    throw new InvalidTaskLogResponseError()
  }
  const allContentNull = parsedChannels.every((channel) => channel.content === null)
  const allContentPresent = parsedChannels.every((channel) => channel.content !== null)
  if (taskType === 'manual_notification_test') {
    if (
      skipReason !== null ||
      targetLocalDate !== null ||
      domainCount !== null ||
      !allContentPresent
    ) {
      throw new InvalidTaskLogResponseError()
    }
  } else if (skipReason === 'disabled') {
    if (targetLocalDate !== null || domainCount !== null || !allContentNull) {
      throw new InvalidTaskLogResponseError()
    }
  } else if (skipReason === 'no_due_domains') {
    if (targetLocalDate === null || domainCount !== 0 || !allContentNull) {
      throw new InvalidTaskLogResponseError()
    }
  } else if (skipReason === null) {
    if (targetLocalDate === null || domainCount === null || domainCount < 1 || !allContentPresent) {
      throw new InvalidTaskLogResponseError()
    }
  } else {
    throw new InvalidTaskLogResponseError()
  }
  return {
    task_type: taskType,
    channel_ids: channelIds,
    channels: parsedChannels,
    target_local_date: targetLocalDate,
    domain_count: domainCount,
    skip_reason: skipReason,
    confirm_token: confirmToken,
  }
}

function parseManualTaskDetail(value: unknown): TaskLogDetailDto {
  const detail = parseDetailResponse(value)
  if (!isManualTaskType(detail.task_type) || detail.trigger_source !== 'manual') {
    throw new InvalidTaskLogResponseError()
  }
  return detail
}

function parseManualExecuteResponse(value: unknown): ManualNotificationExecuteDto {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, EXECUTE_RESPONSE_KEYS) ||
    typeof value.replayed !== 'boolean'
  ) {
    throw new InvalidTaskLogResponseError()
  }
  return {
    task_log: parseManualTaskDetail(value.task_log),
    replayed: value.replayed,
  }
}

/** 手动预览：只读，不写库、不发送；只发送任务类型与隐式渠道编号，不发送浏览器时区。 */
export async function previewManualNotification(
  input: ManualNotificationPreviewRequest,
  options: ManualNotificationRequestOptions = {},
): Promise<ManualNotificationPreviewDto> {
  const body: ManualNotificationPreviewRequest = {
    task_type: input.task_type,
    channel_ids: [...input.channel_ids],
  }
  const payload: unknown = await request<unknown>(MANUAL_NOTIFICATION_PREVIEW_PATH, {
    method: 'POST',
    body: JSON.stringify(body),
    ...manualRequestOptions(options),
  })
  return parseManualPreviewResponse(payload)
}

/** 确认执行：回传当前预览的类型、完整渠道 ID 列表、请求 ID 与确认令牌。 */
export async function executeManualNotification(
  input: ManualNotificationExecuteRequest,
  options: ManualNotificationRequestOptions = {},
): Promise<ManualNotificationExecuteDto> {
  const body: ManualNotificationExecuteRequest = {
    task_type: input.task_type,
    channel_ids: [...input.channel_ids],
    request_id: input.request_id,
    confirm_token: input.confirm_token,
  }
  const payload: unknown = await request<unknown>(MANUAL_NOTIFICATION_EXECUTE_PATH, {
    method: 'POST',
    body: JSON.stringify(body),
    ...manualRequestOptions(options),
  })
  return parseManualExecuteResponse(payload)
}

/** 按同一请求 ID 只读查回本次任务状态（最近 30 天）；不返回请求 ID 本身。 */
export async function lookupManualNotification(
  requestId: string,
  options: ManualNotificationRequestOptions = {},
): Promise<TaskLogDetailDto> {
  if (typeof requestId !== 'string' || !TASK_LOG_REQUEST_ID_PATTERN.test(requestId)) {
    throw new InvalidTaskLogRequestError('请求编号格式无效')
  }
  const payload: unknown = await request<unknown>(
    `${MANUAL_NOTIFICATION_REQUESTS_PATH}/${encodeURIComponent(requestId)}`,
    manualRequestOptions(options),
  )
  return parseManualTaskDetail(payload)
}
