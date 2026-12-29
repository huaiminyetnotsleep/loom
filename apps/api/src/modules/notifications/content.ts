import {
  NOTIFICATION_CHANNEL_TYPE_LABELS,
  type NotificationChannelType,
  type NotificationContent,
} from '@loom/contracts/notifications'

/** 指向站点首页的链接；未设置访问地址时为 null。 */
export const siteHomeLink = (siteUrl: string | null): string | null =>
  siteUrl === null ? null : new URL('/', siteUrl).href

/** 组装通知内容：设置了站点访问地址时在末尾带上站点首页链接，否则不带 url。 */
export const notificationContentWithSiteLink = (
  title: string,
  lines: readonly string[],
  siteUrl: string | null,
): NotificationContent => {
  const url = siteHomeLink(siteUrl)
  return url === null ? { title, lines: [...lines] } : { title, lines: [...lines], url }
}

/** 标准测试消息内容（保存前测试、已保存渠道测试与手动测试通知共用同一文案）。 */
export const notificationTestMessageContent = (
  type: NotificationChannelType,
  siteUrl: string | null,
): NotificationContent =>
  notificationContentWithSiteLink(
    'Loom 测试消息',
    [`收到这条消息，说明「${NOTIFICATION_CHANNEL_TYPE_LABELS[type]}」的通知配置可以正常工作`],
    siteUrl,
  )

/** 所有渠道共用的通知正文：标题、各行内容、可选站点链接依次换行拼接。 */
export const formatNotificationText = (content: NotificationContent): string => {
  const lines = [content.title, ...content.lines]
  if (content.url !== undefined) lines.push(content.url)
  return lines.join('\n')
}

const truncationHint = (omitted: number): string => `……还有 ${omitted} 项未显示`
const SHORTEST_TRUNCATION_HINT = '…'

/** 标题与内容行都必须单行渲染：回车、换行（含 \r\n）替换为一个空格。 */
const toSingleLine = (value: string): string => value.replace(/\r\n|\r|\n/g, ' ')

const longestFittingPrefix = (
  value: string,
  fitsPrefix: (candidate: string) => boolean,
): string | null => {
  const codePoints = Array.from(value)
  for (let length = codePoints.length; length >= 0; length -= 1) {
    const candidate = codePoints.slice(0, length).join('')
    if (fitsPrefix(candidate)) return candidate
  }
  return null
}

/**
 * 按通道预算适配通知内容：标题优先，其次链接，最后从上到下塞内容行；渲染顺序固定为
 * 标题 → 内容行 → 截断提示（如有）→ 链接。内容行与链接放入后的完整结果交给 `fits`
 * 判断（字符预算检查两种计长，字节预算检查实际请求体字节数）。
 *
 * - 标题自身放不下时按码点截断标题；放不下链接时省略链接。
 * - 行截断时不放半行，剩余行数写入 `……还有 N 项未显示`；N 只统计未显示的内容行，
 *   省略链接不计入 N，也不单独触发提示行。
 * - 连标题加提示都放不下时，用最短提示 `…` 再截断标题。
 * - 适配前把标题与内容行里的回车、换行替换为空格，保证每条内容只占一行。
 */
export const adaptNotificationContent = (
  content: NotificationContent,
  fits: (candidate: NotificationContent) => boolean,
): NotificationContent => {
  const normalizedTitle = toSingleLine(content.title)
  const normalizedLines = content.lines.map(toSingleLine)
  const totalLines = normalizedLines.length

  const buildLayout = (
    title: string,
    shownLines: number,
    includeLink: boolean,
    hintOverride?: string,
  ): NotificationContent => {
    const lines = normalizedLines.slice(0, shownLines)
    if (shownLines < totalLines) {
      lines.push(hintOverride ?? truncationHint(totalLines - shownLines))
    }
    const adapted: NotificationContent = { title, lines }
    if (includeLink && content.url !== undefined) adapted.url = content.url
    return adapted
  }

  const findBestLayout = (
    title: string,
    includeLink: boolean,
    hintOverride?: string,
  ): NotificationContent | null => {
    // 全部行都显示时没有提示行，输出可能比显示提示行更短；先单独判断再在带提示的范围内查找。
    const full = buildLayout(title, totalLines, includeLink, hintOverride)
    if (fits(full)) return full
    let low = 0
    let high = totalLines - 1
    let best: NotificationContent | null = null
    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      const candidate = buildLayout(title, middle, includeLink, hintOverride)
      if (fits(candidate)) {
        best = candidate
        low = middle + 1
      } else {
        high = middle - 1
      }
    }
    return best
  }

  let title = normalizedTitle
  let hintOverride: string | undefined
  if (findBestLayout(title, false) === null) {
    const truncated = longestFittingPrefix(
      title,
      (candidate) => findBestLayout(candidate, false) !== null,
    )
    if (truncated !== null) {
      title = truncated
    } else {
      hintOverride = SHORTEST_TRUNCATION_HINT
      title =
        longestFittingPrefix(
          title,
          (candidate) => findBestLayout(candidate, false, hintOverride) !== null,
        ) ?? ''
    }
  }

  const withLink = findBestLayout(title, true, hintOverride)
  if (withLink !== null) return withLink
  const withoutLink = findBestLayout(title, false, hintOverride)
  if (withoutLink !== null) return withoutLink
  return buildLayout(title, 0, false, hintOverride)
}
