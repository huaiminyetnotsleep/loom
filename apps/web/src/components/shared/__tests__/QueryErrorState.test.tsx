import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryErrorState } from '../QueryErrorState'

const mocks = vi.hoisted(() => ({
  buttons: [] as Record<string, unknown>[],
}))

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    mocks.buttons.push({ ...props, children })
    return (
      <button
        type={props.type as 'button' | 'reset' | 'submit' | undefined}
        aria-disabled={props['aria-disabled'] as boolean | undefined}
        aria-busy={props['aria-busy'] as boolean | undefined}
        className={props.className as string | undefined}
        onClick={props.onClick as (() => void) | undefined}
      >
        {children}
      </button>
    )
  },
}))

beforeEach(() => {
  mocks.buttons = []
})

describe('QueryErrorState', () => {
  it('renders the block layout by default with alert semantics, title, description and outline retry', () => {
    const markup = renderToStaticMarkup(
      <QueryErrorState
        title="站点列表加载失败。"
        description="请检查网络后重试。"
        onRetry={vi.fn()}
      />,
    )

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('站点列表加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('min-h-40')
    expect(markup).toContain('flex-col')
    expect(markup).toContain('text-center')
    expect(markup).toContain('size-8')
    expect(markup).toContain('text-muted-foreground/50')
    expect(markup).toContain('重试')
    expect(mocks.buttons).toHaveLength(1)
    expect(mocks.buttons[0]).toMatchObject({ type: 'button', variant: 'outline', size: 'sm' })
    expect(mocks.buttons[0]?.['aria-disabled']).toBeUndefined()
  })

  it('renders the compact bar with soft tint, wrapping text and retry beside it', () => {
    const markup = renderToStaticMarkup(
      <QueryErrorState
        variant="compact"
        title="已有标签加载失败。"
        description="不影响继续填表。"
        onRetry={vi.fn()}
      />,
    )

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('bg-destructive/5')
    expect(markup).toContain('rounded-lg')
    expect(markup).toContain('justify-between')
    expect(markup).toContain('min-w-0')
    expect(markup).toContain('break-words')
    expect(markup).toContain('已有标签加载失败。')
    expect(markup).toContain('不影响继续填表。')
    expect(markup).not.toContain('min-h-40')
    expect(mocks.buttons).toHaveLength(1)
    expect(mocks.buttons[0]).toMatchObject({ type: 'button', variant: 'outline', size: 'sm' })
  })

  it('omits the optional description in both layouts', () => {
    const block = renderToStaticMarkup(
      <QueryErrorState title="站点列表加载失败。" onRetry={vi.fn()} />,
    )
    const compact = renderToStaticMarkup(
      <QueryErrorState variant="compact" title="账号列表加载失败。" onRetry={vi.fn()} />,
    )

    expect(block.match(/<p /g)).toHaveLength(1)
    expect(compact.match(/<p /g)).toHaveLength(1)
  })

  it('appends the caller className to both layouts', () => {
    const block = renderToStaticMarkup(
      <QueryErrorState title="加载失败。" onRetry={vi.fn()} className="custom-error" />,
    )
    const compact = renderToStaticMarkup(
      <QueryErrorState
        variant="compact"
        title="加载失败。"
        onRetry={vi.fn()}
        className="custom-error"
      />,
    )

    expect(block).toContain('custom-error')
    expect(compact).toContain('custom-error')
  })

  it('renders a non-submit button and invokes onRetry', () => {
    const onRetry = vi.fn()
    const markup = renderToStaticMarkup(
      <form>
        <QueryErrorState title="加载失败。" onRetry={onRetry} />
      </form>,
    )

    expect(markup).toMatch(/<button[^>]*type="button"/)
    expect(markup).not.toContain('type="submit"')
    const onClick = mocks.buttons[0]?.onClick as (() => void) | undefined
    expect(typeof onClick).toBe('function')
    onClick?.()
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('intercepts duplicate retries while retrying without disabling focus', () => {
    const onRetry = vi.fn()
    renderToStaticMarkup(
      <QueryErrorState variant="compact" title="加载失败。" onRetry={onRetry} retrying />,
    )

    const button = mocks.buttons[0]
    expect(button?.['aria-disabled']).toBe(true)
    expect(button?.['aria-busy']).toBe(true)
    expect(button).not.toHaveProperty('disabled')
    expect(button?.className).toContain('opacity-50')
    const onClick = button?.onClick as (() => void) | undefined
    onClick?.()
    onClick?.()
    expect(onRetry).not.toHaveBeenCalled()
  })
})
