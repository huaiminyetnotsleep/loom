import { copyText } from '@/lib/clipboard'
import { notifyAccountCopyFailed, notifyAccountCopied } from './account-toast'
import type { AccountCopyField } from './account-toast'

/**
 * 复制账号的一个实际字段到剪贴板并统一提示结果。
 * 文本原样复制：保留大小写与前导零，不经过任何展示格式的转换。
 */
export async function copyAccountValue(value: string, field: AccountCopyField): Promise<void> {
  let copied = false
  try {
    copied = await copyText(value)
  } catch {
    copied = false
  }
  if (copied) notifyAccountCopied(field)
  else notifyAccountCopyFailed()
}
