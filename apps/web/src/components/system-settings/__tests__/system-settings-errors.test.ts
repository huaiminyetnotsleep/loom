import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import {
  InvalidSystemSettingsResponseError,
  SystemSettingsRequestTimeoutError,
} from '@/api/system-settings'
import {
  classifySystemSettingsError,
  describeSystemSettingsLoadError,
  describeSystemSettingsRefreshError,
  describeSystemTimeZoneSaveError,
  InvalidTimeZoneSelectionError,
  isFatalSystemSettingsErrorKind,
  isRecoverableRefreshErrorKind,
  StaleSystemSettingsSaveError,
  systemTimeZoneApiErrorKind,
} from '../system-settings-errors'

describe('systemTimeZoneApiErrorKind', () => {
  it('classifies only explicit time zone API error codes as time zone errors', () => {
    expect(systemTimeZoneApiErrorKind(new ApiError(500, 'system_timezone_corrupted'))).toBe(
      'corrupted',
    )
    expect(systemTimeZoneApiErrorKind(new ApiError(500, 'system_timezone_unavailable'))).toBe(
      'unavailable',
    )
    expect(systemTimeZoneApiErrorKind(new ApiError(500, 'internal_error'))).toBeNull()
    expect(systemTimeZoneApiErrorKind(new ApiError(404, 'not_found'))).toBeNull()
    expect(systemTimeZoneApiErrorKind(new ApiError(401, 'unauthorized'))).toBeNull()
    expect(systemTimeZoneApiErrorKind(new Error('Failed to fetch'))).toBeNull()
    expect(systemTimeZoneApiErrorKind(null)).toBeNull()
    // 仅凭形状相似的对象不能冒充 ApiError 触发时区专用提示。
    expect(systemTimeZoneApiErrorKind({ code: 'system_timezone_corrupted' })).toBeNull()
  })
})

describe('classifySystemSettingsError', () => {
  it('maps server error codes to explicit kinds', () => {
    expect(classifySystemSettingsError(new ApiError(500, 'system_timezone_corrupted'))).toBe(
      'corrupted',
    )
    expect(classifySystemSettingsError(new ApiError(500, 'system_timezone_unavailable'))).toBe(
      'unavailable',
    )
    expect(classifySystemSettingsError(new ApiError(400, 'invalid_request'))).toBe('invalid')
    expect(classifySystemSettingsError(new ApiError(401, 'unauthorized'))).toBe('unauthorized')
    expect(classifySystemSettingsError(new ApiError(404, 'not_found'))).toBe('unknown')
    expect(classifySystemSettingsError(new ApiError(503, 'service_down'))).toBe('unavailable')
  })

  it('maps network failures, timeout, invalid responses, aborts and client guard errors', () => {
    expect(classifySystemSettingsError(new Error('offline'))).toBe('network')
    expect(classifySystemSettingsError(new TypeError('Failed to fetch'))).toBe('network')
    expect(classifySystemSettingsError(new SystemSettingsRequestTimeoutError())).toBe('timeout')
    expect(classifySystemSettingsError(new InvalidSystemSettingsResponseError())).toBe('invalid')
    expect(classifySystemSettingsError(new InvalidTimeZoneSelectionError())).toBe('invalid')
    expect(classifySystemSettingsError(new StaleSystemSettingsSaveError())).toBe('cancelled')
    expect(classifySystemSettingsError(new DOMException('aborted', 'AbortError'))).toBe('cancelled')
  })

  it('separates recoverable refresh errors from fatal ones', () => {
    for (const kind of ['network', 'timeout', 'unavailable'] as const) {
      expect(isRecoverableRefreshErrorKind(kind)).toBe(true)
      expect(isFatalSystemSettingsErrorKind(kind)).toBe(false)
    }
    for (const kind of ['corrupted', 'invalid', 'unauthorized', 'unknown'] as const) {
      expect(isRecoverableRefreshErrorKind(kind)).toBe(false)
      expect(isFatalSystemSettingsErrorKind(kind)).toBe(true)
    }
    expect(isRecoverableRefreshErrorKind('cancelled')).toBe(false)
    expect(isFatalSystemSettingsErrorKind('cancelled')).toBe(false)
  })
})

describe('fixed error copy', () => {
  it('never includes raw server or exception content', () => {
    const error = new ApiError(500, 'system_timezone_corrupted', [
      { path: 'timeZone', message: 'server-secret-detail' },
    ])
    const kind = classifySystemSettingsError(error)
    const load = describeSystemSettingsLoadError(kind)
    const save = describeSystemTimeZoneSaveError(kind)
    expect(`${load.title}${load.description}${save ?? ''}`).not.toContain('server-secret-detail')
    expect(`${load.title}${load.description}${save ?? ''}`).not.toContain(
      'system_timezone_corrupted',
    )

    const unknown = describeSystemSettingsLoadError(
      classifySystemSettingsError(new Error('stack trace secret')),
    )
    expect(`${unknown.title}${unknown.description}`).not.toContain('stack trace secret')
  })

  it('gives corrupted reads a repair-oriented message and retryable unavailable/timeout copy', () => {
    expect(describeSystemSettingsLoadError('corrupted').description).toContain('重新选择')
    expect(describeSystemSettingsLoadError('unavailable').description).toContain('重试')
    expect(describeSystemSettingsLoadError('timeout').title).toContain('超时')
    expect(describeSystemSettingsLoadError('timeout').description).toContain('重试')
    expect(describeSystemSettingsLoadError('invalid').title).toContain('无效')
    expect(describeSystemTimeZoneSaveError('unavailable')).toContain('重试')
    expect(describeSystemTimeZoneSaveError('timeout')).toContain('超时')
    expect(describeSystemTimeZoneSaveError('invalid')).toContain('无效')
    expect(describeSystemTimeZoneSaveError('cancelled')).toBeNull()
  })

  it('describes stale refresh failures explicitly as last-synced data, not fresh sync', () => {
    for (const kind of ['network', 'timeout', 'unavailable'] as const) {
      const copy = describeSystemSettingsRefreshError(kind)
      expect(copy).toContain('当前显示上次同步的设置')
      expect(copy).toContain('重试')
    }
  })
})
