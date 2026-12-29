import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_CHANNEL_LIMIT,
  NOTIFICATION_CHANNEL_TYPES,
  NOTIFICATION_ERROR_CODES,
} from '@loom/contracts/notifications'
import {
  buildTaskLogOutcomeSummary,
  parseTaskLogChannels,
  parseTaskLogOutcomeSummary,
  parseTaskLogSteps,
  resolveTaskLogResult,
  taskLogFinishInputSchema,
  taskLogListQuerySchema,
  taskLogStartInputSchema,
  taskLogUnknownCutoff,
  TASK_LOG_DAY_MS,
  TASK_LOG_ERROR_CODES,
  TASK_LOG_FINAL_RESULTS,
  TASK_LOG_MAX_WINDOW_DAYS,
  TASK_LOG_MAX_WINDOW_MS,
  TASK_LOG_RANGE_DAYS,
  TASK_LOG_REASON_CODES,
  TASK_LOG_RESULTS,
  TASK_LOG_RUNNING_TIMEOUT_MS,
  TASK_LOG_RUNTIMES,
  TASK_LOG_STEPS_BY_TYPE,
  TASK_LOG_STORED_RESULTS,
  TASK_LOG_TASK_TYPES,
  TASK_LOG_TRIGGERS_BY_TYPE,
  TASK_LOG_TRIGGER_SOURCES,
} from '@loom/contracts/task-logs'

const autoStart = {
  task_type: 'notification_tick',
  trigger_source: 'schedule',
  runtime: 'worker',
} as const

const manualStart = {
  task_type: 'manual_notification_test',
  trigger_source: 'manual',
  runtime: 'node',
  request_id: 'request-0001',
} as const

const validSteps = [
  {
    name: 'expiry_scan',
    result: 'success',
    stats: { domain_count: 3, inserted: 2 },
  },
  { name: 'release_stuck', result: 'no_work', stats: { released: 0 } },
  {
    name: 'dispatch',
    result: 'skipped',
    reason_code: 'disabled',
    stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 2 },
  },
]

describe('task log contract constants', () => {
  it('keeps closed enums, task / trigger / step matrix and retention constants aligned', () => {
    expect(TASK_LOG_TASK_TYPES).toEqual([
      'notification_tick',
      'cleanup',
      'manual_notification_test',
      'manual_domain_expiry_reminder',
    ])
    expect(TASK_LOG_TRIGGER_SOURCES).toEqual(['schedule', 'startup', 'manual'])
    expect(TASK_LOG_RUNTIMES).toEqual(['node', 'worker'])
    expect(TASK_LOG_FINAL_RESULTS).toEqual(['success', 'no_work', 'skipped', 'partial', 'failed'])
    expect(TASK_LOG_STORED_RESULTS).toEqual(['running', ...TASK_LOG_FINAL_RESULTS])
    expect(TASK_LOG_RESULTS).toEqual([...TASK_LOG_STORED_RESULTS, 'unknown'])
    expect(TASK_LOG_TRIGGERS_BY_TYPE).toEqual({
      notification_tick: ['schedule'],
      cleanup: ['schedule', 'startup'],
      manual_notification_test: ['manual'],
      manual_domain_expiry_reminder: ['manual'],
    })
    expect(TASK_LOG_STEPS_BY_TYPE).toEqual({
      notification_tick: ['expiry_scan', 'release_stuck', 'dispatch'],
      cleanup: ['operation_log_cleanup', 'notification_record_cleanup', 'task_log_cleanup'],
      manual_notification_test: [],
      manual_domain_expiry_reminder: [],
    })
    expect(TASK_LOG_ERROR_CODES).toEqual([
      ...NOTIFICATION_ERROR_CODES,
      'settings_corrupted',
      'settings_unavailable',
      'timezone_corrupted',
      'timezone_unavailable',
      'storage_error',
    ])
    expect(TASK_LOG_REASON_CODES).toEqual([
      'disabled',
      'too_late',
      'already_reminded',
      'no_due_domains',
      'no_enabled_channels',
    ])
    expect(TASK_LOG_MAX_WINDOW_DAYS).toBe(30)
    expect(TASK_LOG_MAX_WINDOW_MS).toBe(30 * TASK_LOG_DAY_MS)
    expect(TASK_LOG_RANGE_DAYS).toEqual({ '7d': 7, '14d': 14, '30d': 30 })
    expect(TASK_LOG_RUNNING_TIMEOUT_MS).toBe(60 * 60 * 1000)
  })
})

