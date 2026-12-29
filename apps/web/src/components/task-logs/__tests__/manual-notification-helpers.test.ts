import { describe, expect, it } from 'vitest'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type { ManualNotificationPreviewDto } from '@loom/contracts/task-logs'
import { ApiError } from '@/api/client'
import { InvalidTaskLogRequestError, InvalidTaskLogResponseError } from '@/api/task-logs'
import { makeTaskLogDetail } from './fixtures'
import {
  DEFAULT_MANUAL_TASK_TYPE,
  MANUAL_NOTIFICATION_INDEPENDENCE_NOTE,
  MANUAL_TASK_TYPE_OPTIONS,
  areAllEnabledChannelsSelected,
  detectBackgroundChannelChange,
  explainManualSkipReason,
  isPreviewForSelection,
  manualChannelRowSignature,
  pruneSelectedChannelIds,
  resolvePreviewChannel,
  selectAllEnabledChannelIds,
  sortManualChannelIds,
  toggleManualChannelId,
} from '../manual-notification-selection'
import {
  canLookupManualRecord,
  describeManualDetailCounts,
  describeManualDetailOutcome,
  describeManualErrorOutcome,
  describeManualUncertainOutcome,
  taskLogSummaryFromDetail,
} from '../manual-notification-result'
import {
  MANUAL_NOTIFICATION_ERROR_TEXT,
  describeManualFailure,
} from '../manual-notification-errors'
import { ManualRequestAbortedError, ManualRequestTimeoutError } from '../manual-request'

function channel(overrides: Partial<NotificationChannelDto> = {}): NotificationChannelDto {
  return {
    id: 1,
    type: 'webhook',
    name: '默认渠道',
    enabled: true,
    hint: 'https://hooks.example.com/••••',
    lastDelivery: null,
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
    ...overrides,
  }
}

const TOKEN = `v1.${'A'.repeat(43)}`

function preview(
  overrides: Partial<ManualNotificationPreviewDto> = {},
): ManualNotificationPreviewDto {
  return {
    task_type: 'manual_notification_test',
    channel_ids: [3, 9],
    channels: [
      {
        id: 3,
        type: 'webhook',
        name: 'Webhook',
        hint: 'hint-a',
        content: { title: 't', lines: [] },
      },
      {
        id: 9,
        type: 'telegram',
        name: 'TG',
        hint: 'hint-b',
        content: { title: 't2', lines: ['x'] },
      },
    ],
    target_local_date: null,
    domain_count: null,
    skip_reason: null,
    confirm_token: TOKEN,
    ...overrides,
  }
}

