import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MouseEvent, ReactElement, ReactNode } from 'react'
import { ClickableCardBody } from '../ClickableCardBody'

interface ClickableTreeProps {
  onClick?: (event: { currentTarget: HTMLElement }) => void
}

function treeProps(element: ReactElement): ClickableTreeProps {
  return element.props as ClickableTreeProps
}

function findTriggerButton(children: ReactNode): ReactElement<{
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
}> {
  const nodes = Array.isArray(children) ? children : [children]
  for (const node of nodes) {
    if (
      node !== null &&
      typeof node === 'object' &&
      'type' in node &&
      (node as ReactElement<Record<string, unknown>>).type === 'button' &&
      'props' in node &&
      (node as ReactElement<Record<string, unknown>>).props['data-dialog-opener'] !== undefined
    ) {
      return node as ReactElement<{
        onClick?: (event: MouseEvent<HTMLButtonElement>) => void
      }>
    }
  }
  throw new Error('未找到详情按钮')
}

describe('ClickableCardBody', () => {
  it('keeps the whole body clickable and adds a separate named detail button when onView is given', () => {
    const markup = renderToStaticMarkup(
      <ClickableCardBody onView={vi.fn()} label="查看 example.com 详情">
        <span>主体内容</span>
        <button type="button">开关</button>
      </ClickableCardBody>,
    )

    // 整块主体保留点击样式与鼠标手型，不再把主体做成 role=button / tabIndex 的大按钮。
    expect(markup).toContain('min-w-0 px-4 pt-3.5 pb-3 outline-none')
    expect(markup).toContain('relative cursor-pointer')
    expect(markup).toContain('hover:bg-muted/30')
    expect(markup).toContain('active:bg-muted/50')
    expect(markup).not.toContain('role="button"')
    expect(markup).not.toContain('tabindex="0"')
    // 详情入口是独立、有名称的真实按钮；空触发器不包裹内容，开关等控件与它是分开的兄弟节点。
    expect(markup).toContain(
      '<button type="button" data-dialog-opener="" aria-label="查看 example.com 详情"',
    )
    const trigger = markup.match(/<button type="button" data-dialog-opener[^>]*><\/button>/)?.[0]
    expect(trigger).toBeDefined()
    expect(markup).toContain('主体内容')
    expect(markup).toContain('<button type="button">开关</button>')
    expect(markup.indexOf(trigger ?? '')).toBeLessThan(markup.indexOf('主体内容'))
  })

  it('wires body clicks and the trigger button to onView with the element they were clicked on', () => {
    const onView = vi.fn()
    const body = {} as HTMLElement
    const trigger = {} as HTMLElement
    // 测试环境没有 DOM：直接调用组件函数拿到的元素树验证事件接线，不依赖真实浏览器。
    const tree = ClickableCardBody({
      onView,
      label: '查看 example.com 详情',
      children: null,
    }) as ReactElement<ClickableTreeProps & { children?: ReactNode }>
    const props = treeProps(tree)
    const wrapper = { currentTarget: body } as unknown as { currentTarget: HTMLElement }
    props.onClick?.(wrapper)
    expect(onView).toHaveBeenCalledWith(wrapper.currentTarget)

    const triggerElement = findTriggerButton(tree.props.children)
    const stopPropagation = vi.fn()
    const triggerEvent = {
      stopPropagation,
      currentTarget: trigger,
    } as unknown as MouseEvent<HTMLButtonElement>
    triggerElement.props.onClick?.(triggerEvent)
    expect(stopPropagation).toHaveBeenCalledTimes(1)
    expect(onView).toHaveBeenLastCalledWith(trigger)
    expect(onView).toHaveBeenCalledTimes(2)
  })

  it('renders a plain block without button semantics or a trigger when onView is missing', () => {
    const markup = renderToStaticMarkup(
      <ClickableCardBody label="查看 example.com 详情">
        <span>主体内容</span>
      </ClickableCardBody>,
    )

    expect(markup).not.toContain('role="button"')
    expect(markup).not.toContain('tabindex')
    expect(markup).not.toContain('aria-label')
    expect(markup).not.toContain('cursor-pointer')
    expect(markup).not.toContain('data-dialog-opener')
    expect(markup).toContain('min-w-0 px-4 pt-3.5 pb-3 outline-none')
    expect(markup).toContain('主体内容')
  })
})