describe('task log start input schema', () => {
  it('accepts every allowed task type / trigger pair and defaults nullable fields', () => {
    for (const taskType of TASK_LOG_TASK_TYPES) {
      for (const trigger of TASK_LOG_TRIGGERS_BY_TYPE[taskType]) {
        for (const runtime of TASK_LOG_RUNTIMES) {
          const parsed = taskLogStartInputSchema.safeParse({
            task_type: taskType,
            trigger_source: trigger,
            runtime,
            request_id: trigger === 'manual' ? 'request-0001' : undefined,
            planned_at: '2026-12-25T12:00:00.000Z',
          })
          expect(parsed.success).toBe(true)
          if (parsed.success) {
            expect(parsed.data).toEqual({
              task_type: taskType,
              trigger_source: trigger,
              runtime,
              request_id: trigger === 'manual' ? 'request-0001' : null,
              planned_at: '2026-12-25T12:00:00.000Z',
            })
          }
        }
      }
    }
    const parsed = taskLogStartInputSchema.parse(autoStart)
    expect(parsed).toEqual({ ...autoStart, planned_at: null, request_id: null })
  })

  it('rejects disallowed task / trigger pairs', () => {
    const cases: Record<string, unknown>[] = [
      { ...autoStart, trigger_source: 'startup' },
      { ...autoStart, trigger_source: 'manual', request_id: 'request-0001' },
      {
        task_type: 'cleanup',
        trigger_source: 'manual',
        runtime: 'node',
        request_id: 'request-0001',
      },
      { task_type: 'manual_notification_test', trigger_source: 'schedule', runtime: 'node' },
      { task_type: 'manual_domain_expiry_reminder', trigger_source: 'startup', runtime: 'node' },
    ]
    for (const value of cases) {
      expect(taskLogStartInputSchema.safeParse(value).success).toBe(false)
    }
  })

  it('requires a valid request_id for manual tasks and forbids it for automatic tasks', () => {
    const invalidManual: unknown[] = [
      { ...manualStart, request_id: undefined },
      { ...manualStart, request_id: null },
      { ...manualStart, request_id: '' },
      { ...manualStart, request_id: 'short' },
      { ...manualStart, request_id: `a${'b'.repeat(128)}` },
      { ...manualStart, request_id: 'request 0001' },
      { ...manualStart, request_id: 'request/0001' },
      { ...manualStart, request_id: 'request.0001' },
      { ...manualStart, request_id: '请求编号0001' },
      { ...manualStart, request_id: 'request-0001\n' },
      { ...manualStart, request_id: 12345678 },
    ]
    for (const value of invalidManual) {
      expect(taskLogStartInputSchema.safeParse(value).success).toBe(false)
    }
    for (const requestId of ['a'.repeat(8), 'A_b-9'.repeat(25) + 'xyz', 'a'.repeat(127) + 'Z']) {
      expect(
        taskLogStartInputSchema.safeParse({ ...manualStart, request_id: requestId }).success,
      ).toBe(true)
    }
    expect(
      taskLogStartInputSchema.safeParse({ ...autoStart, request_id: 'request-0001' }).success,
    ).toBe(false)
  })

  it('accepts only canonical UTC timestamps for planned_at', () => {
    for (const plannedAt of [
      null,
      '2026-12-25T12:00:00.000Z',
      '2026-02-28T23:59:59.999Z',
      '2024-02-29T00:00:00.000Z',
    ]) {
      expect(
        taskLogStartInputSchema.safeParse({ ...autoStart, planned_at: plannedAt }).success,
      ).toBe(true)
    }
    for (const plannedAt of [
      '2026-12-25T12:00:00Z',
      '2026-12-25T20:00:00.000+08:00',
      '2026-12-25T12:00:00.000z',
      '2026-12-25',
      '2026-12-25 12:00:00.000Z',
      '2026-02-30T00:00:00.000Z',
      '2026-13-01T00:00:00.000Z',
      '2026-12-25T24:00:00.000Z',
      '2026-12-25T12:00:00.0000Z',
      'not-a-date',
      '',
    ]) {
      expect(
        taskLogStartInputSchema.safeParse({ ...autoStart, planned_at: plannedAt }).success,
      ).toBe(false)
    }
  })

  it('rejects unknown keys and any raw / sensitive fields', () => {
    const forbidden = [
      { token: 'secret-token' },
      { url: 'https://example.invalid/hook' },
      { webhook_url: 'https://example.invalid/hook' },
      { secret: 'top-secret' },
      { name: 'My Channel' },
      { message: 'notification body' },
      { error: 'raw exception' },
      { stack: 'Error: at ...' },
      { started_at: '2026-12-25T12:00:00.000Z' },
      { finished_at: '2026-12-25T12:00:00.000Z' },
      { duration_ms: 1 },
      { result: 'running' },
      { domain_name: 'example.com' },
      { site_name: 'my-site' },
      { user_name: 'admin' },
    ]
    for (const extra of forbidden) {
      expect(taskLogStartInputSchema.safeParse({ ...autoStart, ...extra }).success).toBe(false)
    }
    for (const key of Object.keys(autoStart)) {
      const candidate: Record<string, unknown> = { ...autoStart }
      delete candidate[key]
      expect(taskLogStartInputSchema.safeParse(candidate).success).toBe(false)
    }
  })
})

