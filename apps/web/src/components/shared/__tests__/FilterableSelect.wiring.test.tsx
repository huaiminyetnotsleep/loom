import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { FilterableSelect } from '../FilterableSelect'
import type { FilterableSelectProps } from '../FilterableSelect'

// 浮层内容挂在 Portal 里，静态渲染出不来；这里用替身捕获 ui/command 与
// ui/popover 收到的 props，断言 FilterableSelect 的接线（可读名称、宽度下限）。
const mocks = vi.hoisted(() => ({
  /** ui/command 与 ui/popover 各替身按渲染顺序记录的 props。 */
  command: [] as Record<string, unknown>[],
  commandList: [] as Record<string, unknown>[],
  commandItem: [] as Record<string, unknown>[],
  popover: [] as Record<string, unknown>[],
  popoverContent: [] as Record<string, unknown>[],
}))

vi.mock('@/components/ui/command', () => ({
  Command: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.command.push(props)
    return <div>{props.children}</div>
  },
  CommandInput: () => <input />,
  CommandList: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.commandList.push(props)
    return <div>{props.children}</div>
  },
  CommandEmpty: () => null,
  CommandItem: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.commandItem.push(props)
    return <div>{props.children}</div>
  },
}))

vi.mock('@/components/ui/popover', () => ({
  Popover: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.popover.push(props)
    return <div>{props.children}</div>
  },
  PopoverTrigger: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverContent: (props: Record<string, unknown> & { children?: ReactNode }) => {
    mocks.popoverContent.push(props)
    return <div>{props.children}</div>
  },
}))

const baseProps: Pick<
  FilterableSelectProps,
  'options' | 'value' | 'onValueChange' | 'placeholder' | 'ariaLabel'
> = {
  options: [{ value: '11', label: 'GitHub' }],
  value: null,
  onValueChange: () => {},
  placeholder: '全部',
  ariaLabel: '标签筛选',
}

/** 清空捕获记录后静态渲染一次，后续断言都指向这次渲染。 */
function renderFilterableSelect(contentClassName?: string) {
  mocks.command.length = 0
  mocks.commandList.length = 0
  mocks.commandItem.length = 0
  mocks.popover.length = 0
  mocks.popoverContent.length = 0
  renderToStaticMarkup(<FilterableSelect {...baseProps} contentClassName={contentClassName} />)
}

describe('FilterableSelect wiring', () => {
  it('passes ariaLabel to the command root and the list as the accessible names', () => {
    renderFilterableSelect()

    expect(mocks.command[0]).toMatchObject({ label: '标签筛选' })
    expect(mocks.commandList[0]).toMatchObject({ label: '标签筛选' })
  })

  it('keeps the width floors split across the content and the inner command', () => {
    renderFilterableSelect('sm:max-w-80')

    const contentClassName = String(mocks.popoverContent[0]?.className ?? '')
    // 浮层本体保底 8rem（旧 SelectContent 的兜底），调用方的上限照常合并。
    expect(contentClassName).toContain('min-w-32')
    expect(contentClassName).toContain('max-w-[calc(100vw-2rem)]')
    expect(contentClassName).toContain('sm:max-w-80')
    // 「至少与触发器同宽」的下限在内层 Command 上：两个 min-w 写在同一元素
    // 会被 cn 合并掉一个，放两层才同时生效。
    expect(String(mocks.command[0]?.className)).toContain('min-w-(--radix-popover-trigger-width)')
  })

  it('uses provided filterOptions without changing the default caller filtering', () => {
    const options = [
      { value: '11', label: 'GitHub' },
      { value: '4', label: 'Vercel' },
    ]
    mocks.commandItem.length = 0
    renderToStaticMarkup(
      <FilterableSelect
        {...baseProps}
        options={options}
        filterOptions={(all) => all.filter((option) => option.value === '4')}
      />,
    )
    expect(mocks.commandItem.map((item) => item.value)).toEqual(['4'])

    mocks.commandItem.length = 0
    renderToStaticMarkup(<FilterableSelect {...baseProps} options={options} />)
    expect(mocks.commandItem.map((item) => item.value)).toEqual(['11', '4'])
  })

  it('blocks opening and selecting while aria-disabled, without notifying callers', () => {
    const onOpenChange = vi.fn()
    const onValueChange = vi.fn()
    mocks.popover.length = 0
    mocks.commandItem.length = 0
    renderToStaticMarkup(
      <FilterableSelect
        {...baseProps}
        onValueChange={onValueChange}
        onOpenChange={onOpenChange}
        ariaDisabled
      />,
    )

    const popover = mocks.popover[0] as { onOpenChange?: (open: boolean) => void } | undefined
    expect(typeof popover?.onOpenChange).toBe('function')
    popover?.onOpenChange?.(true)
    expect(onOpenChange).not.toHaveBeenCalled()

    const item = mocks.commandItem[0] as { onSelect?: () => void } | undefined
    expect(typeof item?.onSelect).toBe('function')
    item?.onSelect?.()
    expect(onValueChange).not.toHaveBeenCalled()
  })
})
