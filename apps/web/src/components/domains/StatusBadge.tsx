import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import type { DomainRow } from '@/api'

const config: Record<DomainRow['status'], { label: string; className: string }> = {
  expired: {
    label: '已过期',
    className: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400',
  },
  expiring_soon: {
    label: '即将到期',
    className: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
  },
  active: {
    label: '正常',
    className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
}

export function StatusBadge({
  status,
  className,
}: {
  status: DomainRow['status']
  className?: string
}) {
  const item = config[status]
  return <Badge className={cn(item.className, className)}>{item.label}</Badge>
}
