import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { ManualChannelPicker } from '../ManualChannelPicker'

const mocks = vi.hoisted(() => ({
  checkboxes: new Map<string, Record<string, unknown>>(),
  buttons: new Map<string, Record<string, unknown>>(),
  errorProps: undefined as
    | {
        title: string
        description?: string
        onRetry?: () => void
        retrying?: boolean
        variant?: string
      }
    | undefined,
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: NonNullable<typeof mocks.errorProps>) => {
    mocks.errorProps = props
    return (
      <div data-stub="query-error-state" data-variant={props.variant}>
        <span>{props.title}</span>
        <span>{props.description}</span>
        <button type="button" onClick={props.onRetry}>
          重试
        </button>
      </div>
    )
  },
}))

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-runtime')>()
  const capture = (props: unknown) => {
    if (typeof props !== 'object' || props === null) return
    const record = props as Record<string, unknown>
    if (
      typeof record.id === 'string' &&
      record.id.startsWith('manual-channel-') &&
      typeof record.onCheckedChange === 'function'
    ) {
      mocks.checkboxes.set(record.id, record)
    }
    if (
      typeof record.onClick === 'function' &&
      typeof record.children === 'string' &&
      (record.children === '全选已启用' || record.children === '清空选择')
    ) {
      mocks.buttons.set(record.children, record)
    }
  }
  return {
    ...actual,
    jsx: (...args: Parameters<typeof actual.jsx>) => {
      capture(args[1])
      return actual.jsx(...args)
    },
    jsxs: (...args: Parameters<typeof actual.jsxs>) => {
      capture(args[1])
      return actual.jsxs(...args)
    },
  }
})

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      const props = args[1]
      if (typeof props === 'object' && props !== null) {
        const record = props as Record<string, unknown>
        if (
          typeof record.id === 'string' &&
          record.id.startsWith('manual-channel-') &&
          typeof record.onCheckedChange === 'function'
        ) {
          mocks.checkboxes.set(record.id, record)
        }
        if (
          typeof record.onClick === 'function' &&
          typeof record.children === 'string' &&
          (record.children === '全选已启用' || record.children === '清空选择')
        ) {
          mocks.buttons.set(record.children, record)
        }
      }
      return actual.jsxDEV(...args)
    },
  }
})

function makeChannel(overrides: Partial<NotificationChannelDto> = {}): NotificationChannelDto {
  return {
    id: 1,
    type: 'webhook',
    name: '运维 Webhook',
    enabled: true,
    hint: 'https://hooks.example.com/••••',
    lastDelivery: null,
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
    ...overrides,
  }
}

const channels = [
  makeChannel({ id: 4, type: 'telegram', name: 'Telegram 群' }),
  makeChannel({ id: 2, type: 'discord', name: '已停用渠道', enabled: false }),
  makeChannel({ id: 1, name: '运维 Webhook', hint: '****abcd' }),
]

function renderPicker(overrides: Partial<Parameters<typeof ManualChannelPicker>[0]> = {}) {
  mocks.checkboxes = new Map()
  mocks.buttons = new Map()
  mocks.errorProps = undefined
  return renderToStaticMarkup(
    <ManualChannelPicker
      channels={channels}
      loading={false}
      failed={false}
      retrying={false}
      onRetry={vi.fn()}
      selectedIds={[]}
      onChange={vi.fn()}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  mocks.checkboxes = new Map()
  mocks.buttons = new Map()
  mocks.errorProps = undefined
})

