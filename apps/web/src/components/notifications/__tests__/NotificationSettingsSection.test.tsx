import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NotificationSettings } from '@loom/contracts/notifications'
import { NotificationSettingsSection } from '../NotificationSettingsSection'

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
      {...overrides}
    />,
  )
}

describe('NotificationSettingsSection', () => {
  it('renders the reminder settings form with all five switches and the timezone note', () => {
    const markup = render()

    expect(markup).toContain('提醒设置')
    expect(markup).toContain('启用通知')
    expect(markup).toContain('每天提醒时间')
    expect(markup).toContain('type="time"')
    expect(markup).toContain('value="09:00"')
    expect(markup).toContain('按你当前的时区')
    expect(markup).toContain('关键操作通知')
    for (const label of ['登录', '域名', '站点', '账号']) {
      expect(markup).toContain(label)
    }
    expect(markup.match(/role="switch"/g)).toHaveLength(5)
    expect(markup).toContain('保存设置')
    expect(markup).not.toContain('保存中…')
    expect(markup).not.toContain('aria-disabled="true"')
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

  it('shows the shared error state with retry when loading fails', () => {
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
})
