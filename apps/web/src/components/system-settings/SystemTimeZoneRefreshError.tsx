import { QueryErrorState } from '@/components/shared/QueryErrorState'
import {
  describeSystemSettingsRefreshError,
  type SystemSettingsRefreshErrorKind,
} from '@/components/system-settings/system-settings-errors'

export interface SystemTimeZoneRefreshErrorProps {
  /** 有缓存但后台刷新失败的原因。 */
  refreshErrorKind: SystemSettingsRefreshErrorKind
  onRetry: () => void
  retrying?: boolean
  className?: string
}

/**
 * 依赖系统时区的页面共用的紧凑刷新失败提示：
 * 沿用固定脱敏文案、紧凑样式与重试按钮的焦点/忙碌语义。
 */
export function SystemTimeZoneRefreshError({
  refreshErrorKind,
  onRetry,
  retrying = false,
  className,
}: SystemTimeZoneRefreshErrorProps) {
  return (
    <QueryErrorState
      variant="compact"
      title="未能刷新系统时区。"
      description={describeSystemSettingsRefreshError(refreshErrorKind)}
      onRetry={onRetry}
      retrying={retrying}
      className={className}
    />
  )
}
