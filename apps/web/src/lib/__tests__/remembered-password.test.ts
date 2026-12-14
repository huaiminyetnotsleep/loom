import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearRememberedPassword,
  readRememberedPassword,
  saveRememberedPassword,
} from '../remembered-password'

const STORAGE_KEY = 'loom.remembered-password'

function createStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key)
    },
    setItem: (key, value) => {
      items.set(key, String(value))
    },
  }
}

function stubWindow(storage: Storage | undefined) {
  vi.stubGlobal('window', { localStorage: storage, location: { host: 'loom.test' } })
}

let storage: Storage

beforeEach(() => {
  storage = createStorage()
  stubWindow(storage)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('remembered password storage', () => {
  it('往返还原密码，且落盘内容不是明文', () => {
    saveRememberedPassword('correct horse battery staple')

    expect(readRememberedPassword()).toBe('correct horse battery staple')
    const raw = storage.getItem(STORAGE_KEY)
    expect(raw).toMatch(/^loom::v1::/)
    expect(raw).not.toContain('correct horse')
  })

  it('空密码不保存，并清掉旧值', () => {
    saveRememberedPassword('old-password')
    saveRememberedPassword('')

    expect(storage.getItem(STORAGE_KEY)).toBeNull()
    expect(readRememberedPassword()).toBeNull()
  })

  it('前缀不符的损坏数据会被删除', () => {
    storage.setItem(STORAGE_KEY, 'not-our-format')

    expect(readRememberedPassword()).toBeNull()
    expect(storage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('base64 损坏时删除数据并返回 null', () => {
    storage.setItem(STORAGE_KEY, 'loom::v1::***not-base64***')

    expect(readRememberedPassword()).toBeNull()
    expect(storage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('localStorage 读取抛错时返回 null，不把异常抛给调用方', () => {
    const denied = createStorage()
    denied.getItem = () => {
      throw new Error('denied')
    }
    stubWindow(denied)

    expect(readRememberedPassword()).toBeNull()
  })

  it('写入与清除抛错时同样保持静默', () => {
    const quota = createStorage()
    quota.setItem = () => {
      throw new Error('quota exceeded')
    }
    quota.removeItem = () => {
      throw new Error('denied')
    }
    stubWindow(quota)

    expect(() => saveRememberedPassword('pw')).not.toThrow()
    expect(() => clearRememberedPassword()).not.toThrow()
  })

  it('没有浏览器 window 时安全返回 null，且读写清除都不抛错', () => {
    vi.stubGlobal('window', undefined)

    expect(readRememberedPassword()).toBeNull()
    expect(() => saveRememberedPassword('pw')).not.toThrow()
    expect(() => clearRememberedPassword()).not.toThrow()
  })
})
