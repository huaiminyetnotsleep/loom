import type { LucideIcon } from 'lucide-react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Theme } from './theme'
import { useTheme } from './ThemeProvider'

interface ThemeToggleOption {
  value: Theme
  label: string
  icon: LucideIcon
}

// 图标表示所选模式：跟随系统、浅色、深色。
const THEME_OPTIONS: readonly ThemeToggleOption[] = [
  { value: 'system', label: '跟随系统', icon: Monitor },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
]

export function ThemeToggle() {
  const { theme, setTheme } = useTheme()

  const handleValueChange = (value: string) => {
    const matched = THEME_OPTIONS.find((option) => option.value === value)
    if (matched) {
      setTheme(matched.value)
    }
  }

  // THEME_OPTIONS 覆盖全部 Theme 取值，触发图标必然能找到。
  const TriggerIcon = THEME_OPTIONS.find((option) => option.value === theme)?.icon

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground"
          aria-label="切换主题"
        >
          {TriggerIcon && <TriggerIcon aria-hidden="true" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={theme} onValueChange={handleValueChange}>
          {THEME_OPTIONS.map((option) => {
            const OptionIcon = option.icon
            return (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                <OptionIcon aria-hidden="true" />
                {option.label}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
