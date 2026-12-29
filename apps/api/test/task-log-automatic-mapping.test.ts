import { describe, expect, it } from 'vitest'
import {
  buildTaskLogOutcomeSummary,
  taskLogFinishInputSchema,
  type TaskLogStep,
  type TaskLogStepName,
} from '@loom/contracts/task-logs'
import {
  cleanupFinishInput,
  notificationTickFinishInput,
  plannedAtFromMs,
} from '../src/modules/task-logs/automatic.js'
import type {
  NotificationTickDiagnostics,
  NotificationDispatchDiagnosticResult,
} from '../src/modules/notifications/scheduled.js'
import type { DomainExpiryScanDetailedResult } from '../src/modules/notifications/expiry-scan.js'

const TARGET = '2026-12-27'

const completedDispatch = {
  status: 'completed',
  sent: 0,
  failed: 0,
  retried: 0,
  expired: 0,
  skipped: 0,
  processing_errors: 0,
} as const satisfies NotificationDispatchDiagnosticResult

const releaseZero = { status: 'completed', released: 0, exhausted: 0 } as const
const expiryCompleted = (
  overrides: Partial<Extract<DomainExpiryScanDetailedResult, { status: 'completed' }>> = {},
): DomainExpiryScanDetailedResult => ({
  status: 'completed',
  localDate: TARGET,
  domainCount: 0,
  inserted: 0,
  enabledChannels: 1,
  ...overrides,
})

const diagnostics = (
  expiryScan: DomainExpiryScanDetailedResult,
  dispatch: NotificationDispatchDiagnosticResult = completedDispatch,
  releaseStuck: NotificationTickDiagnostics['releaseStuck'] = releaseZero,
): NotificationTickDiagnostics => ({ expiryScan, releaseStuck, dispatch })

const finish = (input: ReturnType<typeof notificationTickFinishInput>) =>
  taskLogFinishInputSchema.parse(input)

const step = (
  name: TaskLogStepName,
  result: TaskLogStep['result'],
  extra: Pick<TaskLogStep, 'error_code' | 'reason_code' | 'stats'> = {
    error_code: null,
    reason_code: null,
    stats: null,
  },
): TaskLogStep => ({ name, result, ...extra })

