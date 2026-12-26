import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '@loom/contracts/notifications'
import NotificationsPage from '../NotificationsPage'
import { makeChannel } from '@/components/notifications/__tests__/fixtures'

const mocks = vi.hoisted(() => ({
  settingsQuery: { data: undefined as NotificationSettings | undefined, isPending: true },
  channelsQuery: {
    data: undefined as { channels: ReturnType<typeof makeChannel>[] } | undefined,
    isPending: true,
  },
  save: vi.fn(),
  saving: false,
  togglingIds: new Set<number>(),
  testingIds: new Set<number>(),
  toggleChannel: vi.fn(),
  testChannel: vi.fn(),
  settingsRetry: { showError: false, retrying: false, retry: vi.fn() },
  channelsRetry: { showError: false, retrying: false, retry: vi.fn() },
  retryCalls: [] as { query: unknown; scope: unknown }[],
  retryIndex: 0,
  focus: { captureOpener: vi.fn(), restoreFocus: vi.fn() },
  focusFallback: undefined as unknown,
  settingsProps: undefined as Record<string, unknown> | undefined,
  channelsProps: undefined as Record<string, unknown> | undefined,
  formProps: undefined as Record<string, unknown> | undefined,
  deleteProps: undefined as Record<string, unknown> | undefined,
  states: [] as unknown[],
  stateIndex: 0,
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: ((initial: unknown) => {
      const index = mocks.stateIndex++
      if (index >= mocks.states.length) {
        mocks.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const setState = (next: unknown) => {
        mocks.states[index] =
          typeof next === 'function'
            ? (next as (previous: unknown) => unknown)(mocks.states[index])
            : next
      }
      return [mocks.states[index], setState]
    }) as typeof actual.useState,
  }
})

vi.mock('@/components/notifications/use-notification-settings', () => ({
  useNotificationSettings: () => ({
    query: mocks.settingsQuery,
    save: mocks.save,
    saving: mocks.saving,
  }),
}))

vi.mock('@/components/notifications/use-notification-channels', () => ({
  useNotificationChannels: () => ({
    query: mocks.channelsQuery,
    togglingIds: mocks.togglingIds,
    testingIds: mocks.testingIds,
    toggleChannel: mocks.toggleChannel,
    testChannel: mocks.testChannel,
  }),
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown, scope: unknown) => {
    mocks.retryCalls.push({ query, scope })
    return mocks.retryIndex++ === 0 ? mocks.settingsRetry : mocks.channelsRetry
  },
}))

vi.mock('@/components/shared/use-dialog-focus', () => ({
  useDialogFocus: (fallbackRef: unknown) => {
    mocks.focusFallback = fallbackRef
    return { captureOpener: mocks.focus.captureOpener, restoreFocus: mocks.focus.restoreFocus }
  },
}))

vi.mock('@/components/notifications/NotificationSettingsSection', () => ({
  NotificationSettingsSection: (props: Record<string, unknown>) => {
    mocks.settingsProps = props
    return <div data-stub="settings-section" />
  },
}))

vi.mock('@/components/notifications/NotificationChannelsSection', () => ({
  NotificationChannelsSection: (props: Record<string, unknown>) => {
    mocks.channelsProps = props
    return <div data-stub="channels-section" />
  },
}))

vi.mock('@/components/notifications/NotificationChannelFormDialog', () => ({
  NotificationChannelFormDialog: (props: Record<string, unknown>) => {
    mocks.formProps = props
    return <div data-stub="form-dialog" />
  },
}))

vi.mock('@/components/notifications/NotificationChannelDeleteDialog', () => ({
  NotificationChannelDeleteDialog: (props: Record<string, unknown>) => {
    mocks.deleteProps = props
    return <div data-stub="delete-dialog" />
  },
}))

const channel = makeChannel({ id: 4, name: '飞书群' })
const settings: NotificationSettings = {
  enabled: true,
  reminderTime: '09:00',
  tzOffset: 480,
  categories: { auth: true, domains: true, sites: true, accounts: true },
  siteUrl: 'https://loom.example',
}

function renderPage() {
  mocks.stateIndex = 0
  mocks.retryIndex = 0
  return renderToStaticMarkup(<NotificationsPage />)
}

beforeEach(() => {
  mocks.settingsQuery = { data: undefined, isPending: true }
  mocks.channelsQuery = { data: undefined, isPending: true }
  mocks.save.mockClear()
  mocks.saving = false
  mocks.togglingIds = new Set<number>()
  mocks.testingIds = new Set<number>()
  mocks.toggleChannel.mockClear()
  mocks.testChannel.mockClear()
  mocks.settingsRetry = { showError: false, retrying: false, retry: vi.fn() }
  mocks.channelsRetry = { showError: false, retrying: false, retry: vi.fn() }
  mocks.retryCalls = []
  mocks.retryIndex = 0
  mocks.focus.captureOpener.mockClear()
  mocks.focus.restoreFocus.mockClear()
  mocks.focusFallback = undefined
  mocks.settingsProps = undefined
  mocks.channelsProps = undefined
  mocks.formProps = undefined
  mocks.deleteProps = undefined
  mocks.states = []
  mocks.stateIndex = 0
})

