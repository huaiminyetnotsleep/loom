import { Button } from '@/components/ui/button'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import {
  describeSystemSettingsLoadError,
  type SystemSettingsErrorKind,
} from '@/components/system-settings/system-settings-errors'
import { paths } from '@/routes/paths'

export interface DomainSystemTimeZoneErrorProps {
  /** 系统时区读取失败的类别；缺省按无法识别的数据展示，不透传服务端原文。 */
  errorKind: SystemSettingsErrorKind | null
  onRetry: () => void
  retrying?: boolean
}

/**
 * 域名页的系统时区错误态：沿用统一错误块与固定脱敏文案，
 * 不猜测日期；损坏时额外提供前往系统设置修复的入口。
 */
export function DomainSystemTimeZoneError({
  errorKind,
  onRetry,
  retrying = false,
}: DomainSystemTimeZoneErrorProps) {
  const copy = describeSystemSettingsLoadError(errorKind ?? 'invalid')
  return (
    <div className="space-y-3">
      <QueryErrorState
        title={copy.title}
        description={copy.description}
        onRetry={onRetry}
        retrying={retrying}
      />
      {errorKind === 'corrupted' && (
        <div className="flex justify-center">
          <Button asChild variant="outline" size="sm">
            <a href={paths.systemSettings}>前往系统设置修复</a>
          </Button>
        </div>
      )}
    </div>
  )
}
