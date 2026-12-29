import type {
  ManualNotificationPreviewDto,
  ManualNotificationPreviewRequest,
  ManualNotificationTaskType,
} from '@loom/contracts/task-logs'
import { InvalidTaskLogResponseError, type ManualNotificationRequestOptions } from '@/api/task-logs'
import { ApiError } from '@/api/client'
import { describeManualFailure } from './manual-notification-errors'
import {
  DEFAULT_MANUAL_TASK_TYPE,
  isPreviewForSelection,
  sortManualChannelIds,
} from './manual-notification-selection'
import {
  MANUAL_PREVIEW_DEBOUNCE_MS,
  MANUAL_PREVIEW_TIMEOUT_MS,
  ManualRequestAbortedError,
  ManualRequestTimeoutError,
  runBoundedRequest,
} from './manual-request'

export type ManualPreviewStatus = 'idle' | 'debouncing' | 'loading' | 'ready' | 'error'

export type ManualPreviewNotice = 'channels_changed' | 'confirmation_stale'

export interface ManualPreviewState {
  status: ManualPreviewStatus
  preview: ManualNotificationPreviewDto | null
  errorCode: string | null
  errorMessage: string | null
  notice: ManualPreviewNotice | null
}

export interface ManualPreviewAuthSnapshot {
  epoch: number
  isAuthenticated: boolean
}

export interface ManualPreviewDependencies {
  preview: (
    input: ManualNotificationPreviewRequest,
    options?: ManualNotificationRequestOptions,
  ) => Promise<ManualNotificationPreviewDto>
  getAuth: () => ManualPreviewAuthSnapshot
  /** 预览发现渠道已删除/停用时通知上层刷新只读渠道列表。 */
  onChannelsInvalid?: () => void
  debounceMs?: number
  timeoutMs?: number
}

export interface ManualPreviewInputOptions {
  /** 选择变化后是否自动防抖预览；后台渠道变更后的重建请传 false，强制用户重新预览。 */
  auto?: boolean
}

const INITIAL_PREVIEW_STATE: ManualPreviewState = {
  status: 'idle',
  preview: null,
  errorCode: null,
  errorMessage: null,
  notice: null,
}

/**
 * 手动预览状态机：只读请求、可选防抖、同一选择的多次请求严格仅采纳最后一次；
 * 选择/类型变化或渠道变更立即废弃旧预览与令牌；预览不持久化、不写日志。
 */
