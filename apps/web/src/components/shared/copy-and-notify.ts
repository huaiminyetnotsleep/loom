import { copyText } from '@/lib/clipboard'
import { notifyError, notifySuccess } from './app-toast'

/**
 * 复制文本到剪贴板；文本原样复制，不做格式转换。
 * copyText 返回 false 或抛错都按失败处理。
 */
export async function copyToClipboard(value: string): Promise<boolean> {
  try {
    return await copyText(value)
  } catch {
    return false
  }
}

/**
 * 按传入文案提示复制结果；成功/失败的种类由 copied 决定，停留时长由 app-toast 统一决定。
 * 是否提示由调用方决定（例如复制按钮会跳过已被新请求取代的过期结果）。
 */
export function notifyCopyResult(
  copied: boolean,
  copiedMessage: string,
  failedMessage: string,
  failedDescription: string,
): void {
  if (copied) notifySuccess(copiedMessage)
  else notifyError(failedMessage, failedDescription)
}
