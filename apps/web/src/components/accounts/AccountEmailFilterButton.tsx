import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface AccountEmailFilterButtonProps {
  /** 要筛选的绑定邮箱；原样展示（title 与读屏名称含完整邮箱）。 */
  email: string
  /** 额外样式；表格与卡片用它注入宽度、字号与配色。 */
  className?: string
  /** 点击后把账号列表筛选到该邮箱；筛选写入与焦点移动由页面统一处理。 */
  onEmailFilter: (email: string) => void
}

/** 绑定邮箱的筛选入口：点它把列表筛选到该邮箱，读屏读出「按邮箱 … 筛选」；复制按钮另行并排提供。 */
export function AccountEmailFilterButton({
  email,
  className,
  onEmailFilter,
}: AccountEmailFilterButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      title={email}
      aria-label={`按邮箱 ${email} 筛选`}
      onClick={() => onEmailFilter(email)}
      className={cn(
        'h-auto min-w-0 justify-start gap-0 px-1 py-0.5 -mx-1 font-mono font-normal hover:bg-transparent hover:underline',
        className,
      )}
    >
      <span className="min-w-0 truncate">{email}</span>
    </Button>
  )
}
