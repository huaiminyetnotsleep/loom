import type { SiteListRow } from '@/api'

/**
 * 账号数按钮的可读名称：表格的文字按钮与卡片的图标按钮共用同一文案，
 * 读屏时表述完整意图并带上数量。
 */
export function siteAccountsButtonLabel(site: Pick<SiteListRow, 'name' | 'account_count'>): string {
  return `查看 ${site.name} 的账号（${site.account_count} 个）`
}
