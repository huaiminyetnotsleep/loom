/** 站点页桌面视图偏好的独立存储键；合法值只有 card/table。 */
export const SITE_VIEW_STORAGE_KEY = 'loom-sites-view'

export type SiteView = 'card' | 'table'

/** 解析存储值：只有明确的 card/table 才生效，其余（含非法值）回退默认卡片。 */
export function parseStoredSiteView(stored: string | null): SiteView {
  return stored === 'card' || stored === 'table' ? stored : 'card'
}
