import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { CopyButton } from '../CopyButton'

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
 * Node 环境没有真实 DOM：用按调用序号保存的 useState/useRef 替身让多次静态渲染
 * 看到同一组件实例的状态（与其它交互测试的 SSR 状态替身一致），并捕获按钮 props
 * 以驱动点击；复制结果用可控 promise 模拟 success / failure / 乱序。
 */
const mocks = vi.hoisted(() => ({
  copyText: vi.fn<(value: string) => Promise<boolean>>(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  button: undefined as CapturedButtonProps | undefined,
  buttons: [] as CapturedButtonProps[],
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
    // 静态渲染不会执行 effect；卸载清理不在此用例覆盖范围内。
    useEffect: (() => {}) as typeof actual.useEffect,
  }
})

vi.mock('@/components/ui/button', () => ({
  Button: (props: CapturedButtonProps) => {
    mocks.button = props
    mocks.buttons.push(props)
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

function renderButton() {
  mocks.stateIndex = 0
  mocks.refIndex = 0
  mocks.buttons = []
  return renderToStaticMarkup(
    <CopyButton value="example.com" label="复制域名 example.com" copiedMessage="已复制域名" />,
  )
}

function renderTwoButtons() {
  mocks.stateIndex = 0
  mocks.refIndex = 0
  mocks.buttons = []
  return renderToStaticMarkup(
    <>
      <CopyButton value="a.example" label="复制 A" copiedMessage="已复制 A" />
      <CopyButton value="b.example" label="复制 B" copiedMessage="已复制 B" />
    </>,
  )
}

function clickButtonByLabel(label: string) {
  const props = mocks.buttons.find((button) => button['aria-label'] === label)
  const onClick = props?.onClick
  if (!onClick) throw new Error(`未找到复制按钮：${label}`)
  onClick({ stopPropagation: vi.fn() })
}

function clickButton() {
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
  mocks.stateIndex = 0
  mocks.refIndex = 0
  mocks.button = undefined
  mocks.buttons = []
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

describe('CopyButton feedback', () => {
  it('clears the check when a second copy fails and resets after the feedback duration', async () => {
    renderButton()
    expect(mocks.button?.className).toContain('text-muted-foreground/45')

    clickButton()
    expect(pending).toHaveLength(1)
    pending[0]!.resolve(true)
    await flushMicrotasks()

    const success = renderButton()
    expect(success).toContain('data-testid="tooltip-content">已复制</div>')
    expect(mocks.button?.className).toContain('text-status-ok')
    expect(vi.getTimerCount()).toBe(1)

    // 对勾尚未复位时再次复制，这次剪贴板拒绝。
    clickButton()
    expect(pending).toHaveLength(2)
    pending[1]!.resolve(false)
    await flushMicrotasks()

    const failure = renderButton()
    expect(failure).not.toContain('已复制')
    expect(failure).toContain('data-testid="tooltip-content">复制</div>')
    expect(mocks.button?.className).not.toContain('text-status-ok')
    expect(mocks.button?.className).toContain('text-muted-foreground/45')
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)

    // 失败反馈同样在 1500ms 后结算完毕，不留下挂起的复位定时器。
    await vi.advanceTimersByTimeAsync(1500)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the newest outcome when earlier copy responses arrive late', async () => {
    renderButton()

    clickButton()
    clickButton()
    expect(pending).toHaveLength(2)

    // 后一次复制先成功，反馈显示对勾。
    pending[1]!.resolve(true)
    await flushMicrotasks()
    expect(renderButton()).toContain('data-testid="tooltip-content">已复制</div>')
    expect(mocks.button?.className).toContain('text-status-ok')

    // 前一次迟到的失败结果不应覆盖最新反馈。
    pending[0]!.resolve(false)
    await flushMicrotasks()
    expect(renderButton()).toContain('data-testid="tooltip-content">已复制</div>')
    expect(mocks.button?.className).toContain('text-status-ok')

    await vi.advanceTimersByTimeAsync(1500)
    expect(renderButton()).not.toContain('已复制')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not toast a stale success after the newer copy has failed', async () => {
    renderButton()

    clickButton()
    clickButton()
    expect(pending).toHaveLength(2)

    // 较新的请求先失败：照常弹一次失败提示并显示失败状态。
    pending[1]!.resolve(false)
    await flushMicrotasks()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
    expect(mocks.toastSuccess).not.toHaveBeenCalled()

    // 较早的请求迟到且成功：不应再弹成功提示，也不改变按钮反馈。
    pending[0]!.resolve(true)
    await flushMicrotasks()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    const markup = renderButton()
    expect(markup).not.toContain('已复制')
    expect(mocks.button?.className).not.toContain('text-status-ok')
  })

  it('does not toast a stale failure after the newer copy has succeeded', async () => {
    renderButton()

    clickButton()
    clickButton()
    expect(pending).toHaveLength(2)

    // 较新的请求先成功：照常弹一次成功提示并显示对勾。
    pending[1]!.resolve(true)
    await flushMicrotasks()
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已复制域名', { duration: 4000 })
    expect(mocks.toastError).not.toHaveBeenCalled()

    // 较早的请求迟到且失败：不应再弹失败提示，也不改变按钮反馈。
    pending[0]!.resolve(false)
    await flushMicrotasks()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    const markup = renderButton()
    expect(markup).toContain('data-testid="tooltip-content">已复制</div>')
    expect(mocks.button?.className).toContain('text-status-ok')
  })

  it('toasts only the newest copy when an earlier request settles first', async () => {
    renderButton()

    clickButton()
    clickButton()
    expect(pending).toHaveLength(2)

    // 过期请求先结算：既不改按钮反馈，也不弹提示，更不安排复位定时器。
    pending[0]!.resolve(true)
    await flushMicrotasks()
    expect(vi.getTimerCount()).toBe(0)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(renderButton()).not.toContain('已复制')

    // 最新请求随后失败：照常弹一次失败提示并进入失败状态。
    pending[1]!.resolve(false)
    await flushMicrotasks()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(renderButton()).not.toContain('已复制')
  })

  it('keeps copy feedback and toasts independent between buttons', async () => {
    renderTwoButtons()

    clickButtonByLabel('复制 A')
    clickButtonByLabel('复制 B')
    expect(pending).toHaveLength(2)

    // 两个按钮各自独立：B 弹成功提示，A 弹失败提示，互不影响。
    pending[1]!.resolve(true)
    await flushMicrotasks()
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已复制 B', { duration: 4000 })

    pending[0]!.resolve(false)
    await flushMicrotasks()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledWith('复制失败', {
      description: '剪贴板不可用，请重试',
      duration: 6000,
    })
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)

    renderTwoButtons()
    const buttonA = mocks.buttons.find((button) => button['aria-label'] === '复制 A')
    const buttonB = mocks.buttons.find((button) => button['aria-label'] === '复制 B')
    expect(buttonA?.className).not.toContain('text-status-ok')
    expect(buttonB?.className).toContain('text-status-ok')
  })

  it('keeps the check for the full 1500ms and then resets to the copy icon', async () => {
    renderButton()

    clickButton()
    pending[0]!.resolve(true)
    await flushMicrotasks()
    expect(renderButton()).toContain('已复制')

    await vi.advanceTimersByTimeAsync(1499)
    expect(renderButton()).toContain('已复制')

    await vi.advanceTimersByTimeAsync(1)
    const reset = renderButton()
    expect(reset).not.toContain('已复制')
    expect(reset).toContain('data-testid="tooltip-content">复制</div>')
    expect(mocks.button?.className).not.toContain('text-status-ok')
  })
})
