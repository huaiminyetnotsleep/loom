import { describe, expect, it } from 'vitest'
import type {
  NotificationBusinessErrorCode,
  NotificationErrorCode,
} from '@loom/contracts/notifications'
import { ApiError } from '@/api/client'
import {
  NOTIFICATION_ERROR_TEXT,
  describeNotificationCode,
  describeNotificationError,
  isChannelLimitReachedError,
  isChannelNotFoundError,
} from '../notification-errors'

describe('describeNotificationCode', () => {
  it.each<[NotificationBusinessErrorCode]>([
    ['channel_not_found'],
    ['channel_limit_reached'],
    ['invalid_request'],
  ])('maps business error code %s to Chinese', (code) => {
    expect(describeNotificationCode(code)).toBe(NOTIFICATION_ERROR_TEXT[code])
    expect(describeNotificationCode(code)).not.toBe(code)
  })

  it.each<[NotificationErrorCode]>([
    ['invalid_config'],
    ['rejected'],
    ['rate_limited'],
    ['timeout'],
    ['network'],
    ['http_error'],
    ['unknown'],
  ])('maps delivery error code %s to Chinese', (code) => {
    expect(describeNotificationCode(code)).toBe(NOTIFICATION_ERROR_TEXT[code])
    expect(describeNotificationCode(code)).not.toBe(code)
  })

  it('falls back to the prefixed code for an unknown error code', () => {
    expect(describeNotificationCode('not_a_real_code')).toBe('操作失败（not_a_real_code）')
  })
})

describe('describeNotificationError', () => {
  it('uses the notification mapping for known business and delivery codes', () => {
    expect(describeNotificationError(new ApiError(409, 'channel_limit_reached'), '保存失败')).toBe(
      '通知渠道数量已达上限（最多 20 个）',
    )
    expect(describeNotificationError(new ApiError(400, 'invalid_config'), '保存失败')).toBe(
      '配置无效，请检查填写内容',
    )
  })

  it('keeps the shared wording for unrelated known codes', () => {
    expect(describeNotificationError(new ApiError(401, 'invalid_credentials'), '保存失败')).toBe(
      '密码错误',
    )
  })

  it.each([
    ['system_timezone_corrupted', '系统时区设置已损坏，请前往系统设置重新选择时区并保存'],
    ['system_timezone_unavailable', '系统时区暂时不可用，请稍后重试'],
  ])('maps %s to actionable Chinese guidance without leaking the raw code', (code, expected) => {
    // 后端这些业务错误实际返回 500；文案只由稳定错误码决定，与状态码无关。
    const message = describeNotificationError(new ApiError(500, code), '保存失败')
    expect(message).toBe(expected)
    expect(message).not.toContain(code)
    expect(message).not.toContain('保存失败')
    expect(describeNotificationError(new ApiError(409, code), '保存失败')).toBe(expected)
  })

  it('falls back to the prefixed code for unknown error codes', () => {
    expect(describeNotificationError(new ApiError(500, 'request_failed'), '保存失败')).toBe(
      '保存失败（request_failed）',
    )
  })

  it('reports a network error without an ApiError', () => {
    expect(describeNotificationError(new TypeError('fetch failed'), '保存失败')).toBe(
      '网络错误，请重试',
    )
  })
})

describe('isChannelNotFoundError', () => {
  it('recognizes 404 responses and channel_not_found', () => {
    expect(isChannelNotFoundError(new ApiError(404, 'channel_not_found'))).toBe(true)
    expect(isChannelNotFoundError(new ApiError(404, 'not_found'))).toBe(true)
    expect(isChannelNotFoundError(new ApiError(409, 'channel_not_found'))).toBe(true)
  })

  it('rejects other API errors and non-API errors', () => {
    expect(isChannelNotFoundError(new ApiError(400, 'invalid_request'))).toBe(false)
    expect(isChannelNotFoundError(new ApiError(500, 'request_failed'))).toBe(false)
    expect(isChannelNotFoundError(new TypeError('fetch failed'))).toBe(false)
  })
})

describe('isChannelLimitReachedError', () => {
  it('recognizes channel_limit_reached regardless of status', () => {
    expect(isChannelLimitReachedError(new ApiError(409, 'channel_limit_reached'))).toBe(true)
    expect(isChannelLimitReachedError(new ApiError(400, 'channel_limit_reached'))).toBe(true)
  })

  it('rejects other API errors and non-API errors', () => {
    expect(isChannelLimitReachedError(new ApiError(404, 'channel_not_found'))).toBe(false)
    expect(isChannelLimitReachedError(new TypeError('fetch failed'))).toBe(false)
  })
})