describe('task log finish input schema', () => {
  it('accepts automatic tasks with bounded steps and defaults optional fields', () => {
    const parsed = taskLogFinishInputSchema.parse({
      task_type: 'notification_tick',
      result: 'success',
      steps: validSteps,
    })
    expect(parsed).toEqual({
      task_type: 'notification_tick',
      result: 'success',
      error_code: null,
      reason_code: null,
      target_local_date: null,
      domain_count: null,
      steps: [
        {
          name: 'expiry_scan',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { domain_count: 3, inserted: 2 },
        },
        {
          name: 'release_stuck',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { released: 0 },
        },
        {
          name: 'dispatch',
          result: 'skipped',
          error_code: null,
          reason_code: 'disabled',
          stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 2 },
        },
      ],
      channels: null,
    })

    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'partial',
        error_code: 'storage_error',
        steps: [
          { name: 'operation_log_cleanup', result: 'success', stats: { deleted: 2, batches: 1 } },
          {
            name: 'notification_record_cleanup',
            result: 'failed',
            error_code: 'storage_error',
          },
          {
            name: 'task_log_cleanup',
            result: 'partial',
            error_code: 'network',
            stats: { deleted: 1, batches: 2, complete: false },
          },
        ],
      }).success,
    ).toBe(true)
  })

  it('accepts manual tasks with channel results only and fixed status / error codes', () => {
    const parsed = taskLogFinishInputSchema.parse({
      task_type: 'manual_domain_expiry_reminder',
      result: 'success',
      target_local_date: '2026-12-24',
      domain_count: 2,
      channels: [
        { channel_id: 1, type: 'webhook', status: 'sent' },
        { channel_id: 2, type: 'telegram', status: 'sent' },
      ],
    })
    expect(parsed).toEqual({
      task_type: 'manual_domain_expiry_reminder',
      result: 'success',
      error_code: null,
      reason_code: null,
      target_local_date: '2026-12-24',
      domain_count: 2,
      steps: null,
      channels: [
        { channel_id: 1, type: 'webhook', status: 'sent', error_code: null },
        { channel_id: 2, type: 'telegram', status: 'sent', error_code: null },
      ],
    })
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'manual_domain_expiry_reminder',
        result: 'partial',
        target_local_date: '2026-12-24',
        domain_count: 2,
        channels: [
          { channel_id: 1, type: 'webhook', status: 'sent' },
          { channel_id: 2, type: 'telegram', status: 'failed', error_code: 'rate_limited' },
        ],
      }).success,
    ).toBe(true)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'manual_notification_test',
        result: 'failed',
        error_code: 'settings_unavailable',
        channels: null,
      }).success,
    ).toBe(true)
  })

  it('rejects running / unknown results and inconsistent error codes', () => {
    for (const result of ['running', 'unknown', 'done']) {
      expect(taskLogFinishInputSchema.safeParse({ task_type: 'cleanup', result }).success).toBe(
        false,
      )
    }
    for (const result of ['success', 'no_work']) {
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'cleanup',
          result,
          steps:
            result === 'success'
              ? [{ name: 'operation_log_cleanup', result: 'success' }]
              : undefined,
        }).success,
      ).toBe(true)
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'cleanup',
          result,
          steps:
            result === 'success'
              ? [{ name: 'operation_log_cleanup', result: 'success' }]
              : undefined,
          error_code: 'network',
        }).success,
      ).toBe(false)
    }
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'skipped',
        reason_code: 'disabled',
      }).success,
    ).toBe(true)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'skipped',
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'skipped',
        reason_code: 'disabled',
        error_code: 'network',
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({ task_type: 'cleanup', result: 'partial' }).success,
    ).toBe(true)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'partial',
        error_code: 'timezone_unavailable',
      }).success,
    ).toBe(true)
    expect(
      taskLogFinishInputSchema.safeParse({ task_type: 'cleanup', result: 'failed' }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'failed',
        error_code: 'settings_corrupted',
      }).success,
    ).toBe(true)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'failed',
        error_code: 'raw_sqlite_busy',
      }).success,
    ).toBe(false)
  })

  it('enforces the per-task-type steps / channels boundary and step allowlist', () => {
    const base = {
      task_type: 'notification_tick',
      result: 'success',
      steps: [{ name: 'expiry_scan', result: 'success' }],
    }
    expect(
      taskLogFinishInputSchema.safeParse({
        ...base,
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        ...base,
        steps: [{ name: 'operation_log_cleanup', result: 'success' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'success',
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'manual_notification_test',
        result: 'success',
        steps: [{ name: 'dispatch', result: 'success' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'success',
        steps: [{ name: 'expiry_scan', result: 'success' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'success',
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      }).success,
    ).toBe(false)
  })

  it('rejects malformed, duplicated or overlong step lists and invalid step fields', () => {
    const cases: unknown[] = [
      [],
      [
        { name: 'expiry_scan', result: 'success' },
        { name: 'expiry_scan', result: 'success' },
      ],
      [{ name: 'expiry_scan', result: 'running' }],
      [{ name: 'expiry_scan', result: 'unknown' }],
      [{ name: 'expiry_scan', result: 'failed' }],
      [{ name: 'expiry_scan', result: 'failed', error_code: null }],
      [{ name: 'expiry_scan', result: 'success', error_code: 'network' }],
      [{ name: 'expiry_scan', result: 'success', error_code: 'raw_error' }],
      [{ name: 'unknown_step', result: 'success' }],
      [{ name: 'expiry_scan', result: 'success', stats: { sent: -1 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { sent: 1.5 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { sent: Number.MAX_SAFE_INTEGER + 1 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { sent: '1' } }],
      [{ name: 'expiry_scan', result: 'success', stats: { processing_errors: -1 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { processing_errors: 1.5 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { exhausted: -1 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { exhausted: '1' } }],
      [{ name: 'expiry_scan', result: 'success', stats: { complete: 'yes' } }],
      [{ name: 'expiry_scan', result: 'success', stats: { raw: 1 } }],
      [{ name: 'expiry_scan', result: 'success', stats: { url: 'https://example.invalid' } }],
      [{ name: 'expiry_scan', result: 'success', message: 'free text' }],
      [{ name: 'expiry_scan', result: 'success', error: 'raw' }],
    ]
    for (const steps of cases) {
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'notification_tick',
          result: 'success',
          steps,
        }).success,
      ).toBe(false)
    }
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'success',
        steps: [{ name: 'expiry_scan', result: 'success', stats: {} }],
      }).success,
    ).toBe(true)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'success',
        steps: [{ name: 'expiry_scan', result: 'success', stats: null }],
      }).success,
    ).toBe(true)
  })

  it('rejects malformed, duplicated or overlong channel lists and invalid channel fields', () => {
    const base = { task_type: 'manual_notification_test', result: 'partial' }
    const manyChannels = Array.from({ length: NOTIFICATION_CHANNEL_LIMIT + 1 }, (_, index) => ({
      channel_id: index + 1,
      type: NOTIFICATION_CHANNEL_TYPES[0],
      status: 'sent',
    }))
    const cases: unknown[] = [
      [],
      manyChannels,
      [
        { channel_id: 1, type: 'webhook', status: 'sent' },
        { channel_id: 1, type: 'telegram', status: 'sent' },
      ],
      [{ channel_id: 1, type: 'smtp', status: 'sent' }],
      [{ channel_id: 1, type: 'webhook', status: 'unknown' }],
      [{ channel_id: 1, type: 'webhook', status: 'sent', error_code: 'network' }],
      [{ channel_id: 1, type: 'webhook', status: 'failed' }],
      [{ channel_id: 1, type: 'webhook', status: 'failed', error_code: null }],
      [{ channel_id: 1, type: 'webhook', status: 'failed', error_code: 'raw_error' }],
      [{ channel_id: 1, type: 'webhook', status: 'failed', error_code: 'http_error', url: 'x' }],
      [{ channel_id: 1, type: 'webhook', status: 'sent', name: 'private' }],
      [{ channel_id: 0, type: 'webhook', status: 'sent' }],
      [{ channel_id: -1, type: 'webhook', status: 'sent' }],
      [{ channel_id: 1.5, type: 'webhook', status: 'sent' }],
      [{ channel_id: Number.MAX_SAFE_INTEGER + 1, type: 'webhook', status: 'sent' }],
      [{ channel_id: '1', type: 'webhook', status: 'sent' }],
    ]
    for (const channels of cases) {
      expect(taskLogFinishInputSchema.safeParse({ ...base, channels }).success).toBe(false)
    }
    expect(
      taskLogFinishInputSchema.safeParse({
        ...base,
        channels: Array.from({ length: NOTIFICATION_CHANNEL_LIMIT }, (_, index) => ({
          channel_id: index + 1,
          type: NOTIFICATION_CHANNEL_TYPES[index % NOTIFICATION_CHANNEL_TYPES.length],
          status: index % 2 === 0 ? 'sent' : 'failed',
          ...(index % 2 === 0 ? {} : { error_code: NOTIFICATION_ERROR_CODES[0] }),
        })),
      }).success,
    ).toBe(true)
  })

  it('rejects timestamps, duration, request_id and raw extra fields in finish input', () => {
    for (const extra of [
      { finished_at: '2026-12-25T12:00:00.000Z' },
      { started_at: '2026-12-25T12:00:00.000Z' },
      { duration_ms: 10 },
      { request_id: 'request-0001' },
      { runtime: 'node' },
      { trigger_source: 'schedule' },
      { message: 'secret body' },
      { stack: 'Error: secret' },
      { url: 'https://example.invalid/token' },
      { token: 'secret' },
    ]) {
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'cleanup',
          result: 'success',
          steps: [{ name: 'operation_log_cleanup', result: 'success' }],
          ...extra,
        }).success,
      ).toBe(false)
    }
  })
})

