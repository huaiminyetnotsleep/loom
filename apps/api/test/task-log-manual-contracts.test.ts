import { describe, expect, it } from 'vitest'
import {
  isManualNotificationPath,
  MANUAL_NOTIFICATION_ERROR_CODES,
  MANUAL_NOTIFICATION_EXECUTE_PATH,
  MANUAL_NOTIFICATION_PREVIEW_PATH,
  MANUAL_NOTIFICATION_REQUESTS_PATH,
  MANUAL_NOTIFICATION_SKIP_REASONS,
  MANUAL_NOTIFICATION_TASK_TYPES,
  manualNotificationExecuteRequestSchema,
  manualNotificationPreviewRequestSchema,
  TASK_LOG_CONFIRM_TOKEN_PATTERN,
  taskLogConfirmTokenSchema,
} from '@loom/contracts/task-logs'

const TOKEN = `v1.${'A'.repeat(43)}`

describe('manual notification contracts', () => {
  it('exposes exactly the two manual task types and stable error / skip enums', () => {
    expect(MANUAL_NOTIFICATION_TASK_TYPES).toEqual([
      'manual_notification_test',
      'manual_domain_expiry_reminder',
    ])
    expect(MANUAL_NOTIFICATION_SKIP_REASONS).toEqual(['disabled', 'no_due_domains'])
    expect(MANUAL_NOTIFICATION_ERROR_CODES).toEqual([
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
    ])
  })

  it('validates preview and execute request bodies strictly', () => {
    const preview = manualNotificationPreviewRequestSchema.safeParse({
      task_type: 'manual_notification_test',
      channel_ids: [2, 1],
    })
    expect(preview.success).toBe(true)
    if (preview.success) expect(preview.data.channel_ids).toEqual([2, 1])

    const execute = manualNotificationExecuteRequestSchema.safeParse({
      task_type: 'manual_domain_expiry_reminder',
      channel_ids: [1],
      request_id: 'request-0001',
      confirm_token: TOKEN,
    })
    expect(execute.success).toBe(true)

    const invalidPreviews: unknown[] = [
      null,
      [],
      {},
      { task_type: 'notification_tick', channel_ids: [1] },
      { task_type: 'cleanup', channel_ids: [1] },
      { task_type: 'manual_other', channel_ids: [1] },
      { task_type: 'manual_notification_test' },
      { task_type: 'manual_notification_test', channel_ids: [] },
      { task_type: 'manual_notification_test', channel_ids: [1, 1] },
      { task_type: 'manual_notification_test', channel_ids: [0] },
      { task_type: 'manual_notification_test', channel_ids: [-1] },
      { task_type: 'manual_notification_test', channel_ids: [1.5] },
      { task_type: 'manual_notification_test', channel_ids: ['1'] },
      { task_type: 'manual_notification_test', channel_ids: [Number.MAX_SAFE_INTEGER + 1] },
      {
        task_type: 'manual_notification_test',
        channel_ids: Array.from({ length: 21 }, (_, index) => index + 1),
      },
      {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        url: 'https://evil.example/hook',
      },
      {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        config: { url: 'https://evil.example/hook' },
      },
      {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        message: 'arbitrary body',
      },
      {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        content: { title: 'x', lines: [] },
      },
      {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        date: '2026-12-27',
      },
      {
        task_type: 'manual_notification_test',
        channel_ids: [1],
        request_id: 'request-0001',
      },
    ]
    for (const value of invalidPreviews) {
      expect(manualNotificationPreviewRequestSchema.safeParse(value).success).toBe(false)
    }

    const validExecute = {
      task_type: 'manual_notification_test',
      channel_ids: [1],
      request_id: 'request-0001',
      confirm_token: TOKEN,
    }
    const invalidExecutes: unknown[] = [
      { ...validExecute, request_id: undefined },
      { ...validExecute, request_id: null },
      { ...validExecute, request_id: 'short' },
      { ...validExecute, request_id: 'a'.repeat(129) },
      { ...validExecute, request_id: 'request 0001' },
      { ...validExecute, request_id: 'request/0001' },
      { ...validExecute, confirm_token: undefined },
      { ...validExecute, confirm_token: null },
      { ...validExecute, confirm_token: 'v1.short' },
      { ...validExecute, confirm_token: `v1.${'A'.repeat(42)}` },
      { ...validExecute, confirm_token: `v1.${'A'.repeat(44)}` },
      { ...validExecute, confirm_token: `v2.${'A'.repeat(43)}` },
      { ...validExecute, confirm_token: `v1.${'A'.repeat(42)}+` },
      { ...validExecute, confirm_token: ` ${TOKEN}` },
      { ...validExecute, url: 'https://evil.example/hook' },
      { ...validExecute, body: 'arbitrary body' },
      { ...validExecute, target_local_date: '2026-12-27' },
      { ...validExecute, trigger_source: 'schedule' },
    ]
    for (const value of invalidExecutes) {
      expect(manualNotificationExecuteRequestSchema.safeParse(value).success).toBe(false)
    }

    expect(TASK_LOG_CONFIRM_TOKEN_PATTERN.test(TOKEN)).toBe(true)
    expect(taskLogConfirmTokenSchema.safeParse(TOKEN).success).toBe(true)
    expect(taskLogConfirmTokenSchema.safeParse('v1.short').success).toBe(false)
  })

  it('recognizes only the manual notification endpoints (with one legal trailing slash) for dispatch exemption', () => {
    for (const path of [
      MANUAL_NOTIFICATION_PREVIEW_PATH,
      `${MANUAL_NOTIFICATION_PREVIEW_PATH}/`,
      MANUAL_NOTIFICATION_EXECUTE_PATH,
      `${MANUAL_NOTIFICATION_EXECUTE_PATH}/`,
      `${MANUAL_NOTIFICATION_REQUESTS_PATH}/request-0001`,
      `${MANUAL_NOTIFICATION_REQUESTS_PATH}/request-0001/`,
    ]) {
      expect(isManualNotificationPath(path)).toBe(true)
    }
    for (const path of [
      '/api/domains',
      '/api/task-logs',
      '/api/task-logs/1',
      '/api/task-logs/manual',
      '/api/task-logs/manual/',
      `${MANUAL_NOTIFICATION_PREVIEW_PATH}-other`,
      `${MANUAL_NOTIFICATION_PREVIEW_PATH}/other`,
      `${MANUAL_NOTIFICATION_PREVIEW_PATH}//`,
      `${MANUAL_NOTIFICATION_EXECUTE_PATH}x`,
      MANUAL_NOTIFICATION_REQUESTS_PATH,
      `${MANUAL_NOTIFICATION_REQUESTS_PATH}/`,
      '/api/task-logs/manual-other/preview',
    ]) {
      expect(isManualNotificationPath(path)).toBe(false)
    }
  })
})
