import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { NotificationSettingsSection } from '../NotificationSettingsSection'
import { UTC_ZONE, fixedZone, makeSystemTimeZoneState } from './fixtures'

// 浮层选项在真实 Radix Select 里走 Portal，静态渲染看不到；用替身展开选项并保留触发器属性。
vi.mock('@/components/ui/select', () => ({
  Select: (props: { value: string; children?: React.ReactNode }) => (
    <div data-select-value={props.value}>{props.children}</div>
  ),
  SelectTrigger: (props: {
    children?: React.ReactNode
    className?: string
    id?: string
    'aria-disabled'?: boolean
    'aria-describedby'?: string
  }) => (
    <button
      type="button"
      role="combobox"
      id={props.id}
      className={props.className}
      aria-disabled={props['aria-disabled']}
      aria-describedby={props['aria-describedby']}
    >
      {props.children}
    </button>
  ),
  SelectValue: (props: { children?: React.ReactNode }) => <span>{props.children}</span>,
  SelectContent: (props: { children?: React.ReactNode }) => <div>{props.children}</div>,
  SelectItem: (props: { value: string; children?: React.ReactNode }) => (
    <div data-option-value={props.value}>{props.children}</div>
  ),
}))

const settings: NotificationSettings = {
  enabled: true,
  reminderTime: '09:00',
  tzOffset: 480,
  categories: { auth: true, domains: false, sites: true, accounts: true },
  siteUrl: 'https://loom.example',
}

function render(overrides: Partial<Parameters<typeof NotificationSettingsSection>[0]> = {}) {
  return renderToStaticMarkup(
    <NotificationSettingsSection
      settings={settings}
      loading={false}
      failed={false}
      retrying={false}
      onRetry={vi.fn()}
      saving={false}
      onSave={vi.fn()}
      systemTimeZone={makeSystemTimeZoneState()}
      {...overrides}
    />,
  )
}

function renderZone(timeZone: EffectiveTimeZone, overrides: Parameters<typeof render>[0] = {}) {
  return render({
    systemTimeZone: makeSystemTimeZoneState({ timeZone }),
    ...overrides,
  })
}

