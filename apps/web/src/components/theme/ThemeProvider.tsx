import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { applyTheme, isDarkTheme, readStoredTheme, writeStoredTheme } from './theme'
import type { Theme } from './theme'

interface ThemeContextValue {
  theme: Theme
  isDark: boolean
  setTheme: (next: Theme) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function getSystemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme(window.localStorage))
  const [systemPrefersDark, setSystemPrefersDark] = useState(getSystemPrefersDark)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches)
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    applyTheme(document.documentElement, theme, systemPrefersDark)
  }, [theme, systemPrefersDark])

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isDark: isDarkTheme(theme, systemPrefersDark),
      setTheme: (next) => {
        setSystemPrefersDark(getSystemPrefersDark())
        setThemeState(next)
        writeStoredTheme(window.localStorage, next)
      },
    }),
    [theme, systemPrefersDark],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme 必须在 ThemeProvider 内部使用')
  }
  return context
}
