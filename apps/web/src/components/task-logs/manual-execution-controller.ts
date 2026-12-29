import type { QueryClient } from '@tanstack/react-query'
import { NOTIFICATION_CHANNEL_LIMIT } from '@loom/contracts/notifications'
import {
  MANUAL_NOTIFICATION_TASK_TYPES,
  TASK_LOG_CONFIRM_TOKEN_PATTERN,
  TASK_LOG_REQUEST_ID_PATTERN,
  type ManualNotificationExecuteDto,
  type ManualNotificationExecuteRequest,
  type ManualNotificationTaskType,
  type TaskLogDetailDto,
} from '@loom/contracts/task-logs'
import { ApiError } from '@/api/client'
import {
  InvalidTaskLogRequestError,
  InvalidTaskLogResponseError,
  taskLogsQueryKey,
  type ManualNotificationRequestOptions,
} from '@/api/task-logs'
import { MANUAL_NOTIFICATION_ERROR_TEXT, describeManualFailure } from './manual-notification-errors'
import { canLookupManualRecord } from './manual-notification-result'
import { sortManualChannelIds } from './manual-notification-selection'
import {
  MANUAL_EXECUTE_TIMEOUT_MS,
  MANUAL_LOOKUP_TIMEOUT_MS,
  ManualRequestAbortedError,
  ManualRequestTimeoutError,
  runBoundedRequest,
} from './manual-request'

export type ManualExecutionPhase = 'executing' | 'uncertain' | 'detail' | 'error'

export type ManualExecutionUncertainReason =
  | 'timeout'
  | 'network'
  | 'result_unknown'
  | 'request_in_progress'
  | 'invalid_response'
  | 'result_mismatch'
  | 'aborted'
  | 'unknown'

export type ManualLookupStatus = 'idle' | 'loading' | 'not_found' | 'error'

export interface ManualLookupState {
  status: ManualLookupStatus
  errorCode: string | null
  errorMessage: string | null
}

export interface ManualExecutionRecord {
  /** 本次明确发送生成的独立请求 ID；查回与幂等重放始终使用同一 ID。 */
  requestId: string
  taskType: ManualNotificationTaskType
  channelIds: number[]
  phase: ManualExecutionPhase
  uncertainReason: ManualExecutionUncertainReason | null
  errorCode: string | null
  errorMessage: string | null
  /** 错误/待确认后是否允许用户显式「查询执行结果」；请求冲突等确定未执行时不允许。 */
  lookupAvailable: boolean
  detail: TaskLogDetailDto | null
  replayed: boolean
  lookup: ManualLookupState
}

export interface ManualExecutionSnapshot {
  record: ManualExecutionRecord | null
  staleNotice: boolean
}

export interface ManualExecutionAuthSnapshot {
  epoch: number
  isAuthenticated: boolean
}

export interface ManualExecutionDependencies {
  execute: (
    input: ManualNotificationExecuteRequest,
    options?: ManualNotificationRequestOptions,
  ) => Promise<ManualNotificationExecuteDto>
  lookup: (
    requestId: string,
    options?: ManualNotificationRequestOptions,
  ) => Promise<TaskLogDetailDto>
  generateRequestId: () => string
  getAuth: () => ManualExecutionAuthSnapshot
  executeTimeoutMs?: number
  lookupTimeoutMs?: number
  onRecordChange?: (snapshot: ManualExecutionSnapshot) => void
}

export interface ManualStartExecutionInput {
  taskType: ManualNotificationTaskType
  channelIds: readonly number[]
  confirmToken: string
}

export type ManualStartRejection =
  'busy' | 'existing_record' | 'invalid_input' | 'invalid_request_id' | 'unauthenticated'

export type ManualStartResult =
  | { accepted: true; requestId: string; completion: Promise<void> }
  | { accepted: false; reason: ManualStartRejection }

const EMPTY_SNAPSHOT: ManualExecutionSnapshot = { record: null, staleNotice: false }

const IDLE_LOOKUP: ManualLookupState = {
  status: 'idle',
  errorCode: null,
  errorMessage: null,
}

const LOOKUP_NOT_FOUND_MESSAGE =
  '最近 30 天内未查到该请求的执行记录；这不代表请求未发送，可能仍在处理中或记录尚未可用。可稍后再次查询，请勿重复发送。'

const IDLE_LOOKUP_NOT_FOUND: ManualLookupState = {
  status: 'not_found',
  errorCode: 'not_found',
  errorMessage: LOOKUP_NOT_FOUND_MESSAGE,
}

