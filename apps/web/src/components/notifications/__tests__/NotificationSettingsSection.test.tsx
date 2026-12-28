import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { NotificationSettingsSection } from '../NotificationSettingsSection'
import { UTC_ZONE, fixedZone, makeSystemTimeZoneState } from './fixtures'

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
    expect(markup).toContain('type="time"')
    expect(markup).toContain('value="09:00"')
    expect(markup).toContain('按系统时区')
    expect(markup).toContain('上海')
    expect(markup).toContain('Asia/Shanghai')
    expect(markup).toContain('UTC+8')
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
        reminderTime: '07:30',
        categories: { auth: false, domains: true, sites: false, accounts: true },
      },
    })

    expect(markup).toContain('value="07:30"')
    expect(markup.match(/aria-checked="true"/g)).toHaveLength(2)
    expect(markup.match(/aria-checked="false"/g)).toHaveLength(3)
  })

  it('shows a loading skeleton while settings are being fetched', () => {
    const markup = render({ settings: undefined, loading: true })

    expect(markup).toContain('role="status" aria-busy="true"')
    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('保存设置')
    expect(markup).not.toContain('type="time"')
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
    // 5 个开关 + 保存按钮。
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(6)
    // 进行中不出现原生 disabled：保留焦点，改用 aria-disabled + 拦截。
    expect(markup).not.toMatch(/<(?:button|input|button[^>]*role="switch")[^>]*\sdisabled=""/)
    expect(markup).toMatch(/readonly=""/i)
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
