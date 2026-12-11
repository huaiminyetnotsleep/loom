import type { CSSProperties } from 'react'
import { Toaster as Sonner } from 'sonner'
import type { ToasterProps } from 'sonner'
import { useTheme } from '@/components/theme/ThemeProvider'

/** 把 shadcn 的 popover 色板接到 sonner 的内联变量上，让 toast 与弹窗在深浅色下一致。 */
const TOASTER_STYLE: CSSProperties & Record<`--${string}`, string> = {
  '--normal-bg': 'var(--popover)',
  '--normal-text': 'var(--popover-foreground)',
  '--normal-border': 'var(--border)',
}

/** 全局 toast 容器；位置沿用 sonner 默认的右下角。 */
function Toaster(props: ToasterProps) {
  const { theme } = useTheme()

  return <Sonner theme={theme} className="toaster group" style={TOASTER_STYLE} {...props} />
}

export { Toaster }
