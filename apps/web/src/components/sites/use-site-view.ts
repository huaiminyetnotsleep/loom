import { useState } from 'react'
import { readStoredValue, writeStoredValue } from '@/lib/storage'
import { parseStoredSiteView, SITE_VIEW_STORAGE_KEY } from './site-view'
import type { SiteView } from './site-view'

/**
 * 站点页视图偏好：首次进入读取 localStorage（无有效值或读取失败时默认卡片），
 * 仅桌面端主动选择时写入存储；窄屏固定卡片且不修改偏好。
 */
export function useSiteView(desktopLayout: boolean) {
  const [preferredView, setPreferredView] = useState<SiteView>(() =>
    parseStoredSiteView(readStoredValue(SITE_VIEW_STORAGE_KEY)),
  )

  const selectView = (nextView: SiteView) => {
    if (!desktopLayout || nextView === preferredView) return
    // 先更新当前会话状态，再尝试持久化；写入失败由 storage 封装忽略，界面仍切换。
    setPreferredView(nextView)
    writeStoredValue(SITE_VIEW_STORAGE_KEY, nextView)
  }

  return {
    view: desktopLayout ? preferredView : 'card',
    selectView,
  }
}