const DETAIL_MISMATCH_LOOKUP_MESSAGE =
  '查回的任务记录与本次任务不一致，未展示该记录；本次请求可能已执行，请勿重复发送，可再次查询执行结果。'

const DETAIL_MISMATCH_EXECUTE_MESSAGE =
  '服务端返回的任务记录与本次任务不一致，无法确认发送结果；本次请求可能已执行，请勿重复发送，可查询执行结果。'

const isManualTaskType = (value: unknown): value is ManualNotificationTaskType =>
  typeof value === 'string' && (MANUAL_NOTIFICATION_TASK_TYPES as readonly string[]).includes(value)

/** 严格校验显式渠道列表：1–20 个、正整数且不重复（完整、不静默去重）。 */
export function isValidManualChannelIdList(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > NOTIFICATION_CHANNEL_LIMIT) {
    return false
  }
  const seen = new Set<number>()
  for (const id of value) {
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || seen.has(id)) {
      return false
    }
    seen.add(id)
  }
  return true
}

export interface ExpectedManualTaskDetail {
  taskType: ManualNotificationTaskType
  channelIds: readonly number[]
  /** 已知的本次日志编号（如 running/unknown 详情）；存在时必须与查回记录一致。 */
  taskLogId?: number | null
}

/**
 * 执行响应与查回响应共用的严格归属校验：
 * 手动任务类型、触发来源、日志编号（已知时）与完整渠道 ID 集合必须全部匹配，
 * 渠道 ID 忽略顺序但拒绝多余、缺失、重复或错误编号。
 * running / unknown / no_work / skipped 及前置失败按后端契约允许没有渠道明细（channels:null）；
 * success / partial 必须带完整渠道明细。任何不匹配都不得展示为本次任务成功。
 */
export function isExpectedManualTaskDetail(
  detail: TaskLogDetailDto,
  expected: ExpectedManualTaskDetail,
): boolean {
  if (!isManualTaskType(detail.task_type) || detail.task_type !== expected.taskType) return false
  if (detail.trigger_source !== 'manual') return false
  if (!Number.isSafeInteger(detail.id) || detail.id < 1) return false
  if (expected.taskLogId !== undefined && expected.taskLogId !== null) {
    if (
      !Number.isSafeInteger(expected.taskLogId) ||
      expected.taskLogId < 1 ||
      detail.id !== expected.taskLogId
    ) {
      return false
    }
  }
  if (!isValidManualChannelIdList(expected.channelIds)) return false
  const expectedIds = sortManualChannelIds(expected.channelIds)
  if (detail.channels === null) {
    return detail.result !== 'success' && detail.result !== 'partial'
  }
  if (!Array.isArray(detail.channels)) return false
  const seen = new Set<number>()
  for (const channel of detail.channels) {
    if (typeof channel !== 'object' || channel === null) return false
    const id: unknown = channel.channel_id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || seen.has(id)) {
      return false
    }
    seen.add(id)
  }
  return seen.size === expectedIds.length && expectedIds.every((id) => seen.has(id))
}

function isValidStartInput(input: ManualStartExecutionInput): boolean {
  return (
    isManualTaskType(input.taskType) &&
    isValidManualChannelIdList(input.channelIds) &&
    typeof input.confirmToken === 'string' &&
    TASK_LOG_CONFIRM_TOKEN_PATTERN.test(input.confirmToken)
  )
}

/**
 * 手动触发执行状态机（内存、按会话作用域有效）：
 * - 每次明确发送创建独立请求 ID，同步占锁，一次触发只发一个 execute 请求；
 * - 不做自动重试、不持久化、不做离线排队重放；
 * - 超时/断连/result_unknown/request_in_progress 只进入待确认状态，不宣称为成功或失败；
 * - 任何可能留痕的结果都会失效任务日志缓存（保留筛选、分页与现有查询键）；
 * - 查询执行结果只在用户显式点击时用同一请求 ID 只读发起，不自动轮询；
 * - 会话切换立即隐藏并中止旧会话的记录与请求，旧会话迟到的 401 不会踢掉新会话。
 */
