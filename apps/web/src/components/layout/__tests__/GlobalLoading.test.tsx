import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadingTask } from '@/stores/loading'
import { GlobalLoading } from '../GlobalLoading'

const mocks = vi.hoisted(() => ({
  loading: { tasks: [] as LoadingTask[] },
}))

vi.mock('@/stores/loading', () => ({
  useLoadingStore: (selector: (state: typeof mocks.loading) => unknown) => selector(mocks.loading),
}))

describe('GlobalLoading', () => {
  beforeEach(() => {
    mocks.loading.tasks = []
  })

  it('renders nothing when no global loading tasks are active', () => {
    expect(renderToStaticMarkup(<GlobalLoading />)).toBe('')
  })

  it('renders solid full-screen branded loading when a solid task is active', () => {
    mocks.loading.tasks = [{ id: Symbol('auth'), solid: true }]
    const markup = renderToStaticMarkup(<GlobalLoading />)

    expect(markup).toContain('fixed inset-0 z-50')
    expect(markup).toContain('bg-background')
    expect(markup).toContain('<svg')
    expect(markup).toContain('加载中…')
    expect(markup).toContain('transition-opacity')
  })

  it('renders centered translucent global overlay when a standard page task is active', () => {
    mocks.loading.tasks = [{ id: Symbol('domains') }]
    const markup = renderToStaticMarkup(<GlobalLoading />)

    expect(markup).toContain('fixed inset-0 z-50')
    expect(markup).toContain('bg-background/80')
    expect(markup).toContain('加载中…')
    expect(markup).toContain('animate-spin')
  })

  it('stays hidden initially when only a delayed task is registered', () => {
    mocks.loading.tasks = [{ id: Symbol('delayed'), delayMs: 120 }]
    expect(renderToStaticMarkup(<GlobalLoading />)).toBe('')
  })
})
