import { copyText } from '@/lib/clipboard'
import { notifyError, notifySuccess } from './app-toast'

/**
 * 复制文本到剪贴板并按传入文案统一提示结果；文本原样复制，不做格式转换。
 * copyText 返回 false 或抛错都按失败处理。
 */
export async function copyAndNotify(
  value: string,
  copiedMessage: string,
  failedMessage: string,
  failedDescription: string,
): Promise<boolean> {
  let copied = false
  try {
    copied = await copyText(value)
  } catch {
    copied = false
  }
  if (copied) notifySuccess(copiedMessage)
  else notifyError(failedMessage, failedDescription)
  return copied
}