describe('NotificationSettingsSection', () => {
  it('renders the reminder settings form with all five switches and the configured system timezone', () => {
    const markup = render()

    expect(markup).toContain('提醒设置')
    expect(markup).toContain('启用通知')
    expect(markup).toContain('每天提醒时间')
    expect(markup).not.toContain('type="time"')
    expect(markup).toContain('role="combobox"')
    expect(markup).toContain('data-select-value="09:00"')
    expect(markup.match(/data-option-value=/g)).toHaveLength(24)
    expect(markup).toContain('data-option-value="00:00"')
    expect(markup).toContain('data-option-value="23:00"')
    expect(markup).toContain('按系统时区')
    expect(markup).toContain('上海')
    expect(markup).toContain('Asia/Shanghai')
    expect(markup).toContain('UTC+8')
    expect(markup).toContain('每个 UTC 整点扫描一次')
    expect(markup).toContain('非整小时偏移')
    expect(markup).toContain('UTC+5:30')
    expect(markup).toContain('UTC+5:45')
    expect(markup).toContain('不足一小时')
    expect(markup).not.toContain('（旧版时间）')
    expect(markup).not.toContain('当前为旧版分钟值')
    expect(markup).toContain('href="/system-settings"')
    expect(markup).toContain('前往系统设置')
    expect(markup).not.toContain('按你当前的时区')
    expect(markup).toContain('关键操作通知')
    for (const label of ['登录', '域名', '站点', '账号']) {
      expect(markup).toContain(label)
    }
    expect(markup.match(/role="switch"/g)).toHaveLength(5)
    expect(markup).toContain('保存设置')
    expect(markup).not.toContain('保存中…')
    expect(markup).not.toContain('aria-disabled="true"')
  })

  it('shows a saved legacy minute value as an extra unrounded option with a note', () => {
    const markup = render({
      settings: { ...settings, reminderTime: '09:15' },
    })

    expect(markup).toContain('data-select-value="09:15"')
    expect(markup).toContain('role="combobox"')
    expect(markup).toContain('09:15（旧版时间）')
    expect(markup).toContain('data-option-value="09:15"')
    expect(markup).toContain('data-option-value="09:00"')
    expect(markup.match(/data-option-value=/g)).toHaveLength(25)
    expect(markup).toContain('当前为旧版分钟值 09:15')
    expect(markup).toContain('保持不改即可继续使用')
    expect(markup).toContain('也可以改选整点')
    expect(markup).toContain(
      'aria-describedby="notification-reminder-time-note notification-reminder-time-scan-note notification-reminder-time-legacy-note"',
    )
    expect(markup).not.toContain('data-select-value="09:00"')
  })

  it('labels legacy fixed offsets explicitly and displays UTC with its zero offset', () => {
    expect(renderZone(fixedZone(480))).toContain('旧版固定偏移 UTC+8')
    expect(renderZone(fixedZone(0))).toContain('旧版固定偏移 UTC+0')

    const utc = renderZone(UTC_ZONE)
    expect(utc).toContain('UTC')
    expect(utc).toContain('UTC+0')
    expect(utc).not.toContain('旧版固定偏移')
  })

  it('reflects the current server values on the controls', () => {
    const markup = render({
      settings: {
        ...settings,
        enabled: false,
        reminderTime: '07:00',
        categories: { auth: false, domains: true, sites: false, accounts: true },
      },
    })

    expect(markup).toContain('data-select-value="07:00"')
    expect(markup.match(/aria-checked="true"/g)).toHaveLength(2)
    expect(markup.match(/aria-checked="false"/g)).toHaveLength(3)
  })

  it('shows a loading skeleton while settings are being fetched', () => {
    const markup = render({ settings: undefined, loading: true })

    expect(markup).toContain('role="status" aria-busy="true"')
    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('保存设置')
    expect(markup).not.toContain('role="combobox"')
    expect(markup).not.toContain('通知设置加载失败。')
  })

  it('shows the shared error state with retry when settings loading fails', () => {
    const onRetry = vi.fn()
    const markup = render({ settings: undefined, failed: true, onRetry })

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('通知设置加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('保存设置')
    expect(markup).not.toContain('role="status"')
  })

  it('marks actions aria-disabled and keeps controls focusable while saving', () => {
    const markup = render({ saving: true })

    expect(markup).toContain('保存中…')
    // 5 个开关 + 提醒时间下拉 + 保存按钮。
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(7)
    expect(markup).toMatch(/<button[^>]*role="combobox"[^>]*aria-disabled="true"/)
    // 进行中不出现原生 disabled：保留焦点，改用 aria-disabled + 拦截。
    expect(markup).not.toMatch(/<(?:button|input|button[^>]*role="switch")[^>]*\sdisabled=""/)
  })

  it('shows the loading timezone note without falling back to a browser timezone', () => {
    const markup = render({
      systemTimeZone: makeSystemTimeZoneState({
        status: 'loading',
        timeZone: null,
      }),
    })

    expect(markup).toContain('正在读取系统时区…')
    expect(markup).toContain('href="/system-settings"')
    expect(markup).not.toContain('按你当前的时区')
    expect(markup).toContain('保存设置')
  })

  it('keeps showing the last synced timezone with a stale refresh hint and retry', () => {
    const retry = vi.fn()
    const markup = render({
      systemTimeZone: makeSystemTimeZoneState({
        stale: true,
        refreshErrorKind: 'network',
        retrying: true,
        showError: true,
        retry,
      }),
    })

    expect(markup).toContain('Asia/Shanghai')
    expect(markup).toContain('UTC+8')
    expect(markup).toContain('未能刷新系统时区。')
    expect(markup).toContain('当前显示上次同步的设置')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('重试')
    expect(markup).toContain('保存设置')
  })

  it('shows the shared corrupted timezone error with a repair link while keeping the form', () => {
    const markup = render({
      systemTimeZone: makeSystemTimeZoneState({
        status: 'error',
        timeZone: null,
        errorKind: 'corrupted',
        showError: true,
      }),
    })

    expect(markup).toContain('系统时区设置已损坏。')
    expect(markup).toContain('请重新选择一个有效的时区并保存，以修复系统时区设置。')
    expect(markup).toContain('前往系统设置修复')
    expect(markup).toContain('href="/system-settings"')
    expect(markup).toContain('重试')
    expect(markup).toContain('暂时无法读取系统时区，无法显示提醒所用地区与偏移。')
    expect(markup).toContain('保存设置')
    expect(markup).not.toContain('按你当前的时区')
  })

  it('shows a retryable unavailable timezone error without the repair link', () => {
    const markup = render({
      systemTimeZone: makeSystemTimeZoneState({
        status: 'error',
        timeZone: null,
        errorKind: 'unavailable',
        showError: true,
      }),
    })

    expect(markup).toContain('系统时区暂时无法读取。')
    expect(markup).toContain('服务暂时不可用，请稍后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain('前往系统设置修复')
    expect(markup).toContain('href="/system-settings"')
    expect(markup).not.toContain('按你当前的时区')
  })
})
