import {
  NOTIFICATION_CHANNEL_LIMIT,
  type NotificationBusinessErrorCode,
  type NotificationErrorCode,
} from '@loom/contracts/notifications'
import { ApiError } from '@/api/client'
import { API_ERROR_TEXT, describeApiError } from '@/lib/api-errors'

/** 通知模块错误码的中文提示：三个业务错误码与七个发送失败错误码统一在这里映射。 */
export const NOTIFICATION_ERROR_TEXT = {
  channel_not_found: '通知渠道不存在或已被删除',
  channel_limit_reached: `通知渠道数量已达上限（最多 ${NOTIFICATION_CHANNEL_LIMIT} 个）`,
  invalid_request: '请求内容无效，请检查填写内容',
  invalid_config: '配置无效，请检查填写内容',
  rejected: '对方拒绝了请求，请检查凭据或地址是否有效',
  rate_limited: '发送过于频繁，已被对方限流，请稍后再试',
  timeout: '发送超时，请稍后重试',
  network: '网络错误，无法连接到对方服务',
  http_error: '对方服务返回了错误状态',
  unknown: '未知错误，请稍后重试',
} as const satisfies Record<NotificationBusinessErrorCode | NotificationErrorCode, string>

const NOTIFICATION_ERROR_LOOKUP: ReadonlyMap<string, string> = new Map(
  Object.entries(NOTIFICATION_ERROR_TEXT),
)

/** 把通知错误码转成中文提示；未登记的错误码回退为带错误码的「操作失败」。 */
export function describeNotificationCode(code: string): string {
  return NOTIFICATION_ERROR_LOOKUP.get(code) ?? `操作失败（${code}）`
}

/** 把通知接口的错误转成用户可读文案；未命中映射表时回退到带错误码的前缀文案。 */
export function describeNotificationError(error: unknown, fallbackPrefix: string): string {
  return describeApiError(error, { ...API_ERROR_TEXT, ...NOTIFICATION_ERROR_TEXT }, fallbackPrefix)
}

/** 服务端用 404 + channel_not_found 表示渠道已不存在；也兼容单独的 404。 */
export function isChannelNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.code === 'channel_not_found')
}

/** 服务端在渠道数量已达上限时返回 channel_limit_reached。 */
export function isChannelLimitReachedError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'channel_limit_reached'
}
