import { CopyButton } from '@/components/shared/CopyButton'
import {
  ACCOUNT_COPIED_MESSAGES,
  ACCOUNT_COPY_FAILED_DESCRIPTION,
  ACCOUNT_COPY_FAILED_MESSAGE,
} from './account-toast'
import type { AccountCopyField } from './account-toast'

export interface AccountCopyButtonProps {
  /** 要复制的实际字段值；原样进入剪贴板。 */
  value: string
  /** 复制的是哪个字段，决定提示文案。 */
  field: AccountCopyField
  /** 完整的无障碍名称，如「复制 GitHub 的登录账号」。 */
  label: string
  /** 额外样式；窄屏卡片用它放大触控区域。 */
  className?: string
}

/** 行内一键复制：只复制传入的实际字段值，成功与失败都用 toast 反馈，不触发其他动作。 */
export function AccountCopyButton({ value, field, label, className }: AccountCopyButtonProps) {
  return (
    <CopyButton
      value={value}
      label={label}
      copiedMessage={ACCOUNT_COPIED_MESSAGES[field]}
      failedMessage={ACCOUNT_COPY_FAILED_MESSAGE}
      failedDescription={ACCOUNT_COPY_FAILED_DESCRIPTION}
      className={className}
    />
  )
}
