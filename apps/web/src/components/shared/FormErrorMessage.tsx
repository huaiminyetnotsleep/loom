import { CircleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface FormErrorMessageProps {
  /** 表单级保存错误；为空时不渲染任何节点，避免占位或空白播报。 */
  message?: string | null
  className?: string
}

/**
 * 表单级错误提示条：由表单放在可滚动内容区之外、底部操作栏正上方。
 * 限制最大高度并允许内部滚动，长文案不会挤掉主滚动区或操作按钮；不接管焦点。
 */
export function FormErrorMessage({ message, className }: FormErrorMessageProps) {
  if (!message) return null
  return (
    <div
      role="alert"
      className={cn(
        'flex max-h-[min(6rem,calc(100dvh_-_10rem))] shrink-0 items-start gap-2 overflow-y-auto border-t border-destructive/15 bg-destructive/5 px-5 py-2.5 text-sm leading-5 text-destructive dark:border-destructive/20 dark:bg-destructive/10',
        className,
      )}
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">{message}</p>
    </div>
  )
}
