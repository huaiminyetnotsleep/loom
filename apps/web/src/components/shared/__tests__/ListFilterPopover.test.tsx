import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode, RefObject } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  ListFilterPopover,
  findFirstFocusableControl,
  focusAfterFilterReset,
} from '../ListFilterPopover'
import type { FocusableContainer } from '../ListFilterPopover'

const buttonMocks = vi.hoisted(() => ({ refs: [] as unknown[] }))

vi.mock('@/components/ui/button', async () => {
  const { forwardRef } = await import('react')
  return {
    Button: forwardRef(function MockButton(
      props: Record<string, unknown> & { children?: ReactNode },
      ref,
    ) {
      buttonMocks.refs.push(ref)
      return (
        <button
          type="button"
          aria-label={typeof props['aria-label'] === 'string' ? props['aria-label'] : undefined}
        >
          {props.children}
        </button>
      )
    }),
  }
})

vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode; 'aria-label'?: string }) => (
    <div role="dialog" aria-label={props['aria-label']}>
      {props.children}
    </div>
  ),
}))

describe('ListFilterPopover accessibility and trigger ref', () => {
  it('labels the dialog with its title and forwards the persistent trigger ref', () => {
    buttonMocks.refs = []
    const triggerRef: RefObject<HTMLButtonElement | null> = { current: null }
    const markup = renderToStaticMarkup(
      <ListFilterPopover
        title="筛选与排序"
        activeCount={2}
        onReset={vi.fn()}
        triggerRef={triggerRef}
      >
        <div>字段</div>
      </ListFilterPopover>,
    )

    expect(markup).toContain('role="dialog"')
    expect(markup).toContain('aria-label="筛选与排序"')
    expect(markup).toContain('重置')
    expect(buttonMocks.refs.at(-1)).toBe(triggerRef)
  })

  it('uses the default 筛选 title as both dialog name and trigger label', () => {
    buttonMocks.refs = []
    const markup = renderToStaticMarkup(
      <ListFilterPopover activeCount={0}>
        <div>字段</div>
      </ListFilterPopover>,
    )

    expect(markup).toContain('aria-label="筛选"')
    expect(markup).toContain('role="dialog"')
    expect(markup).not.toContain('重置')
    expect(buttonMocks.refs.at(-1)).toBeDefined()
  })
})

function fakeControl(visible: boolean, connected = true) {
  return {
    isConnected: connected,
    getClientRects: () => (visible ? [{ length: 1 }] : []),
    focus: vi.fn(),
  }
}

function containerWith(controls: ReturnType<typeof fakeControl>[]): FocusableContainer {
  return {
    querySelectorAll: () => controls,
  } as unknown as FocusableContainer
}

describe('focusAfterFilterReset', () => {
  it('focuses the first connected visible control inside the open popover', () => {
    const hidden = fakeControl(false)
    const disconnected = fakeControl(true, false)
    const visible = fakeControl(true)
    const trigger = fakeControl(true)

    const result = focusAfterFilterReset(
      containerWith([hidden, disconnected, visible]),
      trigger as unknown as HTMLElement,
    )

    expect(result).toBe(true)
    expect(visible.focus).toHaveBeenCalledTimes(1)
    expect(trigger.focus).not.toHaveBeenCalled()
  })

  it('falls back to the persistent trigger when the popover is closed or has no usable control', () => {
    const trigger = fakeControl(true)

    expect(focusAfterFilterReset(null, trigger as unknown as HTMLElement)).toBe(true)
    expect(trigger.focus).toHaveBeenCalledTimes(1)

    trigger.focus.mockClear()
    expect(
      focusAfterFilterReset(containerWith([fakeControl(false)]), trigger as unknown as HTMLElement),
    ).toBe(true)
    expect(trigger.focus).toHaveBeenCalledTimes(1)
  })

  it('returns false when neither an in-popover control nor the trigger is available', () => {
    expect(focusAfterFilterReset(null, null)).toBe(false)
  })

  it('returns null when there is no container', () => {
    expect(findFirstFocusableControl(null)).toBeNull()
  })
})
