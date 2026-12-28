import { ApiError } from '@/api/client'
import {
  InvalidSystemSettingsResponseError,
  SystemSettingsRequestTimeoutError,
} from '@/api/system-settings'

/** 系统设置读取/保存失败原因；只用于选择固定的用户文案，不透传服务端原始内容。 */
export type SystemSettingsErrorKind =
  | 'corrupted'
  | 'unavailable'
  | 'timeout'
  | 'invalid'
  | 'unauthorized'
  | 'network'
  | 'unknown'
  | 'cancelled'

/** 有缓存时仍可保留上次成功配置的后台刷新失败种类。 */
export type SystemSettingsRefreshErrorKind = 'network' | 'timeout' | 'unavailable'

/** 选择的值不是合法可写时区（客户端边界校验失败，不会发出请求）。 */
export class InvalidTimeZoneSelectionError extends Error {
  constructor() {
    super('Invalid time zone selection')
    this.name = 'InvalidTimeZoneSelectionError'
  }
}

/** 保存请求返回前会话已退出或已切换，结果不应写回共享状态。 */
export class StaleSystemSettingsSaveError extends Error {
  constructor() {
    super('Stale system settings save')
    this.name = 'StaleSystemSettingsSaveError'
  }
}

/** 明确的系统时区异常错误码对应的提示类别；其余错误（含伪对象）返回 null。 */
export type SystemTimeZoneApiErrorKind = 'corrupted' | 'unavailable'

/**
 * 只有 `ApiError` 且错误码明确为系统时区异常时才归为时区错误；
 * 其余 500/404、网络错误或伪对象保持调用方原有的通用失败处理。
 */
export function systemTimeZoneApiErrorKind(error: unknown): SystemTimeZoneApiErrorKind | null {
  if (!(error instanceof ApiError)) return null
  if (error.code === 'system_timezone_corrupted') return 'corrupted'
  if (error.code === 'system_timezone_unavailable') return 'unavailable'
  return null
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  )
}

/** 将读取或保存抛出的异常映射为可辨别的原因类别。 */
export function classifySystemSettingsError(error: unknown): SystemSettingsErrorKind {
  if (error instanceof InvalidTimeZoneSelectionError) return 'invalid'
  if (error instanceof InvalidSystemSettingsResponseError) return 'invalid'
  if (error instanceof SystemSettingsRequestTimeoutError) return 'timeout'
  if (error instanceof StaleSystemSettingsSaveError) return 'cancelled'
  if (isAbortError(error)) return 'cancelled'
  if (error instanceof ApiError) {
    if (error.status === 401 || error.code === 'unauthorized') return 'unauthorized'
    const timeZoneErrorKind = systemTimeZoneApiErrorKind(error)
    if (timeZoneErrorKind !== null) return timeZoneErrorKind
    if (error.code === 'invalid_request' || error.code === 'invalid_input') return 'invalid'
    if (error.status >= 500) return 'unavailable'
    return 'unknown'
  }
  return 'network'
}

/** 纯网络错误、超时或服务暂时不可用：已有缓存时可继续显示并标注未能刷新。 */
export function isRecoverableRefreshErrorKind(
  kind: SystemSettingsErrorKind,
): kind is SystemSettingsRefreshErrorKind {
  return kind === 'network' || kind === 'timeout' || kind === 'unavailable'
}

/**
 * 不可退回旧缓存的失败：损坏、非法/不可识别响应、401 或未知错误。
 * 取消只是主动中止，不作为持久失败记录。
 */
export function isFatalSystemSettingsErrorKind(kind: SystemSettingsErrorKind): boolean {
  return kind !== 'cancelled' && !isRecoverableRefreshErrorKind(kind)
}

export interface SystemSettingsLoadErrorCopy {
  title: string
  description: string
}

/** 读取失败时的固定标题与说明，不包含服务端异常或响应原文。 */
export function describeSystemSettingsLoadError(
  errorKind: SystemSettingsErrorKind,
): SystemSettingsLoadErrorCopy {
  switch (errorKind) {
    case 'corrupted':
      return {
        title: '系统时区设置已损坏。',
        description: '请重新选择一个有效的时区并保存，以修复系统时区设置。',
      }
    case 'unavailable':
      return {
        title: '系统时区暂时无法读取。',
        description: '服务暂时不可用，请稍后重试。',
      }
    case 'timeout':
      return {
        title: '系统时区加载超时。',
        description: '请求超时，请稍后重试。',
      }
    case 'invalid':
      return {
        title: '系统时区数据无效。',
        description: '服务返回了无法识别的时区设置，请重试。',
      }
    case 'unauthorized':
      return {
        title: '登录状态已失效。',
        description: '请重新登录后再试。',
      }
    case 'unknown':
    case 'network':
    case 'cancelled':
      return {
        title: '系统时区加载失败。',
        description: '请检查网络后重试。',
      }
  }
}

/** 已有缓存但后台刷新失败时的固定说明：明确标注不是刚同步，可重试。 */
export function describeSystemSettingsRefreshError(
  errorKind: SystemSettingsRefreshErrorKind,
): string {
  switch (errorKind) {
    case 'network':
      return '网络异常，未能刷新系统时区；当前显示上次同步的设置，可稍后重试。'
    case 'timeout':
      return '刷新系统时区超时；当前显示上次同步的设置，可稍后重试。'
    case 'unavailable':
      return '系统时区服务暂时不可用，未能刷新；当前显示上次同步的设置，可稍后重试。'
  }
}

/** 保存失败时的固定提示，不显示服务端返回的原始错误内容。 */
export function describeSystemTimeZoneSaveError(errorKind: SystemSettingsErrorKind): string | null {
  switch (errorKind) {
    case 'corrupted':
      return '系统时区设置已损坏，请重新选择时区并保存。'
    case 'unavailable':
      return '系统时区保存失败：服务暂时不可用，请稍后重试。'
    case 'timeout':
      return '保存系统时区超时，时区未确认保存，请重试。'
    case 'invalid':
      return '时区设置无效，请重新选择合法的地区时区或 UTC。'
    case 'unauthorized':
      return '登录状态已失效，请重新登录后再试。'
    case 'network':
      return '网络错误，时区未保存，请重试。'
    case 'unknown':
      return '保存失败，请稍后重试。'
    case 'cancelled':
      return null
  }
}
