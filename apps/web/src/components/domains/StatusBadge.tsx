import { Badge } from '@/components/ui/badge'
import type { DomainRow } from '@/api'

const config: Record<DomainRow['status'], { label: string; className: string }> = {
  expired: { label: '已过期', className: 'bg-red-100 text-red-700' },
  expiring_soon: { label: '即将到期', className: 'bg-amber-100 text-amber-700' },
  active: { label: '正常', className: 'bg-emerald-100 text-emerald-700' },
}

export function StatusBadge({ status }: { status: DomainRow['status'] }) {
  const item = config[status]
  return <Badge className={item.className}>{item.label}</Badge>
}
