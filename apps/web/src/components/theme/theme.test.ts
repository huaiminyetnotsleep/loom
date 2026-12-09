import { describe, expect, it } from 'vitest'
import { isDarkTheme, readStoredTheme, THEME_STORAGE_KEY, writeStoredTheme } from './theme'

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

describe('readStoredTheme', () => {
  it('没有存储时返回 system', () => {
    expect(readStoredTheme({ getItem: () => null })).toBe('system')
  })

  it('存储了合法值时原样返回', () => {
    expect(readStoredTheme({ getItem: () => 'system' })).toBe('system')
    expect(readStoredTheme({ getItem: () => 'light' })).toBe('light')
    expect(readStoredTheme({ getItem: () => 'dark' })).toBe('dark')
  })

  it('存储了非法值时返回 system', () => {
    expect(readStoredTheme({ getItem: () => 'blue' })).toBe('system')
    expect(readStoredTheme({ getItem: () => '' })).toBe('system')
  })

  it('读取抛异常时返回 system', () => {
    expect(
      readStoredTheme({
        getItem: () => {
          throw new Error('storage unavailable')
        },
      }),
    ).toBe('system')
  })
})

describe('writeStoredTheme', () => {
  it('写入存储时使用约定的键名', () => {
    const writes = new Map<string, string>()
    writeStoredTheme(
      {
        setItem: (key, value) => {
          writes.set(key, value)
        },
      },
      'dark',
    )
    expect(writes.get(THEME_STORAGE_KEY)).toBe('dark')
  })

  it('写入抛异常时不向外抛出', () => {
    expect(() =>
      writeStoredTheme(
        {
          setItem: () => {
            throw new Error('quota exceeded')
          },
        },
        'light',
      ),
    ).not.toThrow()
  })
})
