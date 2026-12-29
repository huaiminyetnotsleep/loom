import { describe, expect, it } from 'vitest'
import {
  CHANNEL_STATUS_LABELS,
  ERROR_CODE_LABELS,
  REASON_CODE_LABELS,
  RESULT_LABELS,
  RUNTIME_LABELS,
  STEP_NAME_LABELS,
  TASK_TYPE_LABELS,
  TRIGGER_SOURCE_LABELS,
  taskLogDetailButtonLabel,
  taskLogErrorLabel,
  taskLogReasonLabel,
  taskLogStepLabel,
  taskTypeLabel,
} from '../task-log-labels'
import {
  describeTaskLogChannel,
  describeTaskLogStepStats,
  describeTaskLogSummary,
  taskLogLateSettlementNote,
  taskLogResultNote,
} from '../task-log-summary'

const baseSummary = {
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
} as const

describe('task log labels', () => {
  it('covers every closed enum with Chinese labels and no raw enum values', () => {
    expect(Object.keys(TASK_TYPE_LABELS)).toHaveLength(4)
    expect(Object.values(TASK_TYPE_LABELS)).toEqual([
      '通知任务',
      '数据清理',
      '测试通知',
      '域名到期提醒',
    ])
    expect(RUNTIME_LABELS).toEqual({ node: 'Node', worker: 'Worker' })
    expect(TRIGGER_SOURCE_LABELS).toEqual({ schedule: '定时', manual: '手动', startup: '服务启动' })
    expect(RESULT_LABELS).toMatchObject({
      running: '执行中',
      success: '成功',
      no_work: '无待办',
      skipped: '已跳过',
      partial: '部分失败或未完成',
      failed: '失败',
      unknown: '结果未知',
    })
    expect(Object.keys(ERROR_CODE_LABELS)).toHaveLength(12)
    expect(ERROR_CODE_LABELS.settings_corrupted).not.toBe(ERROR_CODE_LABELS.timezone_corrupted)
    expect(ERROR_CODE_LABELS.settings_unavailable).not.toBe(ERROR_CODE_LABELS.timezone_unavailable)
    expect(Object.keys(REASON_CODE_LABELS)).toHaveLength(5)
    expect(Object.keys(STEP_NAME_LABELS)).toHaveLength(6)
    expect(CHANNEL_STATUS_LABELS).toEqual({ sent: '已发送', failed: '发送失败' })
  })

  it('maps nullable errors and reasons without leaking raw values', () => {
    expect(taskLogErrorLabel(null)).toBeNull()
    expect(taskLogErrorLabel(undefined)).toBeNull()
    expect(taskLogReasonLabel(null)).toBeNull()
    expect(taskLogErrorLabel('timezone_unavailable')).toBe('系统时区暂时不可用')
    expect(taskLogReasonLabel('already_reminded')).toBe('当天已提醒过')
    expect(taskTypeLabel('manual_domain_expiry_reminder')).toBe('域名到期提醒')
    expect(taskLogStepLabel('notification_record_cleanup')).toBe('通知记录清理')
    expect(taskLogDetailButtonLabel({ id: 501, task_type: 'manual_notification_test' })).toBe(
      '查看测试通知 #501 详情',
    )
  })
})

