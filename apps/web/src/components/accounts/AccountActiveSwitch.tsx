import type { AccountRow } from '@/api'
import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'

export interface AccountActiveSwitchProps {
  account: AccountRow
  /** 该账号的启用请求是否进行中。 */
  toggling: boolean
  onToggle: (account: AccountRow) => void
  /** 开关的无障碍名称；推荐带上账号的展示标签，与状态无关。 */
  label: string
  /** 额外样式，窄屏卡片用它控制与标题的对齐。 */
  className?: string
}

/**
 * 账号启用开关：进行中不用 disabled（禁用会把焦点甩到 body，键盘用户得重新 Tab），
 * 改用 aria-disabled + 半透明外观，并在这里忽略重复触发。
 */
export function AccountActiveSwitch({
  account,
  toggling,
  onToggle,
  label,
  className,
}: AccountActiveSwitchProps) {
  return (
    <Switch
      checked={account.is_active}
      onCheckedChange={() => {
        if (toggling) return
        onToggle(account)
      }}
      aria-disabled={toggling || undefined}
      className={cn(toggling && 'opacity-50', className)}
      aria-label={label}
    />
  )
}
