import { CopyButton } from '@/components/shared/CopyButton'
import { TABLE_EMPTY_VALUE_CLASS } from '@/components/shared/list-layout'
import { cn } from '@/lib/utils'

export interface OperationLogIpProps {
  ip: string | null
  className?: string
  /** 传给复制按钮的附加样式（桌面表格用于悬停显隐，窄屏卡片保持常显）。 */
  copyClassName?: string
}

/**
 * IP 地址展示与一键复制：完整显示 IPv4 / IPv6（长 IPv6 可换行不挤出布局），
 * 复制按钮使用完整地址并阻止冒泡，不会触发所在行或卡片的详情；IP 缺失时只显示「—」。
 * 复制结果由共享 CopyButton 管理，过期请求不会误弹提示。
 */
export function OperationLogIp({ ip, className, copyClassName }: OperationLogIpProps) {
  if (ip === null) {
    return <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
  }
  return (
    <div className={cn('flex min-w-0 items-center gap-0.5', className)}>
      <span
        className="min-w-0 text-xs leading-snug break-all wrap-anywhere font-mono text-foreground/85"
        title={ip}
      >
        {ip}
      </span>
      <CopyButton
        value={ip}
        label={`复制 IP 地址 ${ip}`}
        copiedMessage="已复制 IP 地址"
        tooltip="复制 IP 地址"
        className={cn('size-6 shrink-0', copyClassName)}
      />
    </div>
  )
}
