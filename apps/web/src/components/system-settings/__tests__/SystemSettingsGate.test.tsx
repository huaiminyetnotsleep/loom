import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemSettingsGate } from '../SystemSettingsGate'

const mocks = vi.hoisted(() => ({
  query: {
    isSuccess: false,
    isError: false,
    isPending: true,
  },
  loadingCalls: [] as { active: boolean; solid: boolean }[],
}))

vi.mock('../use-system-settings', () => ({
  useSystemSettingsQuery: () => mocks.query,
}))

vi.mock('@/stores/loading', () => ({
  useGlobalLoading: (active: boolean, options?: { solid?: boolean }) => {
    mocks.loadingCalls.push({ active, solid: options?.solid === true })
  },
}))

beforeEach(() => {
  mocks.query = { isSuccess: false, isError: false, isPending: true }
  mocks.loadingCalls = []
})

describe('SystemSettingsGate', () => {
  it('blocks content with the solid global loading layer while the first read is pending', () => {
    const markup = renderToStaticMarkup(
      <SystemSettingsGate>
        <div data-testid="child">PAGE</div>
      </SystemSettingsGate>,
    )
    expect(markup).toBe('')
    expect(mocks.loadingCalls.at(-1)).toEqual({ active: true, solid: true })
  })

  it('releases content and loading after a successful read', () => {
    mocks.query = { isSuccess: true, isError: false, isPending: false }
    const markup = renderToStaticMarkup(
      <SystemSettingsGate>
        <div data-testid="child">PAGE</div>
      </SystemSettingsGate>,
    )
    expect(markup).toContain('data-testid="child"')
    expect(markup).toContain('PAGE')
    expect(mocks.loadingCalls.at(-1)).toEqual({ active: false, solid: true })
  })

  it('releases content after a failed read so the site is not locked and recovery stays reachable', () => {
    mocks.query = { isSuccess: false, isError: true, isPending: false }
    const markup = renderToStaticMarkup(
      <SystemSettingsGate>
        <div data-testid="child">PAGE</div>
      </SystemSettingsGate>,
    )
    expect(markup).toContain('data-testid="child"')
    expect(mocks.loadingCalls.at(-1)).toEqual({ active: false, solid: true })
  })
})