describe('manual notification selection helpers', () => {
  it('offers exactly the two manual task types with test notification as default', () => {
    expect(DEFAULT_MANUAL_TASK_TYPE).toBe('manual_notification_test')
    expect(MANUAL_TASK_TYPE_OPTIONS.map((option) => option.value)).toEqual([
      'manual_notification_test',
      'manual_domain_expiry_reminder',
    ])
    expect(MANUAL_TASK_TYPE_OPTIONS[0]?.label).toBe('测试通知')
    expect(MANUAL_TASK_TYPE_OPTIONS[0]?.description).toContain('允许在通知总开关关闭时使用')
    expect(MANUAL_TASK_TYPE_OPTIONS[1]?.description).toContain('仅受通知总开关控制')
    expect(MANUAL_TASK_TYPE_OPTIONS[1]?.description).toContain('不使用关键操作分类')
    expect(MANUAL_NOTIFICATION_INDEPENDENCE_NOTE).toContain('手动触发不会改变自动提醒计划')
    expect(MANUAL_NOTIFICATION_INDEPENDENCE_NOTE).toContain('不同主动操作可能重复发送')
  })

  it('normalizes, toggles and selects only enabled channels', () => {
    expect(sortManualChannelIds([9, 2, 9, 1])).toEqual([1, 2, 9])
    expect(toggleManualChannelId([5], 3, true)).toEqual([3, 5])
    expect(toggleManualChannelId([3, 5], 3, true)).toEqual([3, 5])
    expect(toggleManualChannelId([3, 5], 5, false)).toEqual([3])
    const channels = [channel({ id: 4 }), channel({ id: 2, enabled: false }), channel({ id: 1 })]
    expect(selectAllEnabledChannelIds(channels)).toEqual([1, 4])
    expect(areAllEnabledChannelsSelected([1, 4], channels)).toBe(true)
    expect(areAllEnabledChannelsSelected([1], channels)).toBe(false)
    expect(areAllEnabledChannelsSelected([1, 2, 4], channels)).toBe(false)
    expect(areAllEnabledChannelsSelected([], [channel({ id: 2, enabled: false })])).toBe(false)
  })

  it('prunes deleted/disabled selected ids without ever adding new enabled ones', () => {
    const channels = [channel({ id: 1 }), channel({ id: 2, enabled: false }), channel({ id: 4 })]
    expect(pruneSelectedChannelIds([2, 1, 3], channels)).toEqual({ ids: [1], changed: true })
    expect(pruneSelectedChannelIds([1], channels)).toEqual({ ids: [1], changed: false })
    expect(pruneSelectedChannelIds([], channels)).toEqual({ ids: [], changed: false })
  })

  it('detects changes only on selected channels and ignores background additions', () => {
    const selected = [channel({ id: 1 }), channel({ id: 4 })]
    const added = [...selected, channel({ id: 7 })]
    expect(detectBackgroundChannelChange(selected, added, [1])).toEqual({ changed: false })
    expect(detectBackgroundChannelChange(null, added, [1])).toEqual({ changed: false })

    const disabled = [channel({ id: 1, enabled: false }), channel({ id: 4 }), channel({ id: 7 })]
    expect(detectBackgroundChannelChange(selected, disabled, [1])).toEqual({ changed: true })

    const deleted = [channel({ id: 4 }), channel({ id: 7 })]
    expect(detectBackgroundChannelChange(selected, deleted, [1, 4])).toEqual({ changed: true })

    const renamed = [channel({ id: 1, name: '改名' }), channel({ id: 4 })]
    expect(detectBackgroundChannelChange(selected, renamed, [1, 4])).toEqual({ changed: true })

    const unselectedChanged = [
      channel({ id: 1 }),
      channel({ id: 4 }),
      channel({ id: 7, name: '新' }),
    ]
    expect(detectBackgroundChannelChange(selected, unselectedChanged, [1])).toEqual({
      changed: false,
    })
  })

  it('builds stable per-channel signatures covering all identity fields', () => {
    const base = channel({ id: 1 })
    const signature = manualChannelRowSignature(base)
    expect(signature).toBe(manualChannelRowSignature({ ...base }))
    expect(manualChannelRowSignature({ ...base, name: 'x' })).not.toBe(signature)
    expect(manualChannelRowSignature({ ...base, type: 'telegram' })).not.toBe(signature)
    expect(manualChannelRowSignature({ ...base, hint: 'x' })).not.toBe(signature)
    expect(manualChannelRowSignature({ ...base, enabled: false })).not.toBe(signature)
    expect(manualChannelRowSignature({ ...base, updatedAt: '2027-01-01T00:00:00.000Z' })).not.toBe(
      signature,
    )
  })

  it('matches a preview only to the exact task type and full sorted id list', () => {
    const value = preview()
    expect(isPreviewForSelection(value, 'manual_notification_test', [9, 3])).toBe(true)
    expect(isPreviewForSelection(value, 'manual_notification_test', [3])).toBe(false)
    expect(isPreviewForSelection(value, 'manual_notification_test', [3, 9, 10])).toBe(false)
    expect(isPreviewForSelection(value, 'manual_domain_expiry_reminder', [3, 9])).toBe(false)
    expect(
      isPreviewForSelection({ ...value, channel_ids: [9, 3] }, 'manual_notification_test', [3, 9]),
    ).toBe(false)
    expect(isPreviewForSelection(null, 'manual_notification_test', [3, 9])).toBe(false)
  })

  it('resolves active preview channel to explicit match or first channel with content', () => {
    const value = preview()
    expect(resolvePreviewChannel(value, 9)?.id).toBe(9)
    expect(resolvePreviewChannel(value, 99)?.id).toBe(3)
    const skip = preview({
      channels: value.channels.map((item) => ({ ...item, content: null })),
    })
    expect(resolvePreviewChannel(skip, null)?.id).toBe(3)
  })

  it('explains disabled and no-due-domains skip outcomes without claiming a send', () => {
    const disabled = explainManualSkipReason('disabled', null)
    expect(disabled.title).toContain('通知总开关已关闭')
    expect(disabled.logOutcome).toContain('已跳过')
    const noDue = explainManualSkipReason('no_due_domains', '2026-12-29')
    expect(noDue.title).toContain('没有命中的到期域名')
    expect(noDue.description).toContain('2026-12-29')
    expect(noDue.logOutcome).toContain('无待办')
  })
})