describe('task log reasons, target date and structured outcome summary', () => {
  it('accepts explicit skip reasons, cleanup incomplete success/partial without fabricated errors, and partial channels without an error', () => {
    for (const reason_code of TASK_LOG_REASON_CODES) {
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'notification_tick',
          result: 'skipped',
          steps: [{ name: 'expiry_scan', result: 'skipped', reason_code }],
        }).success,
      ).toBe(true)
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'manual_domain_expiry_reminder',
          result: 'skipped',
          reason_code,
        }).success,
      ).toBe(true)
    }

    // 清理达到上限是 complete:false，不是凭空 storage_error；0 行成功与真失败可区分。
    const incompleteCleanup = taskLogFinishInputSchema.parse({
      task_type: 'cleanup',
      result: 'partial',
      steps: [
        {
          name: 'operation_log_cleanup',
          result: 'partial',
          stats: { deleted: 500, batches: 1, complete: false },
        },
      ],
    })
    expect(incompleteCleanup.error_code).toBeNull()
    expect(buildTaskLogOutcomeSummary(incompleteCleanup)).toMatchObject({
      deleted: 500,
      batches: 1,
      complete: false,
      reason_code: null,
    })
    const zeroCleanup = taskLogFinishInputSchema.parse({
      task_type: 'cleanup',
      result: 'success',
      steps: [
        {
          name: 'operation_log_cleanup',
          result: 'success',
          stats: { deleted: 0, batches: 1, complete: true },
        },
      ],
    })
    expect(buildTaskLogOutcomeSummary(zeroCleanup)).toMatchObject({
      deleted: 0,
      batches: 1,
      complete: true,
    })

    for (const error_code of [
      'settings_corrupted',
      'settings_unavailable',
      'timezone_corrupted',
      'timezone_unavailable',
    ] as const) {
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'notification_tick',
          result: 'failed',
          error_code,
        }).success,
      ).toBe(true)
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'notification_tick',
          result: 'partial',
          steps: [{ name: 'expiry_scan', result: 'failed', error_code }],
        }).success,
      ).toBe(true)
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'manual_notification_test',
          result: 'failed',
          error_code,
        }).success,
      ).toBe(true)
    }

    const partialChannels = taskLogFinishInputSchema.parse({
      task_type: 'manual_notification_test',
      result: 'partial',
      channels: [
        { channel_id: 1, type: 'webhook', status: 'sent' },
        { channel_id: 2, type: 'feishu', status: 'failed', error_code: 'http_error' },
      ],
    })
    expect(partialChannels.error_code).toBeNull()
    expect(buildTaskLogOutcomeSummary(partialChannels)).toMatchObject({
      sent: 1,
      failed: 1,
      target_local_date: null,
      domain_count: null,
    })
  })

  it('persists nominal target local dates for automatic and manual reminders, but forbids them on test notifications and cleanup', () => {
    const auto = taskLogFinishInputSchema.parse({
      task_type: 'notification_tick',
      result: 'success',
      target_local_date: '2026-12-24',
      steps: [
        {
          name: 'expiry_scan',
          result: 'success',
          stats: { domain_count: 3, inserted: 2 },
        },
      ],
    })
    expect(buildTaskLogOutcomeSummary(auto)).toMatchObject({
      target_local_date: '2026-12-24',
      domain_count: 3,
      inserted: 2,
    })
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'manual_notification_test',
        result: 'success',
        target_local_date: '2026-12-24',
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'cleanup',
        result: 'success',
        target_local_date: '2026-12-24',
        steps: [{ name: 'operation_log_cleanup', result: 'success' }],
      }).success,
    ).toBe(false)
    for (const target_local_date of [
      '2026-02-30',
      '2026-13-01',
      '2026-2-3',
      '2026-12-25T00:00:00Z',
      '',
    ]) {
      expect(
        taskLogFinishInputSchema.safeParse({
          task_type: 'manual_domain_expiry_reminder',
          result: 'skipped',
          reason_code: 'disabled',
          target_local_date,
        }).success,
      ).toBe(false)
    }
  })

  it('supports manual today summaries for no data, no enabled channels, disabled and success with hit count', () => {
    const noData = taskLogFinishInputSchema.parse({
      task_type: 'manual_domain_expiry_reminder',
      result: 'no_work',
      reason_code: 'no_due_domains',
      target_local_date: '2026-12-24',
      domain_count: 0,
    })
    expect(buildTaskLogOutcomeSummary(noData)).toMatchObject({
      reason_code: 'no_due_domains',
      target_local_date: '2026-12-24',
      domain_count: 0,
      sent: null,
      failed: null,
    })
    const noChannels = taskLogFinishInputSchema.parse({
      task_type: 'manual_domain_expiry_reminder',
      result: 'skipped',
      reason_code: 'no_enabled_channels',
      target_local_date: '2026-12-24',
      domain_count: 4,
    })
    expect(buildTaskLogOutcomeSummary(noChannels)).toMatchObject({
      reason_code: 'no_enabled_channels',
      target_local_date: '2026-12-24',
      domain_count: 4,
    })
    const disabled = taskLogFinishInputSchema.parse({
      task_type: 'manual_domain_expiry_reminder',
      result: 'skipped',
      reason_code: 'disabled',
    })
    expect(buildTaskLogOutcomeSummary(disabled)).toMatchObject({
      reason_code: 'disabled',
      target_local_date: null,
      domain_count: null,
    })
    const success = taskLogFinishInputSchema.parse({
      task_type: 'manual_domain_expiry_reminder',
      result: 'success',
      target_local_date: '2026-12-24',
      domain_count: 4,
      channels: [
        { channel_id: 1, type: 'webhook', status: 'sent' },
        { channel_id: 2, type: 'telegram', status: 'sent' },
      ],
    })
    expect(buildTaskLogOutcomeSummary(success)).toEqual({
      reason_code: null,
      target_local_date: '2026-12-24',
      domain_count: 4,
      inserted: null,
      released: null,
      exhausted: null,
      sent: 2,
      failed: 0,
      retried: null,
      expired: null,
      skipped: null,
      processing_errors: null,
      deleted: null,
      batches: null,
      complete: null,
    })
    // 成功必须带目标日与正命中数；失败可没有渠道但不能含成功渠道。
    for (const invalid of [
      {
        task_type: 'manual_domain_expiry_reminder',
        result: 'success',
        domain_count: 1,
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      },
      {
        task_type: 'manual_domain_expiry_reminder',
        result: 'success',
        target_local_date: '2026-12-24',
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      },
      {
        task_type: 'manual_domain_expiry_reminder',
        result: 'success',
        target_local_date: '2026-12-24',
        domain_count: 0,
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      },
      {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: null,
      },
      {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: [
          { channel_id: 1, type: 'webhook', status: 'sent' },
          { channel_id: 2, type: 'telegram', status: 'failed', error_code: 'timeout' },
        ],
      },
      {
        task_type: 'manual_notification_test',
        result: 'failed',
        error_code: 'network',
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      },
    ]) {
      expect(taskLogFinishInputSchema.safeParse(invalid).success).toBe(false)
    }
  })

  it('requires explicit reasons on skipped steps/tasks, derives tick summary stats from validated steps, and rejects unsupported reason/error names', () => {
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'success',
        steps: [{ name: 'expiry_scan', result: 'skipped' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'skipped',
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'skipped',
        steps: [{ name: 'expiry_scan', result: 'skipped', reason_code: 'raw reason text' }],
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'failed',
        error_code: 'config_corrupted_text',
      }).success,
    ).toBe(false)
    expect(
      taskLogFinishInputSchema.safeParse({
        task_type: 'notification_tick',
        result: 'skipped',
        reason_code: 'disabled',
        steps: [
          {
            name: 'expiry_scan',
            result: 'skipped',
            reason_code: 'too_late',
            stats: { domain_count: 2, inserted: 1 },
          },
        ],
      }).success,
    ).toBe(true)

    const tick = taskLogFinishInputSchema.parse({
      task_type: 'notification_tick',
      result: 'failed',
      error_code: 'timezone_corrupted',
      target_local_date: '2026-12-24',
      steps: [
        {
          name: 'expiry_scan',
          result: 'success',
          stats: { domain_count: 5, inserted: 3 },
        },
        {
          name: 'release_stuck',
          result: 'success',
          stats: { released: 2 },
        },
        {
          name: 'dispatch',
          result: 'partial',
          stats: { sent: 4, failed: 1, retried: 2, expired: 1, skipped: 3 },
        },
      ],
    })
    expect(buildTaskLogOutcomeSummary(tick)).toEqual({
      reason_code: null,
      target_local_date: '2026-12-24',
      domain_count: 5,
      inserted: 3,
      released: 2,
      exhausted: null,
      sent: 4,
      failed: 1,
      retried: 2,
      expired: 1,
      skipped: 3,
      processing_errors: null,
      deleted: null,
      batches: null,
      complete: null,
    })
  })

  it('sums cleanup deleted / batches, marks incomplete when any complete=false, and parses stored summaries strictly', () => {
    const cleanup = taskLogFinishInputSchema.parse({
      task_type: 'cleanup',
      result: 'partial',
      error_code: 'network',
      steps: [
        {
          name: 'operation_log_cleanup',
          result: 'success',
          stats: { deleted: 10, batches: 2, complete: true },
        },
        {
          name: 'notification_record_cleanup',
          result: 'success',
          stats: { deleted: 5, batches: 1, complete: true },
        },
        {
          name: 'task_log_cleanup',
          result: 'partial',
          stats: { deleted: 20, batches: 2, complete: false },
        },
      ],
    })
    const summary = buildTaskLogOutcomeSummary(cleanup)
    expect(summary).toMatchObject({ deleted: 35, batches: 5, complete: false })
    expect(parseTaskLogOutcomeSummary(JSON.stringify(summary))).toEqual(summary)
    const unknownComplete = taskLogFinishInputSchema.parse({
      task_type: 'cleanup',
      result: 'success',
      steps: [
        {
          name: 'notification_record_cleanup',
          result: 'success',
          stats: { deleted: 0 },
        },
      ],
    })
    expect(buildTaskLogOutcomeSummary(unknownComplete)).toMatchObject({
      deleted: 0,
      batches: null,
      complete: null,
    })
    // 旧版本存储的摘要缺少新增计数时按 null 读取，不改变既有字段。
    const { processing_errors, exhausted, ...legacySummary } = summary
    expect(processing_errors).toBeNull()
    expect(exhausted).toBeNull()
    expect(parseTaskLogOutcomeSummary(JSON.stringify(legacySummary))).toEqual({
      ...legacySummary,
      processing_errors: null,
      exhausted: null,
    })
    const secret = 'SECRET_SUMMARY_RAW'
    for (const raw of [
      '{not json',
      JSON.stringify({ ...summary, extra: secret }),
      JSON.stringify({ ...summary, reason_code: secret }),
      JSON.stringify({ ...summary, target_local_date: secret }),
      JSON.stringify({ ...summary, sent: -1 }),
      JSON.stringify({ ...summary, processing_errors: -1 }),
      JSON.stringify({ ...summary, exhausted: 1.5 }),
      JSON.stringify({ ...summary, deleted: '1' }),
    ]) {
      expect(() => parseTaskLogOutcomeSummary(raw)).toThrow('Corrupted task_log summary')
      try {
        parseTaskLogOutcomeSummary(raw)
      } catch (error) {
        expect(String(error)).not.toContain(secret)
      }
    }
  })
})

