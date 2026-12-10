export type Theme = 'system' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'loom-theme'

// 判断逻辑必须与 index.html 中的防闪烁内联脚本保持一致，改动时两处同步更新。
export function isDarkTheme(theme: Theme, systemPrefersDark: boolean): boolean {
  if (theme === 'dark') return true
  if (theme === 'light') return false
  return systemPrefersDark
}

/** 将存储中的原始值解析为合法主题；未存储或值非法时回退 system。 */
export function parseStoredTheme(stored: string | null): Theme {
  return stored === 'system' || stored === 'light' || stored === 'dark' ? stored : 'system'
}

export function applyTheme(root: HTMLElement, theme: Theme, systemPrefersDark: boolean): void {
  const dark = isDarkTheme(theme, systemPrefersDark)
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
}
