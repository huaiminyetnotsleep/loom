import { afterEach, describe, expect, it, vi } from 'vitest'
import { readStoredValue, writeStoredValue } from '../storage'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('readStoredValue', () => {
  it('返回存储的值', () => {
    const getItem = vi.fn(() => 'dark')
    vi.stubGlobal('localStorage', { getItem })
    expect(readStoredValue('loom-key')).toBe('dark')
    expect(getItem).toHaveBeenCalledWith('loom-key')
  })

  it('未存储时返回 null', () => {
    vi.stubGlobal('localStorage', { getItem: () => null })
    expect(readStoredValue('loom-key')).toBeNull()
  })

  it('读取抛异常时返回 null', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage unavailable')
      },
    })
    expect(readStoredValue('loom-key')).toBeNull()
  })
})

describe('writeStoredValue', () => {
  it('写入指定的键值', () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { setItem })
    writeStoredValue('loom-key', 'dark')
    expect(setItem).toHaveBeenCalledWith('loom-key', 'dark')
  })

  it('写入抛异常时不向外抛出', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('quota exceeded')
      },
    })
    expect(() => writeStoredValue('loom-key', 'light')).not.toThrow()
  })
})
