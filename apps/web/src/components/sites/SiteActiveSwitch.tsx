import type { SiteRow } from '@/api'
import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'

export interface SiteActiveSwitchProps {
  site: SiteRow
  /** 该站点的启用请求是否进行中。 */
  toggling: boolean
  onToggle: (site: SiteRow) => void
  className?: string
}

/**
 * 站点启用开关：进行中不用 disabled（禁用会把焦点甩到 body，键盘用户得重新 Tab），
 * 改用 aria-disabled + 半透明外观，并在这里忽略重复触发。
 */
export function SiteActiveSwitch({ site, toggling, onToggle, className }: SiteActiveSwitchProps) {
  return (
    <Switch
      checked={site.is_active}
      onCheckedChange={() => {
        if (toggling) return
        onToggle(site)
      }}
      aria-disabled={toggling || undefined}
      className={cn(toggling && 'opacity-50', className)}
      aria-label={`启用 ${site.name}`}
    />
  )
}
