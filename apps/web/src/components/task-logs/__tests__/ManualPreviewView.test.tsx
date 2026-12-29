import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ManualNotificationPreviewDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { ManualPreviewView } from '../ManualPreviewView'

interface CapturedElement {
  type: unknown
  props: Record<string, unknown>
}

const mocks = vi.hoisted(() => ({
  tabs: new Map<string, CapturedElement>(),
}))

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-runtime')>()
  const capture = (type: unknown, props: unknown) => {
    if (typeof props !== 'object' || props === null) return
    const record = props as Record<string, unknown>
    if (record.role === 'tab' && typeof record.id === 'string') {
      mocks.tabs.set(record.id, { type, props: record })
    }
  }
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
      if (typeof args[1] === 'object' && args[1] !== null) {
        const record = args[1] as Record<string, unknown>
        if (record.role === 'tab' && typeof record.id === 'string') {
          mocks.tabs.set(record.id, { type: args[0], props: record })
        }
      }
      return actual.jsxDEV(...args)
    },
  }
})

const TOKEN = `v1.${'A'.repeat(43)}`
const SHANGHAI: EffectiveTimeZone = { kind: 'iana', name: 'Asia/Shanghai' }

function render(element: ReactNode) {
  mocks.tabs = new Map()
  return renderToStaticMarkup(element)
}

function testPreview(
  overrides: Partial<ManualNotificationPreviewDto> = {},
): ManualNotificationPreviewDto {
  return {
    task_type: 'manual_notification_test',
    channel_ids: [3],
    channels: [
      {
        id: 3,
        type: 'webhook',
        name: '运维 Webhook',
        hint: 'https://hooks.example.com/••••',
        content: {
          title: '<script>alert("x")</script> 测试标题',
          lines: ['第一行 <b>不是标签</b>', '第二行 https://example.com/' + 'a'.repeat(200)],
          url: 'https://example.com/' + 'b'.repeat(300),
        },
      },
    ],
    target_local_date: null,
    domain_count: null,
    skip_reason: null,
    confirm_token: TOKEN,
    ...overrides,
  }
}

function multiDigestPreview(
  overrides: Partial<ManualNotificationPreviewDto> = {},
): ManualNotificationPreviewDto {
  return {
    task_type: 'manual_domain_expiry_reminder',
    channel_ids: [3, 9],
    channels: [
      {
        id: 3,
        type: 'webhook',
        name: '运维 Webhook 渠道名称很长需要换行展示',
        hint: 'https://hooks.example.com/••••',
        content: {
          title: 'Webhook 汇总标题',
          lines: ['Webhook 第一行', 'Webhook 第二行', 'Webhook 第三行'],
        },
      },
      {
        id: 9,
        type: 'telegram',
        name: 'Telegram 群',
        hint: 'chat ••••',
        content: { title: 'Telegram 简短标题', lines: ['Telegram 一行'] },
      },
    ],
    target_local_date: '2026-12-29',
    domain_count: 2,
    skip_reason: null,
    confirm_token: TOKEN,
    ...overrides,
  }
}

