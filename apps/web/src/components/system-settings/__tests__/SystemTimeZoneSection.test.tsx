import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SystemTimeZoneSectionContent } from '../SystemTimeZoneSection'
import type { SystemTimeZoneSectionContentProps } from '../SystemTimeZoneSection'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'

const baseProps: SystemTimeZoneSectionContentProps = {
  status: 'ready',
  timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
  errorKind: null,
  refreshErrorKind: null,
  draft: null,
  retrying: false,
  onRetry: vi.fn(),
  saving: false,
  saveError: null,
  savedNotice: false,
  onValueChange: vi.fn(),
  onSubmit: vi.fn(),
}

function render(overrides: Partial<SystemTimeZoneSectionContentProps> = {}) {
  return renderToStaticMarkup(<SystemTimeZoneSectionContent {...baseProps} {...overrides} />)
}

function buttonByType(markup: string, type: string): string {
  return markup.match(new RegExp(`<button[^>]*type="${type}"[^>]*>`))?.[0] ?? ''
}

afterEach(() => {
  vi.useRealTimers()
})

describe('SystemTimeZoneSectionContent', () => {
  it('renders a loading skeleton with status semantics', () => {
    const markup = render({ status: 'loading', timeZone: null })
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('保存设置')
  })

  it('renders the unavailable error with retry and without showing any fallback time', () => {
    const markup = render({
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
    })
    expect(markup).toContain('系统时区暂时无法读取')
    expect(markup).toContain('重试')
    expect(markup).toContain('role="alert"')
    expect(markup).not.toContain('协调世界时')
    expect(markup).not.toContain('保存设置')
  })

  it('repairs a corrupted setting from no known value and allows saving a new selection', () => {
    const initial = render({ status: 'error', timeZone: null, errorKind: 'corrupted' })
    expect(initial).toContain('系统时区设置已损坏')
    expect(initial).toContain('请选择时区')
    expect(initial).toContain('选择时区后显示时间预览')
    expect(buttonByType(initial, 'submit')).toContain('aria-disabled="true"')
    expect(initial).not.toContain('UTC+0')

    const selected = render({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      draft: 'Asia/Tokyo',
    })
    expect(selected).toContain('预览（保存后生效）')
    expect(selected).toContain('Asia/Tokyo')
    expect(selected).toContain('UTC+9')
    expect(buttonByType(selected, 'submit')).not.toContain('aria-disabled')
    expect(buttonByType(selected, 'submit')).not.toContain('disabled=""')
  })

  it('shows a legacy fixed offset including UTC+0 and requires an explicit region selection', () => {
    const zero = render({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 0 },
    })
    expect(zero).toContain('UTC+0')
    expect(zero).toContain('旧版固定偏移')
    expect(zero).toContain('请选择地区时区')
    expect(zero).not.toContain('上海')
    expect(buttonByType(zero, 'submit')).toContain('aria-disabled="true"')
    expect(buttonByType(zero, 'submit')).not.toContain('disabled=""')

    const plusEight = render({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 480 },
    })
    expect(plusEight).toContain('UTC+8')
    expect(plusEight).toContain('请选择地区时区')
    expect(plusEight).toMatch(/<button[^>]*data-placeholder=""/)
  })

  it('lets a legacy fixed-offset user preview a draft before saving', () => {
    const markup = render({
      timeZone: { kind: 'fixed-offset', offsetMinutes: 480 },
      draft: 'Asia/Shanghai',
    })
    expect(markup).toContain('预览（保存后生效）')
    expect(markup).toContain('Asia/Shanghai')
    expect(markup).toContain('上海')
    expect(markup).toContain('UTC+8')
    expect(buttonByType(markup, 'submit')).not.toContain('aria-disabled')
  })

  it('does not pretend an unsupported saved zone is another time zone', () => {
    const saved: EffectiveTimeZone = { kind: 'iana', name: 'Mars/Olympus' }
    const markup = render({ timeZone: saved })
    expect(markup).toContain('无法识别已保存的时区')
    expect(markup).toContain('Mars/Olympus')
    expect(markup).toContain('无法显示时间')
    expect(markup).toContain('请选择有效时区')
    expect(markup).not.toContain('协调世界时')
    expect(buttonByType(markup, 'submit')).toContain('aria-disabled="true"')

    const repaired = render({ timeZone: saved, draft: 'UTC' })
    expect(repaired).toContain('预览（保存后生效）')
    expect(repaired).toContain('UTC（协调世界时）')
    expect(buttonByType(repaired, 'submit')).not.toContain('aria-disabled')
  })

  it('shows the saved IANA zone selected with live preview description', () => {
    const markup = render()
    expect(markup).toContain('上海')
    expect(markup).toContain('Asia/Shanghai')
    expect(markup).toContain('UTC+8')
    expect(markup).not.toContain('预览（保存后生效）')
    expect(markup).toContain('aria-describedby="system-time-zone-note"')
    expect(markup).toContain('所有登录用户共享此设置')
    expect(buttonByType(markup, 'submit')).toContain('aria-disabled="true"')
  })

  it('keeps accessible non-native disabled states while saving and shows status text', () => {
    const markup = render({ draft: 'Asia/Tokyo', saving: true })
    const submit = buttonByType(markup, 'submit')
    expect(submit).toContain('aria-disabled="true"')
    expect(submit).not.toContain('disabled=""')
    expect(markup).toContain('保存中…')
    const trigger = markup.match(/<button[^>]*aria-label="系统时区"[^>]*>/)?.[0] ?? ''
    expect(trigger).toContain('aria-disabled="true"')
    expect(trigger).not.toContain('disabled=""')
  })

  it('shows a save failure without losing the selected draft and shows success status separately', () => {
    const failed = render({ draft: 'Asia/Tokyo', saveError: '网络错误，时区未保存，请重试。' })
    expect(failed).toContain('role="alert"')
    expect(failed).toContain('网络错误，时区未保存，请重试。')
    expect(failed).toContain('Asia/Tokyo')
    expect(failed).toContain('预览（保存后生效）')

    const saved = render({ savedNotice: true })
    expect(saved).toContain('系统时区已保存')
    expect(saved).toContain('aria-live="polite"')
  })

  it('keeps the last synced time zone but clearly marks a failed background refresh with retry', () => {
    const synced = render({
      refreshErrorKind: 'network',
      savedNotice: true,
    })
    expect(synced).toContain('上海')
    expect(synced).toContain('Asia/Shanghai')
    expect(synced).toContain('未能刷新系统时区')
    expect(synced).toContain('当前显示上次同步的设置')
    expect(synced).toContain('重试')
    // 未刷新时不能同时声称刚保存成功。
    expect(synced).not.toContain('系统时区已保存')

    const markup = render({
      refreshErrorKind: 'network',
      savedNotice: true,
      draft: 'Asia/Tokyo',
    })
    // 草稿仍保留并预览。
    expect(markup).toContain('Asia/Tokyo')
    expect(markup).toContain('预览（保存后生效）')
    expect(markup).toContain('未能刷新系统时区')
    expect(markup).not.toContain('系统时区已保存')

    const retrying = render({
      refreshErrorKind: 'timeout',
      retrying: true,
    })
    expect(retrying).toContain('刷新系统时区超时')
    expect(retrying).toContain('aria-disabled="true"')
    expect(retrying).toContain('aria-busy="true"')
  })

  it('keeps the repair form and unavailable retry visible while retrying a failed read', () => {
    const repair = render({
      status: 'error',
      timeZone: null,
      errorKind: 'corrupted',
      draft: 'Asia/Tokyo',
      retrying: true,
    })
    expect(repair).toContain('系统时区设置已损坏')
    expect(repair).toContain('Asia/Tokyo')
    expect(repair).toContain('预览（保存后生效）')
    expect(repair).not.toContain('加载中…')

    const unavailable = render({
      status: 'error',
      timeZone: null,
      errorKind: 'unavailable',
      retrying: true,
    })
    expect(unavailable).toContain('系统时区暂时无法读取')
    expect(unavailable).toContain('重试')
    expect(unavailable).toContain('aria-disabled="true"')
    expect(unavailable).not.toContain('加载中…')
  })
})
