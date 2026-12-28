import { ApiError } from '@/api/client'

/** 全局错误码文案表。组件专属、需要差异化措辞的错误码可在组件内合并覆盖。 */
export const API_ERROR_TEXT: Record<string, string> = {
  invalid_credentials: '密码错误',
  locked_out: '失败次数过多，请 15 分钟后再试',
  already_setup: '已初始化，请直接登录',
  invalid_setup_token: '初始化令牌错误或未填写，请核对部署时设置的 LOOM_SETUP_TOKEN',
  setup_token_unconfigured: '服务端未配置初始化令牌，请在部署环境设置 LOOM_SETUP_TOKEN 后重启',
  origin_mismatch: '请求来源校验失败：请确认反向代理保留了 Host 和协议头',
  // 业务写操作遇到系统时区异常时的统一中文指引，避免向表单/通知界面透传原始错误码。
  system_timezone_corrupted: '系统时区设置已损坏，请前往系统设置重新选择时区并保存',
  system_timezone_unavailable: '系统时区暂时不可用，请稍后重试',
  // 通用兜底；域名、站点模块会用自己的文案覆盖。
  invalid_input: '输入无效，请检查填写内容',
}

/** 将 ApiError 映射为用户可读文案；未命中映射表时回退到带错误码的前缀文案。 */
export function describeApiError(
  error: unknown,
  messages: Record<string, string> = API_ERROR_TEXT,
  fallbackPrefix: string,
): string {
  if (error instanceof ApiError) {
    return messages[error.code] ?? `${fallbackPrefix}（${error.code}）`
  }
  return '网络错误，请重试'
}
