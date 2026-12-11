import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isDarkTheme, parseStoredTheme, THEME_STORAGE_KEY } from '../theme'

describe('isDarkTheme', () => {
  it('跟随系统时取决于系统偏好', () => {
    expect(isDarkTheme('system', true)).toBe(true)
    expect(isDarkTheme('system', false)).toBe(false)
  })

  it('手动深色时恒为深色', () => {
    expect(isDarkTheme('dark', true)).toBe(true)
    expect(isDarkTheme('dark', false)).toBe(true)
  })

  it('手动浅色时恒为浅色', () => {
    expect(isDarkTheme('light', true)).toBe(false)
    expect(isDarkTheme('light', false)).toBe(false)
  })
})

describe('parseStoredTheme', () => {
  it('没有存储时返回 system', () => {
    expect(parseStoredTheme(null)).toBe('system')
  })

  it('存储了合法值时原样返回', () => {
    expect(parseStoredTheme('system')).toBe('system')
    expect(parseStoredTheme('light')).toBe('light')
    expect(parseStoredTheme('dark')).toBe('dark')
  })

  it('存储了非法值时返回 system', () => {
    expect(parseStoredTheme('blue')).toBe('system')
    expect(parseStoredTheme('')).toBe('system')
  })
})

describe('index.html 防闪烁内联脚本', () => {
  // 内联脚本先于 JS 模块执行、无法 import 本模块，判断逻辑只能与 theme.ts 人工同步；
  // 这条测试让两处漂移在 pnpm test 时就暴露出来。
  const indexHtml = readFileSync(
    fileURLToPath(new URL('../../../../index.html', import.meta.url)),
    'utf8',
  )

  it('使用与 theme.ts 相同的存储键', () => {
    expect(indexHtml).toContain(`localStorage.getItem('${THEME_STORAGE_KEY}')`)
  })

  it('使用与 isDarkTheme 相同的深色判定要素', () => {
    expect(indexHtml).toContain('(prefers-color-scheme: dark)')
    expect(indexHtml).toContain("classList.toggle('dark', dark)")
  })
})