describe('automatic task log result mapping (pure)', () => {
  it('validates planned timestamps strictly and keeps invalid values as null', () => {
    expect(plannedAtFromMs(Date.parse('2026-12-27T11:00:00.000Z'))).toBe('2026-12-27T11:00:00.000Z')
    expect(plannedAtFromMs(0)).toBe('1970-01-01T00:00:00.000Z')
    for (const invalid of [
      undefined,
      null,
      '2026-12-27T11:00:00.000Z',
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1.5,
      9e15,
    ]) {
      expect(plannedAtFromMs(invalid)).toBeNull()
    }
  })

  it('maps notification tick expiry states, nominal target date, channel conflict and disabled skips', () => {
    const noWork = finish(notificationTickFinishInput(diagnostics(expiryCompleted())))
    expect(noWork).toMatchObject({ result: 'no_work', error_code: null, reason_code: null })
    const noWorkSummary = buildTaskLogOutcomeSummary(noWork)
    expect(noWorkSummary).toMatchObject({
      reason_code: null,
      target_local_date: TARGET,
      domain_count: 0,
      inserted: 0,
      released: 0,
      sent: 0,
      failed: 0,
      retried: 0,
      expired: 0,
      skipped: 0,
    })

    // 入队 0 且确有启用渠道（并发冲突）不是「没有启用渠道」，也不能算成功或跳过。
    const conflict = finish(
      notificationTickFinishInput(
        diagnostics(expiryCompleted({ domainCount: 2, inserted: 0, enabledChannels: 2 })),
      ),
    )
    expect(conflict.result).toBe('no_work')
    expect(conflict.steps?.[0]).toEqual({
      name: 'expiry_scan',
      result: 'no_work',
      error_code: null,
      reason_code: null,
      stats: { domain_count: 2, inserted: 0 },
    })

    const noChannels = finish(
      notificationTickFinishInput(
        diagnostics(expiryCompleted({ domainCount: 2, inserted: 0, enabledChannels: 0 })),
      ),
    )
    expect(noChannels).toMatchObject({
      result: 'skipped',
      reason_code: 'no_enabled_channels',
      target_local_date: TARGET,
    })
    expect(noChannels.steps?.[0]).toMatchObject({
      name: 'expiry_scan',
      result: 'skipped',
      reason_code: 'no_enabled_channels',
      stats: { domain_count: 2, inserted: 0 },
    })

    const disabled = finish(
      notificationTickFinishInput(
        diagnostics(
          { status: 'skipped', reason: 'disabled' },
          { status: 'skipped', reason: 'disabled' },
        ),
      ),
    )
    expect(disabled).toMatchObject({
      result: 'skipped',
      reason_code: 'disabled',
      target_local_date: null,
      error_code: null,
    })
    const disabledSummary = buildTaskLogOutcomeSummary(disabled)
    expect(disabledSummary).toMatchObject({
      reason_code: 'disabled',
      target_local_date: null,
      domain_count: null,
      inserted: null,
      released: 0,
      sent: null,
    })

    for (const reason of ['too_late', 'already_reminded', 'no_due_domains'] as const) {
      const input = finish(
        notificationTickFinishInput(diagnostics({ status: 'skipped', reason, localDate: TARGET })),
      )
      expect(input).toMatchObject({
        result: 'skipped',
        reason_code: reason,
        target_local_date: TARGET,
        error_code: null,
      })
      const expiry = input.steps?.[0]
      expect(expiry?.result).toBe('skipped')
      expect(expiry?.reason_code).toBe(reason)
      if (reason === 'no_due_domains') {
        expect(expiry?.stats).toEqual({ domain_count: 0, inserted: 0 })
      } else {
        expect(expiry?.stats).toBeNull()
      }
      // 条件阻断与真实成功并存时仍是成功。
      const withWork = finish(
        notificationTickFinishInput(
          diagnostics(
            { status: 'skipped', reason, localDate: TARGET },
            { ...completedDispatch, sent: 1 },
            { status: 'completed', released: 1, exhausted: 0 },
          ),
        ),
      )
      expect(withWork.result).toBe('success')
      expect(withWork.reason_code).toBeNull()
      expect(withWork.target_local_date).toBe(TARGET)
      expect(buildTaskLogOutcomeSummary(withWork)).toMatchObject({
        released: 1,
        sent: 1,
        target_local_date: TARGET,
      })
    }
  })

  it('preserves expiry failure codes, counts and target date while other steps continue', () => {
    for (const error of [
      'settings_corrupted',
      'timezone_corrupted',
      'timezone_unavailable',
      'storage_error',
    ] as const) {
      const input = finish(
        notificationTickFinishInput(
          diagnostics(
            { status: 'failed', error, localDate: TARGET, domainCount: 3 },
            { ...completedDispatch, sent: 2 },
          ),
        ),
      )
      expect(input).toMatchObject({
        result: 'partial',
        error_code: error,
        target_local_date: TARGET,
      })
      expect(input.steps?.[0]).toMatchObject({
        name: 'expiry_scan',
        result: 'failed',
        error_code: error,
        stats: { domain_count: 3 },
      })
      expect(buildTaskLogOutcomeSummary(input)).toMatchObject({
        target_local_date: TARGET,
        domain_count: 3,
        inserted: null,
        sent: 2,
      })

      const aloneFailed = finish(
        notificationTickFinishInput(
          diagnostics({ status: 'failed', error, localDate: null, domainCount: null }),
        ),
      )
      expect(aloneFailed).toMatchObject({ result: 'failed', error_code: error })
      expect(aloneFailed.steps?.[0]).toEqual({
        name: 'expiry_scan',
        result: 'failed',
        error_code: error,
        reason_code: null,
        stats: null,
      })
    }
  })

  it('maps release and dispatch outcomes without treating failures or retries as all-success', () => {
    const released = finish(
      notificationTickFinishInput(
        diagnostics(expiryCompleted(), completedDispatch, {
          status: 'completed',
          released: 2,
          exhausted: 0,
        }),
      ),
    )
    expect(released.result).toBe('success')
    expect(released.steps?.[1]).toMatchObject({
      name: 'release_stuck',
      result: 'success',
      stats: { released: 2, exhausted: 0 },
    })

    const releaseFailed = finish(
      notificationTickFinishInput(
        diagnostics(expiryCompleted({ domainCount: 1, inserted: 1 }), completedDispatch, {
          status: 'failed',
          error: 'storage_error',
        }),
      ),
    )
    expect(releaseFailed).toMatchObject({ result: 'partial', error_code: 'storage_error' })
    expect(releaseFailed.steps?.[1]).toEqual({
      name: 'release_stuck',
      result: 'failed',
      error_code: 'storage_error',
      reason_code: null,
      stats: null,
    })

    for (const error of ['settings_corrupted', 'settings_unavailable', 'storage_error'] as const) {
      const dispatchFailed = finish(
        notificationTickFinishInput(
          diagnostics(expiryCompleted({ domainCount: 1, inserted: 1 }), {
            status: 'failed',
            error,
          }),
        ),
      )
      expect(dispatchFailed).toMatchObject({
        result: 'partial',
        error_code: error,
        target_local_date: TARGET,
      })
      expect(dispatchFailed.steps?.[2]).toEqual({
        name: 'dispatch',
        result: 'failed',
        error_code: error,
        reason_code: null,
        stats: null,
      })

      const allFailed = finish(
        notificationTickFinishInput(
          diagnostics(
            { status: 'failed', error: 'timezone_unavailable', localDate: null, domainCount: null },
            { status: 'failed', error },
          ),
        ),
      )
      expect(allFailed).toMatchObject({ result: 'failed', error_code: 'timezone_unavailable' })
      expect(allFailed.steps?.map((item) => item.result)).toEqual(['failed', 'no_work', 'failed'])
    }

    const partialDispatch = finish(
      notificationTickFinishInput(
        diagnostics(expiryCompleted({ domainCount: 1, inserted: 2 }), {
          status: 'completed',
          sent: 1,
          failed: 1,
          retried: 2,
          expired: 1,
          skipped: 3,
          processing_errors: 0,
        }),
      ),
    )
    expect(partialDispatch).toMatchObject({
      result: 'partial',
      error_code: null,
      target_local_date: TARGET,
    })
    expect(partialDispatch.steps?.[2]).toEqual({
      name: 'dispatch',
      result: 'partial',
      error_code: null,
      reason_code: null,
      stats: {
        sent: 1,
        failed: 1,
        retried: 2,
        expired: 1,
        skipped: 3,
        processing_errors: 0,
      },
    })
    expect(buildTaskLogOutcomeSummary(partialDispatch)).toMatchObject({
      domain_count: 1,
      inserted: 2,
      sent: 1,
      failed: 1,
      retried: 2,
      expired: 1,
      skipped: 3,
    })

    for (const [stats, expected] of [
      [{ ...completedDispatch, sent: 1 }, 'success'],
      [{ ...completedDispatch, expired: 1 }, 'success'],
      [{ ...completedDispatch, skipped: 4 }, 'no_work'],
      [completedDispatch, 'no_work'],
    ] as const) {
      const mapped = finish(notificationTickFinishInput(diagnostics(expiryCompleted(), stats)))
      expect(mapped.result).toBe(expected)
      expect(mapped.steps?.[2]?.result).toBe(expected)
    }
  })

  it('maps processing errors and exhausted releases distinctly without masking them as success or skipped', () => {
    const onlyProcessingError = finish(
      notificationTickFinishInput(
        diagnostics(
          { status: 'skipped', reason: 'no_due_domains', localDate: TARGET },
          { ...completedDispatch, processing_errors: 1 },
        ),
      ),
    )
    expect(onlyProcessingError).toMatchObject({
      result: 'failed',
      error_code: 'storage_error',
      target_local_date: TARGET,
    })
    expect(onlyProcessingError.steps?.[2]).toEqual({
      name: 'dispatch',
      result: 'failed',
      error_code: 'storage_error',
      reason_code: null,
      stats: {
        sent: 0,
        failed: 0,
        retried: 0,
        expired: 0,
        skipped: 0,
        processing_errors: 1,
      },
    })
    expect(buildTaskLogOutcomeSummary(onlyProcessingError)).toMatchObject({
      reason_code: null,
      processing_errors: 1,
      sent: 0,
    })

    const mixedProcessingError = finish(
      notificationTickFinishInput(
        diagnostics(expiryCompleted({ domainCount: 1, inserted: 1 }), {
          status: 'completed',
          sent: 1,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 2,
          processing_errors: 2,
        }),
      ),
    )
    expect(mixedProcessingError).toMatchObject({
      result: 'partial',
      error_code: 'storage_error',
    })
    expect(mixedProcessingError.steps?.[2]).toEqual({
      name: 'dispatch',
      result: 'partial',
      error_code: 'storage_error',
      reason_code: null,
      stats: {
        sent: 1,
        failed: 1,
        retried: 0,
        expired: 0,
        skipped: 2,
        processing_errors: 2,
      },
    })
    expect(buildTaskLogOutcomeSummary(mixedProcessingError)).toMatchObject({
      processing_errors: 2,
      sent: 1,
      failed: 1,
      skipped: 2,
    })

    const onlyExhausted = finish(
      notificationTickFinishInput(
        diagnostics(
          { status: 'skipped', reason: 'no_due_domains', localDate: TARGET },
          completedDispatch,
          { status: 'completed', released: 0, exhausted: 1 },
        ),
      ),
    )
    expect(onlyExhausted).toMatchObject({
      result: 'partial',
      error_code: null,
      target_local_date: TARGET,
    })
    expect(onlyExhausted.steps?.[1]).toEqual({
      name: 'release_stuck',
      result: 'partial',
      error_code: null,
      reason_code: null,
      stats: { released: 0, exhausted: 1 },
    })
    expect(buildTaskLogOutcomeSummary(onlyExhausted)).toMatchObject({
      reason_code: null,
      released: 0,
      exhausted: 1,
      processing_errors: 0,
    })

    const recoveredAndExhausted = finish(
      notificationTickFinishInput(
        diagnostics(
          expiryCompleted(),
          { ...completedDispatch, sent: 2 },
          {
            status: 'completed',
            released: 1,
            exhausted: 2,
          },
        ),
      ),
    )
    expect(recoveredAndExhausted.result).toBe('partial')
    expect(recoveredAndExhausted.steps?.[1]).toEqual({
      name: 'release_stuck',
      result: 'partial',
      error_code: null,
      reason_code: null,
      stats: { released: 1, exhausted: 2 },
    })
    expect(buildTaskLogOutcomeSummary(recoveredAndExhausted)).toMatchObject({
      released: 1,
      exhausted: 2,
      sent: 2,
    })
  })

  it('maps cleanup success, incomplete partials, failures and sums without fabricating errors', () => {
    const allComplete = cleanupFinishInput([
      step('operation_log_cleanup', 'success', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 0, batches: 1, complete: true },
      }),
      step('notification_record_cleanup', 'success', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 2, batches: 1, complete: true },
      }),
      step('task_log_cleanup', 'success', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 4, batches: 2, complete: true },
      }),
    ])
    expect(allComplete).toMatchObject({
      task_type: 'cleanup',
      result: 'success',
      error_code: null,
      reason_code: null,
      target_local_date: null,
    })
    expect(buildTaskLogOutcomeSummary(finish(allComplete))).toMatchObject({
      deleted: 6,
      batches: 4,
      complete: true,
      reason_code: null,
      target_local_date: null,
    })

    const incomplete = cleanupFinishInput([
      step('operation_log_cleanup', 'partial', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 500, batches: 1, complete: false },
      }),
      step('notification_record_cleanup', 'success', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 0, batches: 1, complete: true },
      }),
      step('task_log_cleanup', 'partial', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 10, batches: 1, complete: false },
      }),
    ])
    expect(incomplete).toMatchObject({
      result: 'partial',
      error_code: null,
      reason_code: null,
    })
    expect(buildTaskLogOutcomeSummary(finish(incomplete))).toMatchObject({
      deleted: 510,
      batches: 3,
      complete: false,
    })

    const oneFailed = cleanupFinishInput([
      step('operation_log_cleanup', 'failed', {
        error_code: 'storage_error',
        reason_code: null,
        stats: { deleted: 0, batches: 0, complete: false },
      }),
      step('notification_record_cleanup', 'success', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 3, batches: 1, complete: true },
      }),
      step('task_log_cleanup', 'success', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 1, batches: 1, complete: true },
      }),
    ])
    expect(oneFailed).toMatchObject({ result: 'partial', error_code: 'storage_error' })
    expect(buildTaskLogOutcomeSummary(finish(oneFailed))).toMatchObject({
      deleted: 4,
      batches: 2,
      complete: false,
    })

    const failedWithIncomplete = cleanupFinishInput([
      step('operation_log_cleanup', 'failed', {
        error_code: 'storage_error',
        reason_code: null,
        stats: { deleted: 0, batches: 0, complete: false },
      }),
      step('notification_record_cleanup', 'partial', {
        error_code: null,
        reason_code: null,
        stats: { deleted: 500, batches: 1, complete: false },
      }),
      step('task_log_cleanup', 'failed', {
        error_code: 'storage_error',
        reason_code: null,
        stats: { deleted: 0, batches: 0, complete: false },
      }),
    ])
    expect(failedWithIncomplete).toMatchObject({
      result: 'partial',
      error_code: 'storage_error',
    })

    const allFailed = cleanupFinishInput([
      step('operation_log_cleanup', 'failed', {
        error_code: 'storage_error',
        reason_code: null,
        stats: { deleted: 0, batches: 0, complete: false },
      }),
      step('notification_record_cleanup', 'failed', {
        error_code: 'storage_error',
        reason_code: null,
        stats: { deleted: 0, batches: 0, complete: false },
      }),
      step('task_log_cleanup', 'failed', {
        error_code: 'storage_error',
        reason_code: null,
        stats: { deleted: 0, batches: 0, complete: false },
      }),
    ])
    expect(allFailed).toMatchObject({ result: 'failed', error_code: 'storage_error' })
    expect(buildTaskLogOutcomeSummary(finish(allFailed))).toMatchObject({
      deleted: 0,
      batches: 0,
      complete: false,
    })
  })
})