describe('manual notification result helpers', () => {
  it('extracts a list/detail summary without steps or channel results', () => {
    const detail = makeTaskLogDetail({ id: 88 })
    const summary = taskLogSummaryFromDetail(detail)
    expect(summary.id).toBe(88)
    expect(summary).not.toHaveProperty('steps')
    expect(summary).not.toHaveProperty('channels')
    expect(summary.summary).toBe(detail.summary)
  })

  it('decides lookup availability per phase and result', () => {
    expect(canLookupManualRecord(null)).toBe(false)
    expect(canLookupManualRecord({ phase: 'executing', lookupAvailable: true, detail: null })).toBe(
      false,
    )
    expect(canLookupManualRecord({ phase: 'uncertain', lookupAvailable: true, detail: null })).toBe(
      true,
    )
    expect(
      canLookupManualRecord({ phase: 'uncertain', lookupAvailable: false, detail: null }),
    ).toBe(false)
    expect(canLookupManualRecord({ phase: 'error', lookupAvailable: true, detail: null })).toBe(
      true,
    )
    const running = makeTaskLogDetail({
      id: 5,
      task_type: 'manual_notification_test',
      trigger_source: 'manual',
      result: 'running',
      steps: null,
    })
    expect(
      canLookupManualRecord({ phase: 'detail', lookupAvailable: false, detail: running }),
    ).toBe(true)
    const success = makeTaskLogDetail({
      id: 5,
      task_type: 'manual_notification_test',
      trigger_source: 'manual',
      result: 'success',
      steps: null,
    })
    expect(canLookupManualRecord({ phase: 'detail', lookupAvailable: true, detail: success })).toBe(
      false,
    )
    expect(canLookupManualRecord({ phase: 'detail', lookupAvailable: true, detail: null })).toBe(
      false,
    )
  })

  it('describes every detail outcome, replay marker and skipped reason without overstating delivery', () => {
    const base = makeTaskLogDetail({
      task_type: 'manual_notification_test',
      trigger_source: 'manual',
      steps: null,
    })
    const expectations = [
      ['running', '执行中', 'info'],
      ['success', '发送成功', 'ok'],
      ['partial', '部分失败或未完成', 'warn'],
      ['failed', '发送失败', 'danger'],
      ['skipped', '已跳过', 'neutral'],
      ['no_work', '无待办', 'neutral'],
      ['unknown', '结果未知', 'warn'],
    ] as const
    for (const [result, title, tone] of expectations) {
      const outcome = describeManualDetailOutcome({ ...base, result }, false)
      expect(outcome.title).toBe(title)
      expect(outcome.tone).toBe(tone)
    }
    expect(describeManualDetailOutcome({ ...base, result: 'success' }, false).note).toContain(
      '已受理不等于消息已送达',
    )
    expect(describeManualDetailOutcome({ ...base, result: 'partial' }, false).note).toContain(
      '已发送不代表消息已送达',
    )
    const skipped = describeManualDetailOutcome(
      {
        ...base,
        result: 'skipped',
        summary: { ...base.summary!, reason_code: 'no_enabled_channels' },
      },
      false,
    )
    expect(skipped.note).toContain('没有启用的通知渠道')
    const replayed = describeManualDetailOutcome({ ...base, result: 'success' }, true)
    expect(replayed.note).toContain('这是同一请求的已有记录，本次没有再次发送。')
  })

  it('counts channels from channel results or summary without inventing counts', () => {
    const detail = makeTaskLogDetail({
      task_type: 'manual_notification_test',
      trigger_source: 'manual',
      result: 'partial',
      steps: null,
      channels: [
        { channel_id: 1, type: 'webhook', status: 'sent', error_code: null },
        { channel_id: 2, type: 'telegram', status: 'failed', error_code: 'timeout' },
        { channel_id: 3, type: 'discord', status: 'failed', error_code: 'rate_limited' },
      ],
    })
    expect(describeManualDetailCounts(detail, [1, 2])).toMatchObject({
      total: 3,
      sent: 1,
      failed: 2,
      label: '共 3 个渠道，已发送 1 个，失败 2 个',
    })
    const summaryOnly = makeTaskLogDetail({
      task_type: 'manual_notification_test',
      trigger_source: 'manual',
      steps: null,
      channels: null,
      summary: { ...detail.summary!, sent: 2, failed: 1 },
    })
    expect(describeManualDetailCounts(summaryOnly, [1])).toMatchObject({
      total: 3,
      sent: 2,
      failed: 1,
    })
    const noCounts = makeTaskLogDetail({
      task_type: 'manual_notification_test',
      trigger_source: 'manual',
      steps: null,
      channels: null,
      summary: { ...detail.summary!, sent: null, failed: null },
    })
    expect(describeManualDetailCounts(noCounts, [1, 2])).toMatchObject({
      total: 2,
      sent: null,
      failed: null,
    })
    expect(describeManualDetailCounts({ ...noCounts, result: 'skipped' }, [1]).label).toContain(
      '未调用任何渠道',
    )
    expect(describeManualDetailCounts({ ...noCounts, result: 'running' }, [1]).label).toContain(
      '尚未记录',
    )
  })

  it('describes uncertain outcomes for every reason without claiming success or failure', () => {
    const reasons = [
      'timeout',
      'network',
      'result_unknown',
      'request_in_progress',
      'invalid_response',
      'result_mismatch',
      'aborted',
      'unknown',
    ] as const
    for (const reason of reasons) {
      const outcome = describeManualUncertainOutcome(reason)
      expect(outcome.tone).toBe('warn')
      expect(outcome.title.length).toBeGreaterThan(0)
      expect(outcome.note.length).toBeGreaterThan(0)
      expect(outcome.title).not.toBe('发送成功')
      expect(outcome.title).not.toBe('发送失败')
      expect(outcome.note).toMatch(/不能视为|不是成功|请勿重复发起|不要重复发起/)
    }
    expect(describeManualUncertainOutcome('request_in_progress').title).toContain('仍在执行中')
    expect(describeManualUncertainOutcome('timeout').note).toContain('查询执行结果')
    expect(describeManualUncertainOutcome('network').note).toContain('请勿重复发起')
    expect(describeManualUncertainOutcome('result_mismatch').note).toContain('不一致')
    expect(describeManualUncertainOutcome('result_mismatch').note).toContain('请勿重复发送')
  })

  it('maps execution error outcomes and keeps conflict distinct from success', () => {
    expect(describeManualErrorOutcome('request_conflict', null)).toMatchObject({
      title: '请求编号冲突，本次未执行发送',
      tone: 'danger',
      badge: '未执行',
    })
    expect(describeManualErrorOutcome('request_conflict', null).note).toContain('未再次发送')
    expect(describeManualErrorOutcome('invalid_input', '自定义安全提示').badge).toBe('未执行')
    expect(describeManualErrorOutcome('unauthorized', null).title).toContain('登录状态已失效')
    expect(describeManualErrorOutcome('storage_error', '存储服务异常').badge).toBe('请求失败')
  })
})

