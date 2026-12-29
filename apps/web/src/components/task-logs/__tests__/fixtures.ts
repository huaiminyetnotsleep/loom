import type {
  ManualNotificationPreviewDto,
  TaskLogChannelResult,
  TaskLogDetailDto,
  TaskLogOutcomeSummaryDto,
  TaskLogStep,
  TaskLogSummaryDto,
} from '@loom/contracts/task-logs'

export interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export const makeTaskLogSummaryFields = (
  overrides: Partial<TaskLogOutcomeSummaryDto> = {},
): TaskLogOutcomeSummaryDto => ({
  reason_code: null,
  target_local_date: '2026-12-25',
  domain_count: 3,
  inserted: 2,
  released: 0,
  exhausted: 0,
  sent: 2,
  failed: 0,
  retried: 0,
  expired: 0,
  skipped: 0,
  processing_errors: 0,
  deleted: null,
  batches: null,
  complete: null,
  ...overrides,
})

export const makeNotificationTickSteps = (): TaskLogStep[] => [
  {
    name: 'expiry_scan',
    result: 'success',
    error_code: null,
    reason_code: null,
    stats: { domain_count: 3, inserted: 2 },
  },
  {
    name: 'release_stuck',
    result: 'success',
    error_code: null,
    reason_code: null,
    stats: { released: 0, exhausted: 0 },
  },
  {
    name: 'dispatch',
    result: 'success',
    error_code: null,
    reason_code: null,
    stats: {
      sent: 2,
      failed: 0,
      retried: 0,
      expired: 0,
      skipped: 0,
      processing_errors: 0,
    },
  },
]

/** 任务日志测试数据：默认一条通知任务成功记录。 */
export function makeTaskLogSummary(overrides: Partial<TaskLogSummaryDto> = {}): TaskLogSummaryDto {
  return {
    id: 501,
    task_type: 'notification_tick',
    trigger_source: 'schedule',
    runtime: 'worker',
    result: 'success',
    error_code: null,
    planned_at: '2026-12-25T12:00:00.000Z',
    started_at: '2026-12-25T12:00:00.000Z',
    finished_at: '2026-12-25T12:00:02.500Z',
    duration_ms: 2500,
    summary: makeTaskLogSummaryFields(),
    ...overrides,
  }
}

export function makeTaskLogDetail(overrides: Partial<TaskLogDetailDto> = {}): TaskLogDetailDto {
  return {
    ...makeTaskLogSummary(),
    steps: makeNotificationTickSteps(),
    channels: null,
    ...overrides,
  }
}

export function makeManualPreview(
  ids: readonly number[],
  overrides: Partial<ManualNotificationPreviewDto> = {},
): ManualNotificationPreviewDto {
  const type = overrides.task_type ?? 'manual_notification_test'
  const skip = overrides.skip_reason ?? null
  return {
    task_type: type,
    channel_ids: [...ids].sort((first, second) => first - second),
    channels: ids.map((id) => ({
      id,
      type: 'webhook' as const,
      name: `渠道 ${id}`,
      hint: `hint-${id}`,
      content: skip === null ? { title: `标题 ${id}`, lines: [`内容 ${id}`] } : null,
    })),
    target_local_date: type === 'manual_domain_expiry_reminder' ? '2026-12-29' : null,
    domain_count: type === 'manual_domain_expiry_reminder' && skip !== 'disabled' ? 2 : null,
    skip_reason: skip,
    confirm_token: `v1.${'B'.repeat(43)}`,
    ...overrides,
  }
}

export function makeManualTestDetail(
  channels: readonly TaskLogChannelResult[],
  overrides: Partial<TaskLogDetailDto> = {},
): TaskLogDetailDto {
  return makeTaskLogDetail({
    task_type: 'manual_notification_test',
    trigger_source: 'manual',
    runtime: 'worker',
    result: 'success',
    error_code: null,
    summary: makeTaskLogSummaryFields({
      target_local_date: null,
      domain_count: null,
      sent: 2,
      failed: 0,
    }),
    steps: null,
    channels: [...channels],
    ...overrides,
  })
}
