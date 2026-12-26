import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '@loom/contracts/notifications'
import { NotificationSettingsSection } from '../NotificationSettingsSection'

interface CapturedFormProps {
  onSubmit?: (event: { preventDefault: () => void }) => void
}

interface CapturedInputProps {
  id?: string
  onChange?: (event: { target: { value: string } }) => void
}

const mocks = vi.hoisted(() => ({
  states: new Map<number, unknown>(),
  hookIndex: 0,
  formProps: undefined as CapturedFormProps | undefined,
  timeInput: undefined as CapturedInputProps | undefined,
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
  categories: { auth: true, domains: false, sites: true, accounts: true },
  siteUrl: 'https://loom.example',
}

function renderSection(
  settings: NotificationSettings,
  onSave: (input: NotificationSettings) => Promise<boolean>,
) {
  mocks.hookIndex = 0
  mocks.formProps = undefined
  mocks.timeInput = undefined
  return renderToStaticMarkup(
    <NotificationSettingsSection
      settings={settings}
      loading={false}
      failed={false}
      retrying={false}
      onRetry={vi.fn()}
      saving={false}
      onSave={onSave}
    />,
  )
}

function changeReminderTime(value: string) {
  const onChange = mocks.timeInput?.onChange
  if (typeof onChange !== 'function') throw new Error('missing reminder time input')
  onChange({ target: { value } })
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
})

describe('NotificationSettingsSection local draft', () => {
  it('keeps the edited draft after a failed save and clears it after a successful save', async () => {
    const onSave = vi
      .fn<(input: NotificationSettings) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)

    renderSection(initialSettings, onSave)
    changeReminderTime('07:30')
    expect(renderSection(initialSettings, onSave)).toContain('value="07:30"')

    submitForm()
    await flushMicrotasks()
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({
      enabled: true,
      reminderTime: '07:30',
      categories: initialSettings.categories,
    })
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
    const onSave = vi.fn<(input: NotificationSettings) => Promise<boolean>>()

    renderSection(initialSettings, onSave)
    changeReminderTime('25:00')
    renderSection(initialSettings, onSave)
    submitForm()

    expect(onSave).not.toHaveBeenCalled()
    const markup = renderSection(initialSettings, onSave)
    expect(markup).toContain('value="25:00"')
    expect(markup).toContain('提醒时间必须是 HH:mm 格式（例如 09:00）')
  })
})