export function createManualPreviewController(deps: ManualPreviewDependencies) {
  const debounceMs = deps.debounceMs ?? MANUAL_PREVIEW_DEBOUNCE_MS
  const timeoutMs = deps.timeoutMs ?? MANUAL_PREVIEW_TIMEOUT_MS

  let enabled = true
  /** 是否处于已绑定的组件生命周期内；StrictMode 的清理只挂起，重新建立 effect 时恢复。 */
  let active = true
  let disposed = false
  let taskType: ManualNotificationTaskType = DEFAULT_MANUAL_TASK_TYPE
  let channelIds: number[] = []
  let generation = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let activeAbort: AbortController | null = null
  let state: ManualPreviewState = INITIAL_PREVIEW_STATE
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  const setState = (next: ManualPreviewState) => {
    if (disposed) return
    state = next
    notify()
  }

  const cancelScheduledAndActive = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (activeAbort !== null) {
      activeAbort.abort()
      activeAbort = null
    }
  }

  const isCurrentRequest = (requestGeneration: number, abort: AbortController) =>
    !disposed && active && enabled && requestGeneration === generation && activeAbort === abort

  const isCurrentStateIdle = () =>
    state.status === 'idle' &&
    state.preview === null &&
    state.errorCode === null &&
    state.errorMessage === null &&
    state.notice === null

  const failPreview = (error: unknown, requestGeneration: number) => {
    if (disposed || requestGeneration !== generation) return
    const code = error instanceof ApiError ? error.code : null
    let notice: ManualPreviewNotice | null = null
    if (code === 'channel_not_found' || code === 'channel_disabled') {
      notice = 'channels_changed'
      deps.onChannelsInvalid?.()
    } else if (code === 'confirmation_stale') {
      notice = 'confirmation_stale'
    }
    let errorCode: string | null = code
    if (errorCode === null) {
      if (error instanceof ManualRequestTimeoutError) errorCode = 'timeout'
      else if (error instanceof InvalidTaskLogResponseError) errorCode = 'invalid_response'
    }
    setState({
      status: 'error',
      preview: null,
      errorCode,
      errorMessage: describeManualFailure(error, '预览失败'),
      notice,
    })
  }

  const startPreview = () => {
    if (disposed || !active || !enabled) return
    const requestGeneration = generation
    const input: ManualNotificationPreviewRequest = {
      task_type: taskType,
      channel_ids: [...channelIds],
    }
    if (input.channel_ids.length === 0) {
      setState({ ...INITIAL_PREVIEW_STATE })
      return
    }

    const abort = new AbortController()
    activeAbort = abort
    const epoch = deps.getAuth().epoch
    setState({
      status: 'loading',
      preview: null,
      errorCode: null,
      errorMessage: null,
      notice: null,
    })

    void runBoundedRequest({
      timeoutMs,
      signal: abort.signal,
      invoke: (signal) =>
        deps.preview(input, {
          signal,
          shouldTriggerUnauthorized: () => {
            const auth = deps.getAuth()
            return auth.epoch === epoch && auth.isAuthenticated
          },
        }),
    })
      .then((preview) => {
        if (!isCurrentRequest(requestGeneration, abort)) return
        if (deps.getAuth().epoch !== epoch) {
          generation += 1
          cancelScheduledAndActive()
          setState({ ...INITIAL_PREVIEW_STATE })
          return
        }
        if (!isPreviewForSelection(preview, taskType, channelIds)) {
          failPreview(new InvalidTaskLogResponseError(), requestGeneration)
          return
        }
        setState({
          status: 'ready',
          preview,
          errorCode: null,
          errorMessage: null,
          notice: null,
        })
      })
      .catch((error: unknown) => {
        if (!isCurrentRequest(requestGeneration, abort)) return
        if (error instanceof ManualRequestAbortedError) return
        if (deps.getAuth().epoch !== epoch) {
          generation += 1
          cancelScheduledAndActive()
          setState({ ...INITIAL_PREVIEW_STATE })
          return
        }
        failPreview(error, requestGeneration)
      })
      .finally(() => {
        if (activeAbort === abort) activeAbort = null
      })
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const getSnapshot = () => state

  const setEnabled = (next: boolean) => {
    if (disposed) return
    if (next) {
      // 重新激活（包括 StrictMode 清理后的再次建立）只恢复生命周期，不自动重放旧预览。
      enabled = true
      active = true
      return
    }
    if (!enabled && !active) return
    enabled = false
    active = false
    generation += 1
    cancelScheduledAndActive()
    setState({ ...INITIAL_PREVIEW_STATE })
  }

  /**
   * 暂时挂起组件生命周期（卸载清理或 StrictMode 的 effect 清理）：
   * 立即作废令牌、取消防抖与在途请求并清空状态；同一控制器之后可由 setEnabled(true) 恢复。
   * 监听器由 useSyncExternalStore 自行取消订阅，这里不清空订阅集合。
   */
  const suspend = () => {
    if (disposed) return
    active = false
    generation += 1
    cancelScheduledAndActive()
    if (!isCurrentStateIdle()) {
      state = { ...INITIAL_PREVIEW_STATE }
      notify()
    } else {
      state = INITIAL_PREVIEW_STATE
    }
  }

  /**
   * 更新当前显式选择（任务类型与完整渠道 ID 列表）。
   * 选择变化立即作废旧预览与撤销在途请求；auto 为 true 时开启防抖自动预览。
   */
  const setInput = (
    nextTaskType: ManualNotificationTaskType,
    nextChannelIds: readonly number[],
    options: ManualPreviewInputOptions = {},
  ) => {
    if (disposed || !active) return
    const normalized = sortManualChannelIds(nextChannelIds)
    const same =
      taskType === nextTaskType &&
      channelIds.length === normalized.length &&
      channelIds.every((id, index) => id === normalized[index])
    if (same) return

    taskType = nextTaskType
    channelIds = normalized
    generation += 1
    cancelScheduledAndActive()
    const auto = options.auto ?? true
    if (channelIds.length === 0 || !enabled) {
      setState({ ...INITIAL_PREVIEW_STATE })
      return
    }
    if (!auto) {
      setState({ ...INITIAL_PREVIEW_STATE })
      return
    }
    setState({ ...INITIAL_PREVIEW_STATE, status: 'debouncing' })
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (disposed || !active || !enabled) return
      startPreview()
    }, debounceMs)
  }

  /** 显式预览：立即取消防抖与在途预览，按最新一次请求为准。 */
  const previewNow = () => {
    if (disposed || !active || !enabled) return
    generation += 1
    cancelScheduledAndActive()
    if (channelIds.length === 0) {
      setState({ ...INITIAL_PREVIEW_STATE })
      return
    }
    startPreview()
  }

  /** 渠道在后台被删除/停用/修改：废弃预览并提示必须重新预览确认，不自动重新预览。 */
  const invalidateForChannelChange = () => {
    if (disposed || !active) return
    generation += 1
    cancelScheduledAndActive()
    setState({ ...INITIAL_PREVIEW_STATE, notice: 'channels_changed' })
  }

  /** 服务端返回 confirmation_stale：废弃旧预览与令牌，提示重新预览确认。 */
  const invalidateForConfirmationStale = () => {
    if (disposed || !active) return
    generation += 1
    cancelScheduledAndActive()
    setState({ ...INITIAL_PREVIEW_STATE, notice: 'confirmation_stale' })
  }

  /** 显式开始新任务：清空预览、错误与提示，回到默认类型且不预选渠道。 */
  const reset = () => {
    if (disposed || !active) return
    generation += 1
    cancelScheduledAndActive()
    taskType = DEFAULT_MANUAL_TASK_TYPE
    channelIds = []
    setState({ ...INITIAL_PREVIEW_STATE })
  }

  const dispose = () => {
    if (disposed) return
    generation += 1
    cancelScheduledAndActive()
    disposed = true
    active = false
    listeners.clear()
  }

  return {
    subscribe,
    getSnapshot,
    setEnabled,
    suspend,
    setInput,
    previewNow,
    invalidateForChannelChange,
    invalidateForConfirmationStale,
    reset,
    dispose,
  }
}

export type ManualPreviewController = ReturnType<typeof createManualPreviewController>
