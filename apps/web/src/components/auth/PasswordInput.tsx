import type { ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export interface PasswordInputProps extends Omit<ComponentProps<'input'>, 'type'> {
  /** 是否以明文显示；由调用方按字段单独维护。 */
  revealed: boolean
  onRevealedChange: (next: boolean) => void
  /** 字段名称（如「密码」「初始化令牌」），用于拼接切换按钮的可访问名称。 */
  label: string
}

/**
 * 密码类输入框：右侧幽灵按钮切换明文/掩码。
 * 按钮 type="button"，绝不触发表单提交；切换按钮自身始终可键盘聚焦。
 */
export function PasswordInput({
  revealed,
  onRevealedChange,
  label,
  className,
  id,
  ...props
}: PasswordInputProps) {
  return (
    <div className="relative">
      <Input
        {...props}
        id={id}
        type={revealed ? 'text' : 'password'}
        className={cn('pr-9', className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="absolute top-1/2 right-1 -translate-y-1/2"
        aria-label={`${revealed ? '隐藏' : '显示'}${label}`}
        aria-pressed={revealed}
        aria-controls={id}
        onClick={() => onRevealedChange(!revealed)}
      >
        {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  )
}