describe('ManualPreviewView plain-text single channel preview', () => {
  it('renders channel-specific content as escaped plain text without links or external content', () => {
    const markup = render(
      <ManualPreviewView
        preview={testPreview()}
        systemTimeZone={SHANGHAI}
        activeChannelId={null}
        onActiveChannelChange={vi.fn()}
      />,
    )

    expect(markup).toContain('通知预览')
    expect(markup).toContain('仅以纯文本展示；预览只读，不会发送消息')
    expect(markup).toContain('Asia/Shanghai')
    expect(markup).toContain('测试通知不按日期统计，不使用目标日期或浏览器时区')
    expect(markup).not.toContain('目标当地日期')
    expect(markup).not.toContain('role="tablist"')
    expect(markup).not.toContain('不同渠道的消息预算')
    expect(markup).toContain('运维 Webhook')
    expect(markup).toContain('#3')
    expect(markup).toContain('凭据 https://hooks.example.com/••••')
    expect(markup).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; 测试标题')
    expect(markup).toContain('&lt;b&gt;不是标签&lt;/b&gt;')
    expect(markup).not.toContain('<script>')
    expect(markup).not.toContain('<b>')
    expect(markup).not.toContain('<a ')
    expect(markup).not.toContain('href=')
    expect(markup).not.toContain('<img')
    expect(markup).not.toContain('<iframe')
    expect(markup).toContain('链接：')
    expect(markup).toContain('break-all')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).toContain('whitespace-pre-wrap')
    expect(markup).toContain('目标日期、命中数、系统时区与渠道内容均由服务端判定')
  })

  it('shows a clear unavailable time zone label when system time zone is missing', () => {
    const markup = render(
      <ManualPreviewView
        preview={testPreview()}
        systemTimeZone={null}
        activeChannelId={null}
        onActiveChannelChange={vi.fn()}
      />,
    )
    expect(markup).toContain('暂不可用（以服务端判定为准）')
  })

  it('renders fixed-offset time zones from the server system setting', () => {
    const markup = render(
      <ManualPreviewView
        preview={testPreview()}
        systemTimeZone={{ kind: 'fixed-offset', offsetMinutes: 480 }}
        activeChannelId={null}
        onActiveChannelChange={vi.fn()}
      />,
    )
    expect(markup).toContain('旧版固定偏移 UTC+8')
  })
})

describe('ManualPreviewView multi-channel digest preview', () => {
  it('shows digest target date, hit count, tabs per channel and only the active channel content', () => {
    const onChange = vi.fn()
    const preview = multiDigestPreview()
    const markup = render(
      <ManualPreviewView
        preview={preview}
        systemTimeZone={SHANGHAI}
        activeChannelId={null}
        onActiveChannelChange={onChange}
      />,
    )

    expect(markup).toContain('manual-preview-tab-3')
    expect(markup).toContain('manual-preview-tab-9')
    expect(markup).toContain('role="tablist"')
    expect(markup).toContain('aria-label="切换预览渠道"')
    expect(markup).toContain('目标当地日期')
    expect(markup).toContain('<time dateTime="2026-12-29">2026-12-29</time>')
    expect(markup).toContain('命中到期域名')
    expect(markup).toContain('2 个')
    expect(markup).toContain('Webhook 汇总标题')
    expect(markup).not.toContain('Telegram 简短标题')
    expect(markup).toContain('Webhook 第三行')
    expect(markup).toContain('共 2 个渠道')
    expect(markup).toContain('不同渠道的消息预算与排版可能不同，请逐一切换查看。')
    expect(markup).toContain('已发送不代表消息已送达')
    expect(markup).toContain('wrap-anywhere')

    expect(mocks.tabs.size).toBe(2)
    const firstTab = mocks.tabs.get('manual-preview-tab-3')
    const secondTab = mocks.tabs.get('manual-preview-tab-9')
    expect(firstTab).toBeDefined()
    expect(secondTab).toBeDefined()
    if (firstTab === undefined || secondTab === undefined) throw new Error('missing tabs')
    expect(firstTab.props['aria-selected']).toBe(true)
    expect(firstTab.props.tabIndex).toBe(0)
    expect(firstTab.props['aria-controls']).toBe('manual-preview-panel')
    expect(firstTab.props.id).toBe('manual-preview-tab-3')
    expect(secondTab.props['aria-selected']).toBe(false)
    expect(secondTab.props.tabIndex).toBe(-1)
    expect(secondTab.props.id).toBe('manual-preview-tab-9')

    const clickSecond = secondTab.props.onClick
    expect(typeof clickSecond).toBe('function')
    ;(clickSecond as () => void)()
    expect(onChange).toHaveBeenCalledWith(9)

    const keyDown = (tab: CapturedElement, key: string) => {
      const preventDefault = vi.fn()
      const handler = tab.props.onKeyDown as
        | ((event: { key: string; preventDefault: () => void; currentTarget: unknown }) => void)
        | undefined
      expect(typeof handler).toBe('function')
      handler?.({ key, preventDefault, currentTarget: { closest: () => null } })
      return preventDefault
    }
    const preventRight = keyDown(firstTab, 'ArrowRight')
    expect(preventRight).toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(9)
    const preventLeft = keyDown(firstTab, 'ArrowLeft')
    expect(preventLeft).toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(9)
    const preventHome = keyDown(secondTab, 'Home')
    expect(preventHome).toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(3)
    const preventEnd = keyDown(firstTab, 'End')
    expect(preventEnd).toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(9)
    const preventTab = keyDown(firstTab, 'Tab')
    expect(preventTab).not.toHaveBeenCalled()
  })

  it('renders the explicitly selected second channel content instead of the first', () => {
    const markup = render(
      <ManualPreviewView
        preview={multiDigestPreview()}
        systemTimeZone={SHANGHAI}
        activeChannelId={9}
        onActiveChannelChange={vi.fn()}
      />,
    )

    expect(markup).toContain('Telegram 简短标题')
    expect(markup).not.toContain('Webhook 汇总标题')
    expect(markup).toContain('Telegram 一行')
    expect(markup).toContain('aria-selected="true"')
    expect(markup).toContain('id="manual-preview-tab-9"')
  })

  it('falls back to the first channel with content when active id is stale', () => {
    const preview = multiDigestPreview({
      channels: [
        { ...multiDigestPreview().channels[0], content: null },
        multiDigestPreview().channels[1],
      ],
      skip_reason: 'disabled',
      target_local_date: null,
      domain_count: null,
    })
    const markup = render(
      <ManualPreviewView
        preview={preview}
        systemTimeZone={SHANGHAI}
        activeChannelId={999}
        onActiveChannelChange={vi.fn()}
      />,
    )
    expect(markup).toContain('通知总开关已关闭，当前不会实际发送')
    expect(markup).not.toContain('Telegram 简短标题')
  })
})