describe('manual notification error helpers', () => {
  it('maps all manual error codes to safe Chinese text', () => {
    for (const [code, text] of Object.entries(MANUAL_NOTIFICATION_ERROR_TEXT)) {
      expect(text.length).toBeGreaterThan(0)
      expect(describeManualFailure(new ApiError(409, code))).toBe(text)
    }
  })

  it('describes failures with fixed safe messages and never leaks raw errors', () => {
    expect(describeManualFailure(new InvalidTaskLogRequestError('请求编号格式无效'))).toBe(
      '请求编号格式无效',
    )
    expect(describeManualFailure(new ManualRequestTimeoutError())).toContain('超时')
    expect(describeManualFailure(new ManualRequestAbortedError())).toContain('取消')
    expect(describeManualFailure(new InvalidTaskLogResponseError())).toContain('无法识别')
    expect(describeManualFailure(new ApiError(401, 'unauthorized'))).toContain('登录状态已失效')
    expect(describeManualFailure(new ApiError(409, 'confirmation_stale'))).toBe(
      MANUAL_NOTIFICATION_ERROR_TEXT.confirmation_stale,
    )
    expect(describeManualFailure(new ApiError(502, 'gateway_down'), '预览失败')).toBe(
      '预览失败（gateway_down）',
    )
    const abort = new Error('secret-stack')
    abort.name = 'AbortError'
    expect(describeManualFailure(abort)).toBe('请求已取消')
    const raw = new Error('Bearer secret-token leaked')
    expect(describeManualFailure(raw)).toBe('网络异常，请检查网络后重试')
    expect(describeManualFailure(raw)).not.toContain('secret')
  })
})