describe('task log storage parsing helpers', () => {
  it('round-trips valid steps and channels and normalizes defaults', () => {
    const normalized = taskLogFinishInputSchema.parse({
      task_type: 'notification_tick',
      result: 'success',
      steps: [{ name: 'expiry_scan', result: 'success', stats: { inserted: 1 } }],
    })
    expect(parseTaskLogSteps('notification_tick', JSON.stringify(normalized.steps))).toEqual([
      {
        name: 'expiry_scan',
        result: 'success',
        error_code: null,
        reason_code: null,
        stats: { inserted: 1 },
      },
    ])

    expect(
      parseTaskLogChannels(
        'manual_notification_test',
        JSON.stringify([
          { channel_id: 3, type: 'feishu', status: 'failed', error_code: 'timeout' },
        ]),
      ),
    ).toEqual([{ channel_id: 3, type: 'feishu', status: 'failed', error_code: 'timeout' }])
  })

  it('throws fixed errors without echoing corrupted payloads', () => {
    const secret = 'SECRET_RAW_BODY_TOKEN'
    const badSteps = [
      '{not json',
      JSON.stringify({ steps: [] }),
      JSON.stringify([]),
      JSON.stringify([{ name: 'operation_log_cleanup', result: 'success' }]),
      JSON.stringify([
        { name: 'expiry_scan', result: 'success' },
        { name: 'expiry_scan', result: 'success' },
      ]),
      JSON.stringify([{ name: 'expiry_scan', result: 'success', error: secret }]),
      JSON.stringify([{ name: 'expiry_scan', result: 'failed', error_code: 'bogus', raw: secret }]),
    ]
    for (const raw of badSteps) {
      expect(() => parseTaskLogSteps('notification_tick', raw)).toThrow('Corrupted task_log steps')
      try {
        parseTaskLogSteps('notification_tick', raw)
      } catch (error) {
        expect(String(error)).not.toContain(secret)
      }
    }
    expect(() =>
      parseTaskLogSteps(
        'notification_tick',
        JSON.stringify([{ name: 'operation_log_cleanup', result: 'success' }]),
      ),
    ).toThrow('Corrupted task_log steps')
    expect(() =>
      parseTaskLogSteps('cleanup', JSON.stringify([{ name: 'expiry_scan', result: 'success' }])),
    ).toThrow('Corrupted task_log steps')
    expect(() =>
      parseTaskLogSteps(
        'manual_notification_test',
        JSON.stringify([{ name: 'dispatch', result: 'success' }]),
      ),
    ).toThrow('Corrupted task_log steps')

    for (const raw of [
      '{not json',
      JSON.stringify({ channels: [] }),
      JSON.stringify([]),
      JSON.stringify([{ channel_id: 1, type: 'webhook', status: 'failed' }]),
      JSON.stringify([{ channel_id: 1, type: 'webhook', status: 'sent', token: secret }]),
    ]) {
      expect(() => parseTaskLogChannels('manual_notification_test', raw)).toThrow(
        'Corrupted task_log channels',
      )
      try {
        parseTaskLogChannels('manual_notification_test', raw)
      } catch (error) {
        expect(String(error)).not.toContain(secret)
      }
    }
    expect(() =>
      parseTaskLogChannels(
        'notification_tick',
        JSON.stringify([{ channel_id: 1, type: 'webhook', status: 'sent' }]),
      ),
    ).toThrow('Corrupted task_log channels')
  })
})