describe('ManualChannelPicker states', () => {
  it('shows loading skeleton without channel rows or action buttons', () => {
    const markup = renderPicker({ loading: true })
    expect(markup).toContain('正在加载通知渠道')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).not.toContain('全选已启用')
    expect(markup).not.toContain('manual-channel-1')
    expect(mocks.checkboxes.size).toBe(0)
  })

  it('renders a compact retryable channel load error', () => {
    const onRetry = vi.fn()
    const markup = renderPicker({ failed: true, retrying: true, onRetry })
    expect(markup).toContain('通知渠道加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(mocks.errorProps).toMatchObject({
      title: '通知渠道加载失败。',
      description: '请检查网络后重试。',
      retrying: true,
      variant: 'compact',
      onRetry,
    })
    mocks.errorProps?.onRetry?.()
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(mocks.checkboxes.size).toBe(0)
  })

  it('explains when there are no channels at all', () => {
    const markup = renderPicker({ channels: [] })
    expect(markup).toContain('还没有通知渠道')
    expect(markup).toContain('请先到通知设置中创建渠道')
    expect(markup).not.toContain('全选已启用')
    expect(mocks.checkboxes.size).toBe(0)
  })

  it('explains when all channels are disabled and prevents select-all', () => {
    const onChange = vi.fn()
    const markup = renderPicker({
      channels: [channels[1]],
      onChange,
    })
    expect(markup).toContain('没有已启用的通知渠道')
    expect(markup).toContain('已停用')
    expect(markup).toContain('凭据摘要')
    expect(mocks.checkboxes.get('manual-channel-2')?.disabled).toBe(true)
    const selectAll = mocks.buttons.get('全选已启用')
    expect(selectAll?.['aria-disabled']).toBe(true)
    ;(selectAll?.onClick as (() => void) | undefined)?.()
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('ManualChannelPicker explicit selection', () => {
  it('renders enabled and disabled rows with distinguishable type, name and credential hint', () => {
    const markup = renderPicker({ selectedIds: [1] })
    expect(markup).toContain('已选 1 个 · 可用 2 个')
    expect(markup).toContain('Webhook')
    expect(markup).toContain('Telegram')
    expect(markup).toContain('Discord')
    expect(markup).toContain('运维 Webhook')
    expect(markup).toContain('#1')
    expect(markup).toContain('凭据摘要 ****abcd')
    expect(markup).toContain('已停用的渠道不可选择')
    expect(markup).toContain('不会自动选入')
    expect(markup).toContain('manual-channel-1')
    expect(markup).toContain('for="manual-channel-1"')
    expect(markup).toContain('wrap-anywhere')
    expect(mocks.checkboxes.get('manual-channel-1')?.checked).toBe(true)
    expect(mocks.checkboxes.get('manual-channel-4')?.checked).toBe(false)
    expect(mocks.checkboxes.get('manual-channel-2')?.disabled).toBe(true)
  })

  it('selects single channels, toggles removals and never selects disabled channels', () => {
    const onChange = vi.fn()
    renderPicker({ selectedIds: [4], onChange })

    ;(mocks.checkboxes.get('manual-channel-1')?.onCheckedChange as (value: boolean) => void)(true)
    expect(onChange).toHaveBeenLastCalledWith([1, 4])

    ;(mocks.checkboxes.get('manual-channel-4')?.onCheckedChange as (value: boolean) => void)(false)
    expect(onChange).toHaveBeenLastCalledWith([])

    onChange.mockClear()
    ;(mocks.checkboxes.get('manual-channel-2')?.onCheckedChange as (value: boolean) => void)(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('supports select-all-enabled and clear with aria-disabled guards', () => {
    const onChange = vi.fn()
    renderPicker({ selectedIds: [1], onChange })
    const selectAll = mocks.buttons.get('全选已启用')
    const clear = mocks.buttons.get('清空选择')
    expect(selectAll?.['aria-disabled']).toBeFalsy()
    expect(clear?.['aria-disabled']).toBeFalsy()
    ;(selectAll?.onClick as () => void)()
    expect(onChange).toHaveBeenLastCalledWith([1, 4])
    ;(clear?.onClick as () => void)()
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('disables select-all when every enabled channel is already selected and clear when empty', () => {
    const onChange = vi.fn()
    renderPicker({ selectedIds: [1, 4], onChange })
    const selectAll = mocks.buttons.get('全选已启用')
    expect(selectAll?.['aria-disabled']).toBe(true)
    ;(selectAll?.onClick as () => void)()
    expect(onChange).not.toHaveBeenCalled()

    renderPicker({ selectedIds: [], onChange })
    const clear = mocks.buttons.get('清空选择')
    expect(clear?.['aria-disabled']).toBe(true)
    ;(clear?.onClick as () => void)()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('uses aria-disabled and real interception while an execution is in flight', () => {
    const onChange = vi.fn()
    const markup = renderPicker({ selectedIds: [1], onChange, disabled: true })
    expect(markup).toContain('aria-busy="true"')
    expect(mocks.checkboxes.get('manual-channel-1')?.disabled).toBe(false)
    expect(mocks.checkboxes.get('manual-channel-1')?.['aria-disabled']).toBe(true)
    ;(mocks.checkboxes.get('manual-channel-1')?.onCheckedChange as (value: boolean) => void)(false)
    ;(mocks.checkboxes.get('manual-channel-4')?.onCheckedChange as (value: boolean) => void)(true)
    expect(onChange).not.toHaveBeenCalled()

    const selectAll = mocks.buttons.get('全选已启用')
    const clear = mocks.buttons.get('清空选择')
    expect(selectAll?.['aria-disabled']).toBe(true)
    expect(clear?.['aria-disabled']).toBe(true)
    ;(selectAll?.onClick as () => void)()
    ;(clear?.onClick as () => void)()
    expect(onChange).not.toHaveBeenCalled()
  })
})