export function createManualExecutionStore(deps: ManualExecutionDependencies) {
  const executeTimeoutMs = deps.executeTimeoutMs ?? MANUAL_EXECUTE_TIMEOUT_MS
  const lookupTimeoutMs = deps.lookupTimeoutMs ?? MANUAL_LOOKUP_TIMEOUT_MS

  let sessionEpoch: number | null = null
  let record: ManualExecutionRecord | null = null
  let staleNotice = false
  let snapshot: ManualExecutionSnapshot = EMPTY_SNAPSHOT
  let recordToken = 0
  let lookupAbort: AbortController | null = null
  let executeCancel: AbortController | null = null
  const listeners = new Set<() => void>()

  const notify = () => {
    snapshot = { record, staleNotice }
    deps.onRecordChange?.(snapshot)
    for (const listener of [...listeners]) listener()
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const getSnapshot = (epoch: number): ManualExecutionSnapshot =>
    sessionEpoch === epoch ? snapshot : EMPTY_SNAPSHOT

  const syncEpoch = (epoch: number) => {
    if (sessionEpoch === epoch) return
    sessionEpoch = epoch
    recordToken += 1
    lookupAbort?.abort()
    lookupAbort = null
    executeCancel?.abort()
    executeCancel = null
    const changed = record !== null || staleNotice
    record = null
    staleNotice = false
    if (changed) notify()
  }

  const isCurrentRecord = (token: number, epoch: number) => {
    if (token !== recordToken || sessionEpoch !== epoch) return false
    return deps.getAuth().epoch === epoch
  }

  const shouldTriggerUnauthorized = (epoch: number) => () => {
    const auth = deps.getAuth()
    return auth.isAuthenticated && auth.epoch === epoch && sessionEpoch === epoch
  }

  const invalidateTaskLogs = async (queryClient: QueryClient) => {
    try {
      // 只失效任务日志前缀，不修改筛选/分页，也不清空其它查询缓存。
      await queryClient.invalidateQueries({ queryKey: taskLogsQueryKey })
    } catch {
      // 刷新失败不回滚或改写已确认的执行结果；缓存已标记失效，下次进入会重新获取。
    }
  }

  const updateCurrentRecord = (
    token: number,
    epoch: number,
    updater: (current: ManualExecutionRecord) => ManualExecutionRecord | null,
  ): ManualExecutionRecord | null => {
    if (!isCurrentRecord(token, epoch)) return null
    const current = record
    if (current === null) return null
    const next = updater(current)
    record = next
    notify()
    return next
  }

  const handleExecuteFailure = async (params: {
    error: unknown
    token: number
    epoch: number
    queryClient: QueryClient
  }) => {
    const { error, token, epoch, queryClient } = params
    if (!isCurrentRecord(token, epoch)) return

    const apiError = error instanceof ApiError ? error : null
    const code = apiError?.code ?? null

    if (
      apiError !== null &&
      (code === 'confirmation_stale' || code === 'channel_not_found' || code === 'channel_disabled')
    ) {
      // 旧确认已失效：废弃记录并提示重新预览；服务器可能已写入失败留痕，刷新列表。
      record = null
      staleNotice = true
      notify()
      await invalidateTaskLogs(queryClient)
      return
    }

    if (apiError !== null && code === 'request_in_progress') {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'uncertain',
        uncertainReason: 'request_in_progress',
        errorCode: code,
        errorMessage: MANUAL_NOTIFICATION_ERROR_TEXT.request_in_progress,
        lookupAvailable: true,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    if (apiError !== null && code === 'request_conflict') {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'error',
        uncertainReason: null,
        errorCode: 'request_conflict',
        errorMessage: MANUAL_NOTIFICATION_ERROR_TEXT.request_conflict,
        lookupAvailable: false,
        detail: null,
        lookup: IDLE_LOOKUP,
      }))
      return
    }

    if (apiError !== null && apiError.status === 401) {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'error',
        uncertainReason: null,
        errorCode: 'unauthorized',
        errorMessage: '登录状态已失效，请重新登录后重试',
        lookupAvailable: false,
        detail: null,
        lookup: IDLE_LOOKUP,
      }))
      return
    }

    if (apiError !== null && code === 'invalid_input') {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'error',
        uncertainReason: null,
        errorCode: 'invalid_input',
        errorMessage: describeManualFailure(error, '执行请求失败'),
        lookupAvailable: false,
        detail: null,
        lookup: IDLE_LOOKUP,
      }))
      return
    }

    if (apiError !== null && code === 'result_unknown') {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'uncertain',
        uncertainReason: 'result_unknown',
        errorCode: code,
        errorMessage: MANUAL_NOTIFICATION_ERROR_TEXT.result_unknown,
        lookupAvailable: true,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    if (error instanceof ManualRequestTimeoutError) {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'uncertain',
        uncertainReason: 'timeout',
        errorCode: 'timeout',
        errorMessage: describeManualFailure(error, '执行请求失败'),
        lookupAvailable: true,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    if (error instanceof ManualRequestAbortedError) {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'uncertain',
        uncertainReason: 'aborted',
        errorCode: 'aborted',
        errorMessage: '等待执行结果的过程被中断，无法确认发送结果',
        lookupAvailable: true,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    if (apiError !== null) {
      // 其它服务端错误（设置/时区/存储等）可能已在服务端留下失败日志，不自动重试也不宣称未执行。
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'error',
        uncertainReason: null,
        errorCode: apiError.code,
        errorMessage: describeManualFailure(apiError, '执行请求失败'),
        lookupAvailable: true,
        detail: null,
        lookup: IDLE_LOOKUP,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    if (error instanceof InvalidTaskLogRequestError) {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'error',
        uncertainReason: null,
        errorCode: 'invalid_input',
        errorMessage: describeManualFailure(error, '执行请求失败'),
        lookupAvailable: false,
        detail: null,
        lookup: IDLE_LOOKUP,
      }))
      return
    }

    const isInvalidResponse = error instanceof InvalidTaskLogResponseError
    const isAbortLike = error instanceof Error && error.name === 'AbortError'
    const uncertainReason: ManualExecutionUncertainReason = isInvalidResponse
      ? 'invalid_response'
      : isAbortLike
        ? 'aborted'
        : 'network'
    const errorCode = isInvalidResponse ? 'invalid_response' : isAbortLike ? 'aborted' : null
    updateCurrentRecord(token, epoch, (current) => ({
      ...current,
      phase: 'uncertain',
      uncertainReason,
      errorCode,
      errorMessage: describeManualFailure(error, '执行请求失败'),
      lookupAvailable: true,
    }))
    await invalidateTaskLogs(queryClient)
  }

  const runExecute = async (params: {
    requestId: string
    taskType: ManualNotificationTaskType
    channelIds: number[]
    confirmToken: string
    token: number
    epoch: number
    cancel: AbortController
    queryClient: QueryClient
  }) => {
    const { requestId, taskType, channelIds, confirmToken, token, epoch, cancel, queryClient } =
      params

    let response: ManualNotificationExecuteDto | undefined
    let failure: unknown
    let failed = false
    try {
      response = await runBoundedRequest({
        timeoutMs: executeTimeoutMs,
        signal: cancel.signal,
        invoke: (signal) =>
          deps.execute(
            {
              task_type: taskType,
              channel_ids: [...channelIds],
              request_id: requestId,
              confirm_token: confirmToken,
            },
            {
              signal,
              shouldTriggerUnauthorized: shouldTriggerUnauthorized(epoch),
            },
          ),
      })
    } catch (error) {
      failed = true
      failure = error
    }

    if (executeCancel === cancel) executeCancel = null

    if (!isCurrentRecord(token, epoch)) return

    if (!failed && response !== undefined) {
      if (!isExpectedManualTaskDetail(response.task_log, { taskType, channelIds })) {
        // 返回了其它任务/渠道的记录：执行可能已经发生，不展示错配记录也不自动重发。
        updateCurrentRecord(token, epoch, (current) => ({
          ...current,
          phase: 'uncertain',
          uncertainReason: 'result_mismatch',
          errorCode: 'invalid_response',
          errorMessage: DETAIL_MISMATCH_EXECUTE_MESSAGE,
          lookupAvailable: true,
          detail: null,
          replayed: false,
          lookup: IDLE_LOOKUP,
        }))
        await invalidateTaskLogs(queryClient)
        return
      }
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'detail',
        uncertainReason: null,
        errorCode: null,
        errorMessage: null,
        lookupAvailable: false,
        detail: response.task_log,
        replayed: response.replayed,
        lookup: IDLE_LOOKUP,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    await handleExecuteFailure({ error: failure, token, epoch, queryClient })
  }

  const startExecution = (
    input: ManualStartExecutionInput,
    queryClient: QueryClient,
  ): ManualStartResult => {
    const auth = deps.getAuth()
    if (!auth.isAuthenticated) return { accepted: false, reason: 'unauthenticated' }
    syncEpoch(auth.epoch)
    if (!isValidStartInput(input)) return { accepted: false, reason: 'invalid_input' }
    if (record !== null) {
      return {
        accepted: false,
        reason: record.phase === 'executing' ? 'busy' : 'existing_record',
      }
    }

    let requestId: string
    try {
      requestId = deps.generateRequestId()
    } catch {
      return { accepted: false, reason: 'invalid_request_id' }
    }
    if (typeof requestId !== 'string' || !TASK_LOG_REQUEST_ID_PATTERN.test(requestId)) {
      return { accepted: false, reason: 'invalid_request_id' }
    }

    const channelIds = sortManualChannelIds(input.channelIds)
    const token = recordToken + 1
    recordToken = token
    const cancel = new AbortController()
    executeCancel = cancel
    record = {
      requestId,
      taskType: input.taskType,
      channelIds,
      phase: 'executing',
      uncertainReason: null,
      errorCode: null,
      errorMessage: null,
      lookupAvailable: false,
      detail: null,
      replayed: false,
      lookup: IDLE_LOOKUP,
    }
    notify()

    const completion = runExecute({
      requestId,
      taskType: input.taskType,
      channelIds,
      confirmToken: input.confirmToken,
      token,
      epoch: auth.epoch,
      cancel,
      queryClient,
    })
    return { accepted: true, requestId, completion }
  }

  const runLookup = async (params: {
    requestId: string
    taskType: ManualNotificationTaskType
    channelIds: number[]
    expectedLogId: number | null
    token: number
    epoch: number
    abort: AbortController
    queryClient: QueryClient
  }) => {
    const { requestId, taskType, channelIds, expectedLogId, token, epoch, abort, queryClient } =
      params
    let detail: TaskLogDetailDto | undefined
    let failure: unknown
    let failed = false
    try {
      detail = await runBoundedRequest({
        timeoutMs: lookupTimeoutMs,
        signal: abort.signal,
        invoke: (signal) =>
          deps.lookup(requestId, {
            signal,
            shouldTriggerUnauthorized: shouldTriggerUnauthorized(epoch),
          }),
      })
    } catch (error) {
      failed = true
      failure = error
    }

    if (lookupAbort === abort) lookupAbort = null
    if (!isCurrentRecord(token, epoch)) return

    if (!failed && detail !== undefined) {
      if (
        !isExpectedManualTaskDetail(detail, {
          taskType,
          channelIds,
          taskLogId: expectedLogId,
        })
      ) {
        updateCurrentRecord(token, epoch, (current) => ({
          ...current,
          lookup: {
            status: 'error',
            errorCode: 'invalid_response',
            errorMessage: DETAIL_MISMATCH_LOOKUP_MESSAGE,
          },
        }))
        return
      }
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        phase: 'detail',
        uncertainReason: null,
        errorCode: null,
        errorMessage: null,
        lookupAvailable: false,
        detail,
        lookup: IDLE_LOOKUP,
      }))
      await invalidateTaskLogs(queryClient)
      return
    }

    if (failure instanceof ManualRequestAbortedError) return

    if (failure instanceof ApiError && (failure.code === 'not_found' || failure.status === 404)) {
      updateCurrentRecord(token, epoch, (current) => ({
        ...current,
        lookup: IDLE_LOOKUP_NOT_FOUND,
      }))
      return
    }

    let errorCode: string | null = null
    if (failure instanceof ApiError) errorCode = failure.code
    else if (failure instanceof ManualRequestTimeoutError) errorCode = 'timeout'
    else if (failure instanceof InvalidTaskLogResponseError) errorCode = 'invalid_response'
    else if (failure instanceof Error && failure.name === 'AbortError') errorCode = 'aborted'
    updateCurrentRecord(token, epoch, (current) => ({
      ...current,
      lookup: {
        status: 'error',
        errorCode,
        errorMessage: describeManualFailure(failure, '查询执行结果失败'),
      },
    }))
  }

  const lookup = (queryClient: QueryClient): boolean => {
    const auth = deps.getAuth()
    if (!auth.isAuthenticated) return false
    syncEpoch(auth.epoch)
    const current = record
    if (current === null) return false
    if (!canLookupManualRecord(current)) return false
    if (current.lookup.status === 'loading') return false

    const token = recordToken
    const abort = new AbortController()
    lookupAbort?.abort()
    lookupAbort = abort
    record = { ...current, lookup: { status: 'loading', errorCode: null, errorMessage: null } }
    notify()

    void runLookup({
      requestId: current.requestId,
      taskType: current.taskType,
      channelIds: current.channelIds,
      expectedLogId: current.detail?.id ?? null,
      token,
      epoch: auth.epoch,
      abort,
      queryClient,
    })
    return true
  }

  const startNewTask = (): boolean => {
    syncEpoch(deps.getAuth().epoch)
    if (record?.phase === 'executing') return false
    recordToken += 1
    lookupAbort?.abort()
    lookupAbort = null
    const changed = record !== null || staleNotice
    record = null
    staleNotice = false
    if (changed) notify()
    return true
  }

  const acknowledgeStaleNotice = () => {
    if (!staleNotice) return
    staleNotice = false
    notify()
  }

  return {
    subscribe,
    getSnapshot,
    syncEpoch,
    startExecution,
    lookup,
    startNewTask,
    acknowledgeStaleNotice,
  }
}

export type ManualExecutionStore = ReturnType<typeof createManualExecutionStore>
