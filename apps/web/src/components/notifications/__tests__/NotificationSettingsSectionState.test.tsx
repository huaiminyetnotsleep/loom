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

interface CapturedSwitchProps {
  id?: string
  onCheckedChange?: (checked: boolean) => void
}

interface CapturedSelectProps {
  value?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onValueChange?: (value: string) => void
}

interface CapturedKeyEvent {
  key: string
  shiftKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
  preventDefault: () => void
}

interface CapturedTriggerProps {
  id?: string
  'aria-disabled'?: boolean
  'aria-describedby'?: string
  onClick?: (event: { preventDefault: () => void }) => void
  onKeyDown?: (event: CapturedKeyEvent) => void
  onPointerDown?: (event: { preventDefault: () => void }) => void
}

const mocks = vi.hoisted(() => ({
  states: new Map<number, unknown>(),
  hookIndex: 0,
  formProps: undefined as CapturedFormProps | undefined,
  selectProps: undefined as CapturedSelectProps | undefined,
  triggerProps: undefined as CapturedTriggerProps | undefined,
  domainsSwitch: undefined as CapturedSwitchProps | undefined,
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

vi.mock('@/components/ui/select', () => ({
  Select: (props: CapturedSelectProps & { children?: React.ReactNode }) => {
    mocks.selectProps = props
    return (
      <div data-select-value={props.value} data-select-open={props.open ? 'true' : 'false'}>
        {props.children}
      </div>
    )
  },
  SelectTrigger: (props: CapturedTriggerProps & { children?: React.ReactNode }) => {
    mocks.triggerProps = props
    return (
      <button
        type="button"
        role="combobox"
        id={props.id}
        aria-disabled={props['aria-disabled']}
        aria-describedby={props['aria-describedby']}
      >
        {props.children}
      </button>
    )
  },
  SelectValue: (props: { children?: React.ReactNode }) => <span>{props.children}</span>,
  SelectContent: (props: { children?: React.ReactNode }) => <div>{props.children}</div>,
  SelectItem: (props: { value: string; children?: React.ReactNode }) => (
    <div data-option-value={props.value}>{props.children}</div>
  ),
}))

function capture(type: unknown, props: unknown) {
  if (typeof props !== 'object' || props === null) return
  const record = props as Record<string, unknown>
  if (type === 'form' && typeof record.onSubmit === 'function') {
    mocks.formProps = record as CapturedFormProps
  }
  if (
    record.id === 'notification-category-domains' &&
    typeof record.onCheckedChange === 'function'
  ) {
    mocks.domainsSwitch = record as CapturedSwitchProps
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
  options: { saving?: boolean } = {},
) {
  mocks.hookIndex = 0
  mocks.formProps = undefined
  mocks.selectProps = undefined
  mocks.triggerProps = undefined
  mocks.domainsSwitch = undefined
  return renderToStaticMarkup(
    <NotificationSettingsSection
      settings={settings}
      loading={false}
      failed={false}
      retrying={false}
      onRetry={vi.fn()}
      saving={options.saving ?? false}
      onSave={onSave}
      systemTimeZone={systemTimeZone}
    />,
  )
}

function changeReminderTime(value: string) {
  const onValueChange = mocks.selectProps?.onValueChange
  if (typeof onValueChange !== 'function') throw new Error('missing reminder time select')
  onValueChange(value)
}

function setReminderTimeSelectOpen(open: boolean) {
  const onOpenChange = mocks.selectProps?.onOpenChange
  if (typeof onOpenChange !== 'function') throw new Error('missing reminder time select')
  onOpenChange(open)
}

function keyDownReminderTime(event: Omit<CapturedKeyEvent, 'preventDefault'>) {
  const onKeyDown = mocks.triggerProps?.onKeyDown
  if (typeof onKeyDown !== 'function') throw new Error('missing reminder time trigger')
  const preventDefault = vi.fn()
  onKeyDown({ ...event, preventDefault })
  return preventDefault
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
  mocks.selectProps = undefined
  mocks.triggerProps = undefined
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
    changeReminderTime('07:00')
    expect(renderSection(initialSettings, onSave)).toContain('data-select-value="07:00"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toEqual({
      enabled: true,
      reminderTime: '07:00',
      categories: initialSettings.categories,
      siteUrl: null,
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
    // 保存失败：即使服务端值仍为 09:00，也保留用户的草稿。
    expect(renderSection(initialSettings, onSave)).toContain('data-select-value="07:00"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(2)
    // 保存成功：草稿清空，回到最新的服务端值。
    const refreshed = { ...initialSettings, reminderTime: '08:00' }
    const markup = renderSection(refreshed, onSave)
    expect(markup).toContain('data-select-value="08:00"')
    expect(markup).not.toContain('data-select-value="07:00"')
  })

  it('keeps a saved legacy minute value unchanged when only a category switch is edited', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValue(true)
    const legacySettings = { ...initialSettings, reminderTime: '09:15' }

    const initialMarkup = renderSection(legacySettings, onSave)
    expect(initialMarkup).toContain('data-select-value="09:15"')
    expect(initialMarkup).toContain('09:15（旧版时间）')
    expect(initialMarkup).toContain('当前为旧版分钟值 09:15')
    expect(initialMarkup).toContain('data-option-value="09:15"')

    toggleDomains(false)
    const editedMarkup = renderSection(legacySettings, onSave)
    expect(editedMarkup).toContain('data-select-value="09:15"')
    expect(editedMarkup).toContain('aria-checked="false"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledWith({
      enabled: true,
      reminderTime: '09:15',
      categories: { ...initialSettings.categories, domains: false },
      siteUrl: 'https://app.example',
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
  })

  it('replaces a saved legacy minute value only after the user picks a whole hour', async () => {
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValue(true)
    const legacySettings = { ...initialSettings, reminderTime: '09:15' }

    renderSection(legacySettings, onSave)
    changeReminderTime('07:00')
    const markup = renderSection(legacySettings, onSave)
    expect(markup).toContain('data-select-value="07:00"')
    expect(markup).not.toContain('当前为旧版分钟值 09:15')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledWith({
      enabled: true,
      reminderTime: '07:00',
      categories: initialSettings.categories,
      siteUrl: null,
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
  })

  it('keeps the draft across timezone state changes and saves without tzOffset', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example' } })
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValue(true)

    renderSection(initialSettings, onSave, makeSystemTimeZoneState())
    changeReminderTime('07:00')
    let markup = renderSection(initialSettings, onSave, makeSystemTimeZoneState())
    expect(markup).toContain('data-select-value="07:00"')
    expect(markup).toContain('Asia/Shanghai')

    const staleZone = makeSystemTimeZoneState({
      timeZone: { kind: 'iana', name: 'America/New_York' },
      stale: true,
      refreshErrorKind: 'network',
      showError: true,
    })
    markup = renderSection(initialSettings, onSave, staleZone)
    expect(markup).toContain('data-select-value="07:00"')
    expect(markup).toContain('America/New_York')
    expect(markup).toContain('未能刷新系统时区。')

    const corruptedZone = makeSystemTimeZoneState({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      showError: true,
    })
    markup = renderSection(initialSettings, onSave, corruptedZone)
    expect(markup).toContain('data-select-value="07:00"')
    expect(markup).toContain('系统时区设置已损坏。')
    expect(markup).toContain('前往系统设置修复')

    markup = renderSection(
      initialSettings,
      onSave,
      makeSystemTimeZoneState({ timeZone: { kind: 'iana', name: 'UTC' } }),
    )
    expect(markup).toContain('data-select-value="07:00"')
    expect(markup).toContain('UTC+0')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toEqual({
      enabled: true,
      reminderTime: '07:00',
      categories: initialSettings.categories,
      siteUrl: 'https://app.example',
    })
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('tzOffset')
  })

  it('allows opening and closing the reminder select normally when not saving', async () => {
    const onSave = vi
      .fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()
      .mockResolvedValue(true)

    let markup = renderSection(initialSettings, onSave)
    expect(mocks.triggerProps?.['aria-disabled']).toBeUndefined()
    expect(markup).toContain('data-select-open="false"')

    setReminderTimeSelectOpen(true)
    markup = renderSection(initialSettings, onSave)
    expect(markup).toContain('data-select-open="true"')

    setReminderTimeSelectOpen(false)
    markup = renderSection(initialSettings, onSave)
    expect(markup).toContain('data-select-open="false"')

    for (const event of [
      { key: 'Tab' },
      { key: 'Tab', shiftKey: true },
      { key: 'Enter' },
      { key: ' ' },
      { key: '0' },
    ]) {
      expect(keyDownReminderTime(event)).not.toHaveBeenCalled()
    }

    setReminderTimeSelectOpen(true)
    expect(renderSection(initialSettings, onSave)).toContain('data-select-open="true"')
    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(renderSection(initialSettings, onSave)).toContain('data-select-open="false"')
  })

  it('blocks opening, value changes and repeat submission while saving, but lets Tab navigate', async () => {
    const onSave = vi.fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()

    let markup = renderSection(initialSettings, onSave, makeSystemTimeZoneState(), {
      saving: true,
    })
    expect(mocks.triggerProps?.['aria-disabled']).toBe(true)
    expect(markup).not.toContain(' disabled=""')
    expect(markup).toContain('data-select-open="false"')

    setReminderTimeSelectOpen(true)
    markup = renderSection(initialSettings, onSave, makeSystemTimeZoneState(), { saving: true })
    expect(markup).toContain('data-select-open="false"')

    changeReminderTime('07:00')
    markup = renderSection(initialSettings, onSave, makeSystemTimeZoneState(), { saving: true })
    expect(markup).toContain('data-select-value="09:00"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).not.toHaveBeenCalled()

    for (const handler of [mocks.triggerProps?.onClick, mocks.triggerProps?.onPointerDown]) {
      expect(typeof handler).toBe('function')
      const preventDefault = vi.fn()
      handler?.({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    }

    for (const event of [
      { key: 'Tab' },
      { key: 'Tab', shiftKey: true },
      { key: 'Tab', ctrlKey: true },
      { key: 'a', ctrlKey: true },
      { key: 'a', metaKey: true },
    ]) {
      expect(keyDownReminderTime(event)).not.toHaveBeenCalled()
    }

    for (const event of [
      { key: 'Enter' },
      { key: 'Enter', ctrlKey: true },
      { key: ' ' },
      { key: 'ArrowUp' },
      { key: 'ArrowDown' },
      { key: '0' },
      { key: 'A' },
    ]) {
      expect(keyDownReminderTime(event)).toHaveBeenCalledOnce()
    }
  })

  it('closes an already open reminder select by controlled open when saving starts', () => {
    const onSave = vi.fn<(input: NotificationSettingsUpdateInput) => Promise<boolean>>()

    renderSection(initialSettings, onSave)
    setReminderTimeSelectOpen(true)
    expect(renderSection(initialSettings, onSave)).toContain('data-select-open="true"')

    expect(
      renderSection(initialSettings, onSave, makeSystemTimeZoneState(), { saving: true }),
    ).toContain('data-select-open="false"')
    setReminderTimeSelectOpen(true)
    expect(
      renderSection(initialSettings, onSave, makeSystemTimeZoneState(), { saving: true }),
    ).toContain('data-select-open="false"')
  })
})
