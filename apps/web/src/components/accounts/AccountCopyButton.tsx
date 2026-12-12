import { Copy } from 'lucide-react'
import { copyAccountValue } from './account-copy'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export interface AccountCopyButtonProps {
  /** 要复制的实际字段值；原样进入剪贴板。 */
  value: string
  /** 复制的是哪个字段，决定提示文案。 */
  field: 'identifier' | 'email'
  /** 完整的无障碍名称，如「复制 GitHub 的登录账号」。 */
  label: string
}

/** 行内一键复制：只复制传入的实际字段值，成功与失败都用 toast 反馈，不触发其他动作。 */
export function AccountCopyButton({ value, field, label }: AccountCopyButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={label}
          onClick={() => {
            void copyAccountValue(value, field)
          }}
        >
          <Copy aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        复制
      </TooltipContent>
    </Tooltip>
  )
}
