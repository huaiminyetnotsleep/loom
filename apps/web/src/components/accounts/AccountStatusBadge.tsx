import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'

const ACTIVE_ITEM = {
  label: '启用',
  className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
} as const

const INACTIVE_ITEM = {
  label: '已停用',
  className: 'bg-secondary text-secondary-foreground',
} as const

/** 账号启用状态的只读徽标；切换开关属于后续任务。 */
export function AccountStatusBadge({
  isActive,
  className,
}: {
  isActive: boolean
  className?: string
}) {
  const item = isActive ? ACTIVE_ITEM : INACTIVE_ITEM
  return <Badge className={cn(item.className, className)}>{item.label}</Badge>
}