describe('NotificationsPage', () => {
  it('wires both queries to their own retry controllers and renders both sections', () => {
    const markup = renderPage()

    expect(markup).toContain('data-stub="settings-section"')
    expect(markup).toContain('data-stub="channels-section"')
    expect(markup).toContain('data-stub="form-dialog"')
    expect(markup).toContain('data-stub="delete-dialog"')
    expect(mocks.retryCalls).toEqual([
      { query: mocks.settingsQuery, scope: undefined },
      { query: mocks.channelsQuery, scope: undefined },
    ])
    expect(mocks.settingsProps).toMatchObject({
      settings: undefined,
      loading: true,
      failed: false,
      retrying: false,
      onRetry: mocks.settingsRetry.retry,
      saving: false,
      onSave: mocks.save,
    })
    expect(mocks.channelsProps).toMatchObject({
      enabled: undefined,
      channels: [],
      loading: true,
      failed: false,
      retrying: false,
      onRetry: mocks.channelsRetry.retry,
      togglingIds: mocks.togglingIds,
      testingIds: mocks.testingIds,
      onToggle: mocks.toggleChannel,
      onTest: mocks.testChannel,
    })
    expect(mocks.formProps).toMatchObject({
      open: false,
      channel: null,
      onCloseAutoFocus: mocks.focus.restoreFocus,
    })
    expect(mocks.deleteProps).toMatchObject({
      open: false,
      channel: null,
      onCloseAutoFocus: mocks.focus.restoreFocus,
    })
  })

  it('passes the loaded settings and channel list through, including the disabled flag', () => {
    mocks.settingsQuery = { data: { ...settings, enabled: false }, isPending: false }
    mocks.channelsQuery = { data: { channels: [channel] }, isPending: false }
    mocks.saving = true
    mocks.togglingIds = new Set([channel.id])
    mocks.testingIds = new Set([channel.id])

    renderPage()

    expect(mocks.settingsProps).toMatchObject({
      settings: { ...settings, enabled: false },
      loading: false,
      saving: true,
    })
    expect(mocks.channelsProps).toMatchObject({
      enabled: false,
      channels: [channel],
      loading: false,
      togglingIds: expect.objectContaining({}),
      testingIds: expect.objectContaining({}),
    })
    expect(mocks.channelsProps?.togglingIds).toBe(mocks.togglingIds)
    expect(mocks.channelsProps?.testingIds).toBe(mocks.testingIds)
  })

  it('forwards each retry state and error flag independently', () => {
    mocks.settingsRetry = { showError: true, retrying: true, retry: vi.fn() }
    mocks.channelsRetry = { showError: false, retrying: false, retry: vi.fn() }

    renderPage()

    expect(mocks.settingsProps).toMatchObject({
      failed: true,
      retrying: true,
      onRetry: mocks.settingsRetry.retry,
    })
    expect(mocks.channelsProps).toMatchObject({
      failed: false,
      retrying: false,
      onRetry: mocks.channelsRetry.retry,
    })
  })

  it('forwards save, toggle and test handlers directly to the sections', () => {
    renderPage()

    const onSave = mocks.settingsProps?.onSave as (input: NotificationSettings) => void
    onSave(settings)
    expect(mocks.save).toHaveBeenCalledWith(settings)

    const onToggle = mocks.channelsProps?.onToggle as (c: typeof channel, enabled: boolean) => void
    onToggle(channel, false)
    expect(mocks.toggleChannel).toHaveBeenCalledWith(channel, false)

    const onTest = mocks.channelsProps?.onTest as (c: typeof channel) => void
    onTest(channel)
    expect(mocks.testChannel).toHaveBeenCalledWith(channel)
  })

  it('captures the opener and opens the create, edit and delete dialogs with the right target', () => {
    renderPage()
    const createButtonRef = mocks.channelsProps?.createButtonRef
    expect(createButtonRef).toBe(mocks.focusFallback)
    expect(createButtonRef).toEqual({ current: null })

    const onCreate = mocks.channelsProps?.onCreate as () => void
    onCreate()
    expect(mocks.focus.captureOpener).toHaveBeenCalledTimes(1)
    renderPage()
    expect(mocks.formProps).toMatchObject({ open: true, channel: null })

    const onOpenChange = mocks.formProps?.onOpenChange as (open: boolean) => void
    onOpenChange(false)
    renderPage()
    expect(mocks.formProps).toMatchObject({ open: false })

    const onEdit = mocks.channelsProps?.onEdit as (c: typeof channel) => void
    onEdit(channel)
    expect(mocks.focus.captureOpener).toHaveBeenCalledTimes(2)
    renderPage()
    expect(mocks.formProps).toMatchObject({ open: true, channel })

    const onDelete = mocks.channelsProps?.onDelete as (c: typeof channel) => void
    onDelete(channel)
    expect(mocks.focus.captureOpener).toHaveBeenCalledTimes(3)
    renderPage()
    expect(mocks.deleteProps).toMatchObject({ open: true, channel })

    const onDeleteOpenChange = mocks.deleteProps?.onOpenChange as (open: boolean) => void
    onDeleteOpenChange(false)
    renderPage()
    expect(mocks.deleteProps).toMatchObject({ open: false, channel: null })
  })
})
