import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SystemSettingsPage from '../SystemSettingsPage'

const mocks = vi.hoisted(() => ({
  state: {
    status: 'ready' as 'loading' | 'ready' | 'error',
    timeZone: { kind: 'iana', name: 'Asia/Shanghai' } as
      { kind: 'iana'; name: string } | { kind: 'fixed-offset'; offsetMinutes: number } | null,
    errorKind: null as string | null,
    refreshErrorKind: null as string | null,
    retrying: false,
    retry: vi.fn(),
  },
  update: {
    save: vi.fn(),
    saving: false,
    errorKind: null as string | null,
    errorMessage: null as string | null,
  },
  sectionProps: undefined as Record<string, unknown> | undefined,
}))

vi.mock('@/components/system-settings/use-system-settings', () => ({
  useSystemTimeZone: () => mocks.state,
  useUpdateSystemTimeZone: () => mocks.update,
}))

vi.mock('@/components/system-settings/SystemTimeZoneSection', () => ({
  SystemTimeZoneSection: (props: Record<string, unknown>) => {
    mocks.sectionProps = props
    return <div data-testid="time-zone-section" />
  },
}))

beforeEach(() => {
  mocks.state = {
    status: 'ready',
    timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
    errorKind: null,
    refreshErrorKind: null,
    retrying: false,
    retry: vi.fn(),
  }
  mocks.update = {
    save: vi.fn(),
    saving: false,
    errorKind: null,
    errorMessage: null,
  }
  mocks.sectionProps = undefined
})

describe('SystemSettingsPage', () => {
  it('assembles the shared time zone state and save action into the section', () => {
    const markup = renderToStaticMarkup(<SystemSettingsPage />)
    expect(markup).toContain('data-testid="time-zone-section"')
    expect(mocks.sectionProps).toMatchObject({
      status: 'ready',
      timeZone: mocks.state.timeZone,
      errorKind: null,
      refreshErrorKind: null,
      retrying: false,
      saving: false,
      saveError: null,
    })
    expect(mocks.sectionProps?.onRetry).toBe(mocks.state.retry)
    expect(mocks.sectionProps?.onSave).toBe(mocks.update.save)
  })

  it('passes error recovery and save error state through to the section', () => {
    mocks.state = {
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      refreshErrorKind: null,
      retrying: true,
      retry: vi.fn(),
    }
    mocks.update = {
      save: vi.fn(),
      saving: true,
      errorKind: 'unavailable',
      errorMessage: '系统时区保存失败：服务暂时不可用，请稍后重试。',
    }
    renderToStaticMarkup(<SystemSettingsPage />)
    expect(mocks.sectionProps).toMatchObject({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      refreshErrorKind: null,
      retrying: true,
      saving: true,
      saveError: '系统时区保存失败：服务暂时不可用，请稍后重试。',
    })
  })

  it('passes a stale background refresh error through so the section can mark it', () => {
    mocks.state = {
      status: 'ready',
      timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
      errorKind: null,
      refreshErrorKind: 'network',
      retrying: false,
      retry: vi.fn(),
    }
    renderToStaticMarkup(<SystemSettingsPage />)
    expect(mocks.sectionProps).toMatchObject({
      status: 'ready',
      timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
      refreshErrorKind: 'network',
    })
  })
})