describe('task log unknown derivation', () => {
  const nowMs = Date.parse('2026-12-25T12:00:00.000Z')
  const cutoff = taskLogUnknownCutoff(nowMs)

  it('derives unknown only for running rows strictly older than the timeout cutoff', () => {
    expect(cutoff).toBe('2026-12-25T11:00:00.000Z')
    expect(taskLogUnknownCutoff(nowMs)).toBe(
      new Date(nowMs - TASK_LOG_RUNNING_TIMEOUT_MS).toISOString(),
    )
    expect(resolveTaskLogResult('running', '2026-12-25T10:59:59.999Z', cutoff)).toBe('unknown')
    expect(resolveTaskLogResult('running', cutoff, cutoff)).toBe('running')
    expect(resolveTaskLogResult('running', '2026-12-25T11:00:00.001Z', cutoff)).toBe('running')
    for (const result of TASK_LOG_FINAL_RESULTS) {
      expect(resolveTaskLogResult(result, '2020-01-01T00:00:00.000Z', cutoff)).toBe(result)
    }
  })
})

describe('task log list query schema', () => {
  it('applies defaults and accepts every filter independently or combined', () => {
    expect(taskLogListQuerySchema.parse({})).toEqual({
      range: '7d',
      page: 1,
      pageSize: 20,
    })
    expect(
      taskLogListQuerySchema.parse({
        range: 'today',
        type: 'manual_domain_expiry_reminder',
        trigger: 'manual',
        result: 'unknown',
        page: '2',
        pageSize: '100',
        tzOffset: '-480',
        ignored: 'value',
      }),
    ).toEqual({
      range: 'today',
      type: 'manual_domain_expiry_reminder',
      trigger: 'manual',
      result: 'unknown',
      page: 2,
      pageSize: 100,
      tzOffset: -480,
    })
    for (const range of ['today', '7d', '14d', '30d']) {
      expect(taskLogListQuerySchema.safeParse({ range }).success).toBe(true)
    }
    for (const result of TASK_LOG_RESULTS) {
      expect(taskLogListQuerySchema.safeParse({ result }).success).toBe(true)
    }
    for (const tzOffset of ['-840', '840', '0', 480, -480]) {
      expect(taskLogListQuerySchema.safeParse({ tzOffset }).success).toBe(true)
    }
  })

  it('rejects unknown bounds, malformed values and overflowing pagination offsets', () => {
    const cases: Record<string, string>[] = [
      { range: '1d' },
      { range: '31d' },
      { range: '' },
      { type: 'notification' },
      { trigger: 'cron' },
      { result: 'done' },
      { page: '0' },
      { page: '-1' },
      { page: '1.5' },
      { page: 'abc' },
      { pageSize: '0' },
      { pageSize: '101' },
      { pageSize: '1.5' },
      { pageSize: '' },
      { tzOffset: '841' },
      { tzOffset: '-841' },
      { tzOffset: '1.5' },
      { tzOffset: 'abc' },
      { page: String(Number.MAX_SAFE_INTEGER), pageSize: '100' },
      { page: '9007199254740992' },
    ]
    for (const query of cases) {
      expect(taskLogListQuerySchema.safeParse(query).success).toBe(false)
    }
  })
})
