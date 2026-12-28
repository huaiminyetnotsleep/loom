import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotificationSettings,
  NotificationSettingsUpdateInput,
} from '@loom/contracts/notifications'
import type { SystemTimeZoneState } from '@/components/system-settings/use-system-settings'
import { NotificationSettingsSection } from '../NotificationSettingsSection'
import { makeSystemTimeZoneState } from './fixtures'

interface CapturedFormProps {
  onSubmit?: (event: { preventDefault: () => void }) => void
}

interface CapturedInputProps {
  id?: string
  onChange?: (event: { target: { value: string } }) => void
  onCheckedChange?: (checked: boolean) => void
}

const mocks = vi.hoisted(() => ({
  states: new Map<number, unknown>(),
  hookIndex: 0,
  formProps: undefined as CapturedFormProps | undefined,
  timeInput: undefined as CapturedInputProps | undefined,
  domainsSwitch: undefined as CapturedInputProps | undefined,
}))

// 静态渲染拿不到客户端状态：按钩子调用顺序保存 useState 的值，跨多次 renderToStaticMarkup 复用。
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = mocks.hookIndex++
      if (!mocks.states.has(index)) {
        mocks.states.set(
          index,
          typeof initial === 'function' ? (initial as () => unknown)() : initial,
        )
      }
      const setValue = (next: unknown) => {
        const previous = mocks.states.get(index)
        mocks.states.set(
          index,
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(previous) : next,
        )
      }
      return [mocks.states.get(index), setValue]
    },
  }
})

function capture(type: unknown, props: unknown) {
  if (typeof props !== 'object' || props === null) return
  const record = props as Record<string, unknown>
  if (type === 'form' && typeof record.onSubmit === 'function') {
    mocks.formProps = record as CapturedFormProps
  }
  if (record.id === 'notification-reminder-time' && typeof record.onChange === 'function') {
    mocks.timeInput = record as CapturedInputProps
  }
  if (
    record.id === 'notification-category-domains' &&
    typeof record.onCheckedChange === 'function'
  ) {
    mocks.domainsSwitch = record as CapturedInputProps
  }
}

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-runtime')>()
  return {
    ...actual,
    jsx: (...args: Parameters<typeof actual.jsx>) => {
      capture(args[0], args[1])
      return actual.jsx(...args)
    },
    jsxs: (...args: Parameters<typeof actual.jsxs>) => {
      capture(args[0], args[1])
      return actual.jsxs(...args)
    },
  }
})
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      capture(args[0], args[1])
      return actual.jsxDEV(...args)
    },
  }
})

const initialSettings: NotificationSettings = {
  enabled: true,
  reminderTime: '09:00',
  tzOffset: 480,
  categories: { auth: true, domains: true, sites: true, accounts: true },
  siteUrl: 'https://loom.example',
}

function renderSection(
  settings: NotificationSettings,
  onSave: (input: NotificationSettingsUpdateInput) => Promise<boolean>,
  systemTimeZone: SystemTimeZoneState = makeSystemTimeZoneState(),
) {
  mocks.hookIndex = 0
  mocks.formProps = undefined
  mocks.timeInput = undefined
  mocks.domainsSwitch = undefined
  return renderToStaticMarkup(
    <NotificationSettingsSection
      settings={settings}
      loading={false}
      failed={false}
      retrying={false}
      onRetry={vi.fn()}
      saving={false}
      onSave={onSave}
      systemTimeZone={systemTimeZone}
    />,
  )
}

function changeReminderTime(value: string) {
  const onChange = mocks.timeInput?.onChange
  if (typeof onChange !== 'function') throw new Error('missing reminder time input')
  onChange({ target: { value } })
}

function toggleDomains(checked: boolean) {
  const onCheckedChange = mocks.domainsSwitch?.onCheckedChange
  if (typeof onCheckedChange !== 'function') throw new Error('missing domains switch')
  onCheckedChange(checked)
}

function submitForm() {
  const onSubmit = mocks.formProps?.onSubmit
  if (typeof onSubmit !== 'function') throw new Error('missing form')
  onSubmit({ preventDefault: vi.fn() })
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}

beforeEach(() => {
  mocks.states.clear()
  mocks.hookIndex = 0
  mocks.formProps = undefined
  mocks.timeInput = undefined
  mocks.domainsSwitch = undefined
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('NotificationSettingsSection local draft', () => {
  it('keeps the edited draft after a failed save and clears it after a successful save', async () => {
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)

    renderSection(initialSettings, onSave)
    changeReminderTime('07:30')
    expect(renderSection(initialSettings, onSave)).toContain('value="07:30"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toEqual({
      enabled: true,
      reminderTime: '07:30',
      categories: initialSettings.categories,
      siteUrl: null,
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
    // 保存失败：即使服务端值仍为 09:00，也保留用户的草稿。
    expect(renderSection(initialSettings, onSave)).toContain('value="07:30"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(2)
    // 保存成功：草稿清空，回到最新的服务端值。
    const refreshed = { ...initialSettings, reminderTime: '08:15' }
    const markup = renderSection(refreshed, onSave)
    expect(markup).toContain('value="08:15"')
    expect(markup).not.toContain('value="07:30"')
  })

  it('keeps the draft and shows the error when the reminder time is invalid', () => {
    const onSave = vi.fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()

    renderSection(initialSettings, onSave)
    changeReminderTime('25:00')
    renderSection(initialSettings, onSave)
    submitForm()

    expect(onSave).not.toHaveBeenCalled()
    const markup = renderSection(initialSettings, onSave)
    expect(markup).toContain('value="25:00"')
    expect(markup).toContain('提醒时间必须是 HH:mm 格式（例如 09:00）')
  })

  it('keeps the draft across timezone state changes and saves without tzOffset', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValue(true)

    renderSection(initialSettings, onSave, makeSystemTimeZoneState())
    changeReminderTime('07:30')
    let markup = renderSection(initialSettings, onSave, makeSystemTimeZoneState())
    expect(markup).toContain('value="07:30"')
    expect(markup).toContain('Asia/Shanghai')

    const staleZone = makeSystemTimeZoneState({
      timeZone: { kind: 'iana', name: 'America/New_York' },
      stale: true,
      refreshErrorKind: 'network',
      showError: true,
    })
    markup = renderSection(initialSettings, onSave, staleZone)
    expect(markup).toContain('value="07:30"')
    expect(markup).toContain('America/New_York')
    expect(markup).toContain('未能刷新系统时区。')

    const corruptedZone = makeSystemTimeZoneState({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      showError: true,
    })
    markup = renderSection(initialSettings, onSave, corruptedZone)
    expect(markup).toContain('value="07:30"')
    expect(markup).toContain('系统时区设置已损坏。')
    expect(markup).toContain('前往系统设置修复')

    markup = renderSection(
      initialSettings,
      onSave,
      makeSystemTimeZoneState({ timeZone: { kind: 'iana', name: 'UTC' } }),
    )
    expect(markup).toContain('value="07:30"')
    expect(markup).toContain('UTC+0')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toEqual({
      enabled: true,
      reminderTime: '07:30',
      categories: initialSettings.categories,
      siteUrl: 'https://app.example',
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
  })

  it('saves category-only edits with the existing reminder time and no tzOffset', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValue(true)

    renderSection(initialSettings, onSave)
    toggleDomains(false)
    const markup = renderSection(initialSettings, onSave)
    expect(markup).toContain('value="09:00"')
    expect(markup).toContain('aria-checked="false"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledWith({
      enabled: true,
      reminderTime: '09:00',
      categories: { ...initialSettings.categories, domains: false },
      siteUrl: 'https://app.example',
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
  })
})