describe('describeTaskLogSummary', () => {
  it('describes notification tick success with distinct generated and sent counts', () => {
    const text = describeTaskLogSummary({
      task_type: 'notification_tick',
      result: 'success',
      error_code: null,
      summary: { ...baseSummary, domain_count: 5, inserted: 4, sent: 3, failed: 0 },
    })
    expect(text).toContain('目标日期 2026-12-25')
    expect(text).toContain('到期域名 5 个')
    expect(text).toContain('生成提醒 4 条')
    expect(text).toContain('发送成功 3 条')
    expect(text).toContain('发送失败 0 条')
    expect(text).not.toContain('送达')
    expect(text).not.toContain('释放卡住记录 0 条')
  })

  it('shows zero counts as zero and omits null or missing counts instead of fabricating zero', () => {
    const zeroText = describeTaskLogSummary({
      task_type: 'notification_tick',
      result: 'no_work',
      error_code: null,
      summary: { ...baseSummary, domain_count: 0, inserted: 0, sent: 0, failed: 0 },
    })
    expect(zeroText).toContain('到期域名 0 个')
    expect(zeroText).toContain('生成提醒 0 条')
    expect(zeroText).toContain('发送成功 0 条')
    expect(zeroText).toContain('发送失败 0 条')

    const nullText = describeTaskLogSummary({
      task_type: 'notification_tick',
      result: 'success',
      error_code: null,
      summary: {
        ...baseSummary,
        domain_count: null,
        inserted: null,
        sent: null,
        failed: null,
        released: null,
        exhausted: null,
        retried: null,
        expired: null,
        skipped: null,
        processing_errors: null,
      },
    })
    expect(nullText).not.toContain('到期域名')
    expect(nullText).not.toContain('发送成功')
    expect(nullText).not.toContain('处理异常')
    expect(nullText).toContain('目标日期 2026-12-25')
  })

  it('shows released, exhausted, retry, expired, skipped and processing error counts when non-zero', () => {
    const text = describeTaskLogSummary({
      task_type: 'notification_tick',
      result: 'partial',
      error_code: 'storage_error',
      summary: {
        ...baseSummary,
        released: 2,
        exhausted: 1,
        sent: 1,
        failed: 2,
        retried: 3,
        expired: 4,
        skipped: 5,
        processing_errors: 6,
      },
    })
    expect(text).toContain('释放卡住记录 2 条')
    expect(text).toContain('尝试耗尽转失败 1 条')
    expect(text).toContain('发送成功 1 条')
    expect(text).toContain('发送失败 2 条')
    expect(text).toContain('待重试 3 条')
    expect(text).toContain('已过期 4 条')
    expect(text).toContain('已跳过 5 条')
    expect(text).toContain('处理异常 6 条')
    expect(text).toContain('异常：存储服务异常')
  })

  it('describes skipped, failed and unknown notifications without conflating failure with unknown', () => {
    expect(
      describeTaskLogSummary({
        task_type: 'notification_tick',
        result: 'skipped',
        error_code: null,
        summary: { ...baseSummary, reason_code: 'too_late' },
      }),
    ).toBe('目标日期 2026-12-25，已跳过：已超过可提醒时段')

    expect(
      describeTaskLogSummary({
        task_type: 'notification_tick',
        result: 'failed',
        error_code: 'network',
        summary: null,
      }),
    ).toBe('执行失败：网络异常')

    expect(
      describeTaskLogSummary({
        task_type: 'notification_tick',
        result: 'failed',
        error_code: null,
        summary: null,
      }),
    ).toBe('执行失败：未记录错误原因')

    const running = describeTaskLogSummary({
      task_type: 'notification_tick',
      result: 'running',
      error_code: null,
      summary: null,
    })
    const unknown = describeTaskLogSummary({
      task_type: 'notification_tick',
      result: 'unknown',
      error_code: null,
      summary: null,
    })
    expect(running).toContain('仍在执行')
    expect(unknown).toContain('结果未知')
    expect(unknown).not.toContain('失败')
  })

  it('describes cleanup counts and complete true/false/null without claiming failure when unconfirmed', () => {
    const partial = describeTaskLogSummary({
      task_type: 'cleanup',
      result: 'partial',
      error_code: null,
      summary: { ...baseSummary, deleted: 0, batches: 0, complete: false },
    })
    expect(partial).toBe('删除 0 条，执行 0 批，尚未确认清完')
    expect(partial).not.toContain('失败')

    const done = describeTaskLogSummary({
      task_type: 'cleanup',
      result: 'success',
      error_code: null,
      summary: { ...baseSummary, deleted: 25, batches: 2, complete: true },
    })
    expect(done).toBe('删除 25 条，执行 2 批，已确认清完')

    const missing = describeTaskLogSummary({
      task_type: 'cleanup',
      result: 'success',
      error_code: null,
      summary: { ...baseSummary, deleted: null, batches: null, complete: null },
    })
    expect(missing).toBe('执行成功，未记录执行统计')

    const failed = describeTaskLogSummary({
      task_type: 'cleanup',
      result: 'failed',
      error_code: 'storage_error',
      summary: { ...baseSummary, deleted: 10, batches: 1, complete: false },
    })
    expect(failed).toBe('删除 10 条，执行 1 批，尚未确认清完，执行失败：存储服务异常')
  })

  it('describes manual expiry reminders with raw target date, hit count and channel counts', () => {
    const success = describeTaskLogSummary({
      task_type: 'manual_domain_expiry_reminder',
      result: 'success',
      error_code: null,
      summary: { ...baseSummary, domain_count: 0, sent: 1, failed: 0 },
    })
    expect(success).toBe('目标日期 2026-12-25，命中域名 0 个，已发送 1 个渠道，发送失败 0 个渠道')

    expect(
      describeTaskLogSummary({
        task_type: 'manual_domain_expiry_reminder',
        result: 'no_work',
        error_code: null,
        summary: { ...baseSummary, reason_code: 'no_due_domains', domain_count: 0 },
      }),
    ).toBe('目标日期 2026-12-25，命中域名 0 个，没有到期的域名')

    // 真实手动到期提醒在通知总开关关闭时目标日期为空（总开关关闭早于目标日计算）。
    expect(
      describeTaskLogSummary({
        task_type: 'manual_domain_expiry_reminder',
        result: 'skipped',
        error_code: null,
        summary: { ...baseSummary, target_local_date: null, reason_code: 'disabled' },
      }),
    ).toBe('已跳过：通知功能已关闭')

    expect(
      describeTaskLogSummary({
        task_type: 'manual_notification_test',
        result: 'partial',
        error_code: null,
        summary: {
          ...baseSummary,
          target_local_date: null,
          domain_count: null,
          sent: 1,
          failed: 1,
        },
      }),
    ).toBe('已发送 1 个渠道，发送失败 1 个渠道')

    expect(
      describeTaskLogSummary({
        task_type: 'manual_notification_test',
        result: 'failed',
        error_code: 'rate_limited',
        summary: {
          ...baseSummary,
          target_local_date: null,
          domain_count: null,
          sent: 0,
          failed: 2,
        },
      }),
    ).toBe('已发送 0 个渠道，发送失败 2 个渠道，执行失败：发送被限流')

    expect(
      describeTaskLogSummary({
        task_type: 'manual_notification_test',
        result: 'skipped',
        error_code: null,
        summary: { ...baseSummary, target_local_date: null, reason_code: 'no_enabled_channels' },
      }),
    ).toBe('已跳过：没有启用的通知渠道')
  })

  it('falls back cleanly for legacy records with a missing summary', () => {
    expect(
      describeTaskLogSummary({
        task_type: 'manual_notification_test',
        result: 'success',
        error_code: null,
      }),
    ).toBe('执行成功，未记录执行统计')
    expect(
      describeTaskLogSummary({
        task_type: 'manual_domain_expiry_reminder',
        result: 'failed',
        error_code: 'timeout',
      }),
    ).toBe('执行失败：发送请求超时')
  })
})

