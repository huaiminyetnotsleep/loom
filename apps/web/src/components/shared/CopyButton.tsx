import { Copy } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { copyAndNotify } from './copy-and-notify'

/** 默认失败文案，与账号页一致：剪贴板被拒绝或不可用时给出可重试的提示。 */
const DEFAULT_FAILED_MESSAGE = '复制失败'
const DEFAULT_FAILED_DESCRIPTION = '剪贴板不可用，请重试'

export interface CopyButtonProps {
  /** 要复制的实际文本；原样进入剪贴板。 */
  value: string
  /** 完整的无障碍名称，如「复制域名 example.com」。 */
  label: string
  /** 复制成功的 toast 文案，如「已复制域名」。 */
  copiedMessage: string
  /** 悬停提示文案；默认「复制」。 */
  tooltip?: string
  /** 复制失败的 toast 文案；默认与账号页一致。 */
  failedMessage?: string
  /** 失败提示的补充说明；默认与账号页一致。 */
  failedDescription?: string
  /** 额外样式；窄屏卡片用它放大触控区域。 */
  className?: string
}

/** 行内一键复制按钮：只复制传入的文本，成功与失败都用 toast 反馈，不触发其他动作。 */
export function CopyButton({
  value,
  label,
  copiedMessage,
  tooltip = '复制',
  failedMessage = DEFAULT_FAILED_MESSAGE,
  failedDescription = DEFAULT_FAILED_DESCRIPTION,
  className,
}: CopyButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn('size-6 shrink-0 text-muted-foreground hover:text-foreground', className)}
          aria-label={label}
          onClick={() => {
            void copyAndNotify(value, copiedMessage, failedMessage, failedDescription)
          }}
        >
          <Copy aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
