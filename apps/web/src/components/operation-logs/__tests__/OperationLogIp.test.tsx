import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { OperationLogIp } from '../OperationLogIp'

interface DeferredCopy {
  promise: Promise<boolean>
  resolve: (value: boolean) => void
}

interface CapturedButtonProps {
  className?: string
  children?: ReactNode
  onClick?: (event: { stopPropagation: () => void }) => void
  'aria-label'?: string
}

/**
 * Node 环境用按调用序号保存的 useState/useRef 替身保留 CopyButton 多次渲染状态，
 * 捕获真实 Button 的点击回调以验证 IP 复制、阻止冒泡与过期结果不误弹提示。
 */
const mocks = vi.hoisted(() => ({
  copyText: vi.fn<(value: string) => Promise<boolean>>(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  button: undefined as CapturedButtonProps | undefined,
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  stateIndex: 0,
  refIndex: 0,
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
    useRef: ((initial: unknown) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index]
    }) as typeof actual.useRef,
    useEffect: (() => {}) as typeof actual.useEffect,
  }
})

vi.mock('@/components/ui/button', () => ({
  Button: (props: CapturedButtonProps) => {
    mocks.button = props
    return (
      <button type="button" aria-label={props['aria-label']} className={props.className}>
        {props.children}
      </button>
    )
  },
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}))

vi.mock('@/lib/clipboard', () => ({ copyText: mocks.copyText }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }))

let pending: DeferredCopy[] = []

function renderIp(ip: string | null, props: { className?: string; copyClassName?: string } = {}) {
  mocks.stateIndex = 0
  mocks.refIndex = 0
  mocks.button = undefined
  return renderToStaticMarkup(<OperationLogIp ip={ip} {...props} />)
}

function clickCopy() {
  const onClick = mocks.button?.onClick
  if (!onClick) throw new Error('复制按钮未渲染')
  const stopPropagation = vi.fn()
  onClick({ stopPropagation })
  return stopPropagation
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  pending = []
  mocks.states.length = 0
  mocks.refs.length = 0
  mocks.button = undefined
  mocks.copyText.mockReset()
  mocks.copyText.mockImplementation(() => {
    let resolve!: (value: boolean) => void
    const promise = new Promise<boolean>((res) => {
      resolve = res
    })
    pending.push({ promise, resolve })
    return promise
  })
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('OperationLogIp', () => {
  it('renders a dash without a copy button when the IP is missing', () => {
    const markup = renderIp(null)

    expect(markup).toMatch(/<span class="[^"]*">—<\/span>/)
    expect(markup).not.toContain('<button')
    expect(mocks.button).toBeUndefined()
  })

  it('shows the full IPv6 address with a copy button named after it', () => {
    const ip = '2001:db8:85a3::8a2e:370:7334'
    const markup = renderIp(ip, {
      className: 'justify-end',
      copyClassName: 'group-hover/row:opacity-100',
    })

    expect(markup).toContain(`title="${ip}"`)
    expect(markup).toContain(`>${ip}</span>`)
    expect(markup).toContain('break-all')
    expect(markup).toContain('wrap-anywhere')
    expect(markup).toContain('font-mono')
    expect(markup).toContain('justify-end')
    expect(mocks.button?.['aria-label']).toBe(`复制 IP 地址 ${ip}`)
    expect(mocks.button?.className).toContain('group-hover/row:opacity-100')
    expect(markup).toContain('data-testid="tooltip-content">复制 IP 地址</div>')
  })

  it('copies the complete address, stops propagation and keeps the copy controls visible', async () => {
    const ip = '2001:db8:85a3::8a2e:370:7334'
    renderIp(ip)

    const stopPropagation = clickCopy()
    expect(stopPropagation).toHaveBeenCalledTimes(1)
    expect(mocks.copyText).toHaveBeenCalledWith(ip)

    pending[0]!.resolve(true)
    await flushMicrotasks()

    const success = renderIp(ip)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已复制 IP 地址', { duration: 4000 })
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(success).toContain('data-testid="tooltip-content">已复制</div>')
    expect(mocks.button?.className).not.toContain('opacity-0')
  })

  it('never toasts a stale IP copy after a newer request settles', async () => {
    const ip = '2408:8456:8a3c:9f10:1c2d:3e4f:5a6b:7c8d'
    renderIp(ip)

    clickCopy()
    clickCopy()
    expect(pending).toHaveLength(2)

    // 最新一次成功先结算。
    pending[1]!.resolve(true)
    await flushMicrotasks()
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已复制 IP 地址', { duration: 4000 })

    // 较旧的请求迟到失败：不弹失败提示，也不覆盖最新反馈。
    pending[0]!.resolve(false)
    await flushMicrotasks()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    expect(renderIp(ip)).toContain('data-testid="tooltip-content">已复制</div>')

    await vi.advanceTimersByTimeAsync(1500)
    expect(vi.getTimerCount()).toBe(0)
  })
})