describe('task log status notes', () => {
  it('explains running and unknown states and late settlement without client-side reclassification', () => {
    expect(taskLogResultNote('success')).toBeNull()
    expect(taskLogResultNote('running')).toContain('仍在执行')
    expect(taskLogResultNote('unknown')).toContain('不代表任务失败')
    expect(taskLogLateSettlementNote('success', 1_800_000)).toBeNull()
    expect(taskLogLateSettlementNote('success', 3_600_000)).toBeNull()
    expect(taskLogLateSettlementNote('success', 3_600_001)).toContain('迟到的最终结算结果')
    expect(taskLogLateSettlementNote('failed', 7_200_000)).toContain('迟到的最终结算结果')
    expect(taskLogLateSettlementNote('unknown', 7_200_000)).toBeNull()
    expect(taskLogLateSettlementNote('running', 7_200_000)).toBeNull()
  })
})

describe('step stats and channel descriptions', () => {
  it('distinguishes missing stats/fields from zero and keeps hints', () => {
    expect(describeTaskLogStepStats('expiry_scan', null)).toEqual([])
    expect(describeTaskLogStepStats('expiry_scan', {})).toEqual([
      { key: 'domain_count', label: '到期域名', value: '—', hint: undefined },
      {
        key: 'inserted',
        label: '生成提醒',
        value: '—',
        hint: '已生成提醒记录，不代表消息已送达。',
      },
    ])

    const expiry = describeTaskLogStepStats('expiry_scan', { domain_count: 0, inserted: 0 })
    expect(expiry.map((item) => item.value)).toEqual(['0 个', '0 条'])

    const release = describeTaskLogStepStats('release_stuck', { released: 2, exhausted: 0 })
    expect(release.map((item) => [item.label, item.value])).toEqual([
      ['释放卡住记录', '2 条'],
      ['尝试耗尽转失败', '0 条'],
    ])

    const dispatch = describeTaskLogStepStats('dispatch', {
      sent: 0,
      failed: 0,
      processing_errors: null,
    })
    expect(dispatch.map((item) => [item.key, item.value])).toEqual([
      ['sent', '0 条'],
      ['failed', '0 条'],
      ['retried', '—'],
      ['expired', '—'],
      ['skipped', '—'],
      ['processing_errors', '—'],
    ])
  })

  it('renders cleanup completion false as unconfirmed rather than failure', () => {
    const stats = describeTaskLogStepStats('task_log_cleanup', {
      deleted: 0,
      batches: 1,
      complete: false,
    })
    expect(stats.map((item) => [item.label, item.value])).toEqual([
      ['已删除', '0 条'],
      ['执行批次', '1 批'],
      ['清完状态', '尚未确认清完'],
    ])
    expect(stats[2]?.hint).toContain('不代表任务失败')

    const done = describeTaskLogStepStats('operation_log_cleanup', {
      deleted: 10,
      batches: 2,
      complete: true,
    })
    expect(done[2]?.value).toBe('已确认清完')

    const legacy = describeTaskLogStepStats('notification_record_cleanup', {})
    expect(legacy.map((item) => item.value)).toEqual(['—', '—', '—'])
  })

  it('describes channels with type labels, id and sanitized error text', () => {
    expect(
      describeTaskLogChannel({
        channel_id: 12,
        type: 'feishu',
        status: 'sent',
        error_code: null,
      }),
    ).toEqual({
      key: '12-feishu',
      idLabel: '#12',
      typeLabel: '飞书',
      statusLabel: '已发送',
      errorLabel: null,
    })

    expect(
      describeTaskLogChannel({
        channel_id: 3,
        type: 'dingtalk',
        status: 'failed',
        error_code: 'timeout',
      }),
    ).toEqual({
      key: '3-dingtalk',
      idLabel: '#3',
      typeLabel: '钉钉',
      statusLabel: '发送失败',
      errorLabel: '发送请求超时',
    })
  })
})
