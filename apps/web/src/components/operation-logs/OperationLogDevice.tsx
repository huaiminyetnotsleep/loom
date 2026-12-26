import type { LucideIcon } from 'lucide-react'
import { Bot, CircleHelp, Monitor, Smartphone, Tablet } from 'lucide-react'
import type {
  OperationLogBrowser,
  OperationLogDeviceType,
  OperationLogOperatingSystem,
} from '@loom/contracts/operation-logs'
import { TABLE_EMPTY_VALUE_CLASS } from '@/components/shared/list-layout'
import { cn } from '@/lib/utils'
import {
  formatOperationLogBrowser,
  formatOperationLogDeviceType,
  formatOperationLogOperatingSystem,
} from './operation-log-labels'

/** 设备类型对应的图标；未识别时为问号图标。 */
function operationLogDeviceIcon(deviceType: OperationLogDeviceType | null): LucideIcon {
  if (deviceType === null) return CircleHelp
  const icons: Record<OperationLogDeviceType, LucideIcon> = {
    desktop: Monitor,
    mobile: Smartphone,
    tablet: Tablet,
    bot: Bot,
    other: CircleHelp,
  }
  return icons[deviceType]
}

export interface OperationLogDeviceLog {
  device_type: OperationLogDeviceType | null
  browser: OperationLogBrowser | null
  browser_version: string | null
  os: OperationLogOperatingSystem | null
  os_version: string | null
}

export interface OperationLogDeviceProps {
  log: OperationLogDeviceLog
  className?: string
}

/**
 * 操作设备展示：设备类型图标 + 浏览器（含可识别版本）+ 操作系统（含可识别版本）。
 * 缺失的系统或浏览器不拼接、不写「未识别」；全部缺失时显示空值占位「—」。
 * 有浏览器/系统时设备类型保留在读屏文本中，视觉上由图标表达。
 */
export function OperationLogDevice({ log, className }: OperationLogDeviceProps) {
  const deviceTypeLabel = formatOperationLogDeviceType(log.device_type)
  const browser = formatOperationLogBrowser(log.browser, log.browser_version)
  const os = formatOperationLogOperatingSystem(log.os, log.os_version)
  const Icon = operationLogDeviceIcon(log.device_type)

  if (browser === null && os === null) {
    if (deviceTypeLabel === null) {
      return <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
    }
    return (
      <div className={cn('flex min-w-0 items-center gap-2', className)}>
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 wrap-anywhere text-xs leading-snug text-foreground/85">
          {deviceTypeLabel}
        </span>
      </div>
    )
  }

  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-col gap-0.5">
        {deviceTypeLabel !== null && <span className="sr-only">{deviceTypeLabel}：</span>}
        {browser !== null && (
          <span
            className="min-w-0 wrap-anywhere text-xs leading-snug text-foreground/85"
            title={browser}
          >
            {browser}
          </span>
        )}
        {os !== null && (
          <span
            className="min-w-0 wrap-anywhere text-xs leading-snug text-muted-foreground"
            title={os}
          >
            {os}
          </span>
        )}
      </div>
    </div>
  )
}