describe('ManualPreviewView skip and empty-content states', () => {
  it('explains master-switch-disabled digest skip with no target date or hit count invented', () => {
    const preview = multiDigestPreview({
      target_local_date: null,
      domain_count: null,
      skip_reason: 'disabled',
      channels: multiDigestPreview().channels.map((channel) => ({
        ...channel,
        content: null,
      })),
    })
    const markup = render(
      <ManualPreviewView
        preview={preview}
        systemTimeZone={SHANGHAI}
        activeChannelId={null}
        onActiveChannelChange={vi.fn()}
      />,
    )

    expect(markup).toContain('通知总开关已关闭，当前不会实际发送')
    expect(markup).toContain('不会调用任何渠道')
    expect(markup).toContain('确认后只会记录一条「已跳过」任务日志，不发送任何消息。')
    expect(markup).toContain('通知总开关已关闭，服务端未计算目标日期与命中数。')
    expect(markup).toContain('—')
    expect(markup).toContain('以下渠道在本次确认后不会收到任何消息：')
    expect(markup).toContain('运维 Webhook 渠道名称很长需要换行展示')
    expect(markup).toContain('Telegram 群')
    expect(markup).not.toContain('role="tablist"')
    expect(markup).not.toContain('Webhook 汇总标题')
    expect(markup).not.toContain('发送成功')
  })

  it('explains no-due-domains skip with target date, zero count and no content panel', () => {
    const preview = multiDigestPreview({
      target_local_date: '2026-12-29',
      domain_count: 0,
      skip_reason: 'no_due_domains',
      channels: multiDigestPreview().channels.map((channel) => ({
        ...channel,
        content: null,
      })),
    })
    const markup = render(
      <ManualPreviewView
        preview={preview}
        systemTimeZone={SHANGHAI}
        activeChannelId={null}
        onActiveChannelChange={vi.fn()}
      />,
    )

    expect(markup).toContain('今天没有命中的到期域名，当前不会实际发送')
    expect(markup).toContain('目标当地日期 2026-12-29 没有命中的到期域名。')
    expect(markup).toContain('确认后只会记录一条「无待办」任务日志')
    expect(markup).toContain('<time dateTime="2026-12-29">2026-12-29</time>')
    expect(markup).toContain('0 个')
    expect(markup).toContain('以下渠道在本次确认后不会收到任何消息')
    expect(markup).toContain(
      'Webhook 汇总标题'.length > 0 ? '运维 Webhook 渠道名称很长需要换行展示' : '',
    )
    expect(markup).toContain('Telegram 群')
    expect(markup).not.toContain('Webhook 汇总标题')
    expect(markup).not.toContain('Telegram 简短标题')
  })
})
