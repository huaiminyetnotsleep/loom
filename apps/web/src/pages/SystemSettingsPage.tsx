import { SystemTimeZoneSection } from '@/components/system-settings/SystemTimeZoneSection'
import {
  useSystemTimeZone,
  useUpdateSystemTimeZone,
} from '@/components/system-settings/use-system-settings'

/**
 * 系统设置页：只装配共享系统时区读取状态与保存动作，
 * 时间设置的交互、草稿和预览都在 SystemTimeZoneSection 及组件层。
 */
export default function SystemSettingsPage() {
  const state = useSystemTimeZone()
  const update = useUpdateSystemTimeZone()

  return (
    <div className="w-full space-y-6">
      <SystemTimeZoneSection
        status={state.status}
        timeZone={state.timeZone}
        errorKind={state.errorKind}
        refreshErrorKind={state.refreshErrorKind}
        retrying={state.retrying}
        onRetry={state.retry}
        saving={update.saving}
        saveError={update.errorMessage}
        onSave={update.save}
      />
    </div>
  )
}
