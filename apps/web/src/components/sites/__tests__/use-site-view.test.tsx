import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSiteView } from '../use-site-view'
import type { SiteView } from '../site-view'

/**
 * 组件测试在 Node 环境用 SSR 渲染，真实 useState 无法跨渲染更新。
 * 这里用一个外部状态替身模拟同一组件实例的状态保留与重新挂载：
 * 不重置 harness.value 时连续渲染视为同一次会话中的重渲染；重置视为刷新后重新挂载。
 */
const harness = vi.hoisted(() => ({
  value: null as SiteView | null,
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: ((initial: unknown) => {
      const resolved = typeof initial === 'function' ? (initial as () => unknown)() : initial
      if (harness.value === null) harness.value = resolved as SiteView
      return [
        harness.value,
        (next: SiteView) => {
          harness.value = next
        },
      ]
    }) as typeof actual.useState,
  }
})

type SiteViewHook = ReturnType<typeof useSiteView>

const captured: { value?: SiteViewHook } = {}

function Consumer({ desktopLayout }: { desktopLayout: boolean }) {
  captured.value = useSiteView(desktopLayout)
  return null
}

function renderView(desktopLayout: boolean): SiteViewHook {
  captured.value = undefined
  renderToStaticMarkup(<Consumer desktopLayout={desktopLayout} />)
  const result = captured.value
  if (result === undefined) throw new Error('useSiteView 未返回结果')
  return result
}

interface StorageStub {
  getItem: ReturnType<typeof vi.fn<(key: string) => string | null>>
  setItem: ReturnType<typeof vi.fn<(key: string, value: string) => void>>
  items: Map<string, string>
}

function stubStorage({
  initial = {},
  readError = false,
  writeError = false,
}: {
  initial?: Record<string, string>
  readError?: boolean
  writeError?: boolean
} = {}): StorageStub {
  const items = new Map(Object.entries(initial))
  const getItem = vi.fn((key: string) => {
    if (readError) throw new Error('storage unavailable')
    return items.get(key) ?? null
  })
  const setItem = vi.fn((key: string, value: string) => {
    if (writeError) throw new Error('quota exceeded')
    items.set(key, value)
  })
  vi.stubGlobal('localStorage', { getItem, setItem })
  return { getItem, setItem, items }
}

beforeEach(() => {
  harness.value = null
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useSiteView', () => {
  it('无有效偏好时桌面默认卡片，主动选择后写入偏好并在当前会话立即生效', () => {
    const storage = stubStorage()
    const first = renderView(true)
    expect(first.view).toBe('card')

    first.selectView('table')
    expect(storage.setItem).toHaveBeenCalledWith('loom-sites-view', 'table')
    expect(storage.items.get('loom-sites-view')).toBe('table')

    // 同一组件实例重渲染：不重置 harness.value，模拟 state 更新后的视图。
    expect(renderView(true).view).toBe('table')

    // 刷新重新挂载：从存储恢复桌面选择。
    harness.value = null
    expect(renderView(true).view).toBe('table')
  })

  it('窄屏固定卡片，不覆盖桌面偏好，回到宽屏后恢复原选择', () => {
    const storage = stubStorage({ initial: { 'loom-sites-view': 'table' } })

    const narrow = renderView(false)
    expect(narrow.view).toBe('card')
    expect(storage.setItem).not.toHaveBeenCalled()

    // 窄屏即使收到切换调用也不写入、不改内存偏好。
    narrow.selectView('card')
    expect(storage.setItem).not.toHaveBeenCalled()

    // 回到宽屏：偏好仍是 table，恢复桌面原选择。
    expect(renderView(true).view).toBe('table')
    expect(storage.items.get('loom-sites-view')).toBe('table')
  })

  it('存储非法值或读取异常时回退卡片', () => {
    stubStorage({ initial: { 'loom-sites-view': 'grid' } })
    expect(renderView(true).view).toBe('card')

    harness.value = null
    stubStorage({ readError: true })
    expect(renderView(true).view).toBe('card')
  })

  it('写入失败时当前会话仍能切换视图', () => {
    const storage = stubStorage({ writeError: true })
    const first = renderView(true)
    expect(first.view).toBe('card')

    expect(() => first.selectView('table')).not.toThrow()
    expect(storage.setItem).toHaveBeenCalledWith('loom-sites-view', 'table')
    expect(harness.value).toBe('table')

    // 写失败只影响下次刷新，当前会话依然显示表格。
    expect(renderView(true).view).toBe('table')
    expect(storage.items.has('loom-sites-view')).toBe(false)
  })

  it('重复选择当前视图时不重复写入', () => {
    const storage = stubStorage({ initial: { 'loom-sites-view': 'table' } })
    const current = renderView(true)

    current.selectView('table')
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(renderView(true).view).toBe('table')
  })
})
