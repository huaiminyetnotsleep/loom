export type Theme = 'system' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'loom-theme'

export interface ThemeOption {
  value: Theme
  label: string
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

// 判断逻辑必须与 index.html 中的防闪烁内联脚本保持一致，改动时两处同步更新。
export function isDarkTheme(theme: Theme, systemPrefersDark: boolean): boolean {
  if (theme === 'dark') return true
  if (theme === 'light') return false
  return systemPrefersDark
}

export function readStoredTheme(storage: Pick<Storage, 'getItem'>): Theme {
  try {
    const stored = storage.getItem(THEME_STORAGE_KEY)
    if (stored === 'system' || stored === 'light' || stored === 'dark') {
      return stored
    }
  } catch {
    // 读取失败（如存储被禁用）时按未存储处理
  }
  return 'system'
}

export function writeStoredTheme(storage: Pick<Storage, 'setItem'>, theme: Theme): void {
  try {
    storage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // localStorage 不可用时忽略写入，主题选择仅保留在内存中
  }
}

export function applyTheme(root: HTMLElement, theme: Theme, systemPrefersDark: boolean): void {
  const dark = isDarkTheme(theme, systemPrefersDark)
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
}
