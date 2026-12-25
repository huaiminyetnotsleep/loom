import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import type { DomainRow } from '@/api'

/** 域名状态的中文文案，表格读屏文字与状态标签共用一份。 */
export const DOMAIN_STATUS_LABEL: Record<DomainRow['status'], string> = {
  expired: '已过期',
  expiring_soon: '即将到期',
  active: '正常',
}

/** 域名状态到主色背景类（danger/warn/ok）的映射：状态圆点与详情抽屉进度条共用一份。 */
export const DOMAIN_STATUS_COLOR_CLASS: Record<DomainRow['status'], string> = {
  expired: 'bg-status-danger',
  expiring_soon: 'bg-status-warn',
  active: 'bg-status-ok',
}

const badgeClass: Record<DomainRow['status'], string> = {
  expired: 'bg-status-danger-soft text-status-danger',
  expiring_soon: 'bg-status-warn-soft text-status-warn',
  active: 'bg-status-ok-soft text-status-ok',
}

export function StatusBadge({
  status,
  className,
}: {
  status: DomainRow['status']
  className?: string
}) {
  return <Badge className={cn(badgeClass[status], className)}>{DOMAIN_STATUS_LABEL[status]}</Badge>
}
