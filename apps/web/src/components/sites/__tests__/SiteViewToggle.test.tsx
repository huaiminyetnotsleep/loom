import { isValidElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SiteViewToggle } from '../SiteViewToggle'
import type { SiteView } from '../site-view'

interface ToggleButtonEvent {
  currentTarget: { focus: () => void }
}

interface ToggleButtonProps {
  'aria-label'?: string
  onClick?: (event: ToggleButtonEvent) => void
  children?: ReactNode
}

function findButton(node: ReactNode, label: string): ReactElement<ToggleButtonProps> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, label)
      if (found) return found
    }
    return undefined
  }
  if (!isValidElement<ToggleButtonProps>(node)) return undefined
  if (node.props['aria-label'] === label) return node
  return findButton(node.props.children, label)
}

function renderToggle(view: SiteView) {
  return renderToStaticMarkup(<SiteViewToggle view={view} onViewChange={vi.fn()} />)
}

function buttonTag(markup: string, label: string): string {
  const tag = markup.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0]
  expect(tag).toBeDefined()
  return tag ?? ''
}

describe('SiteViewToggle', () => {
  it('renders a labelled group with two mutually exclusive pressed buttons', () => {
    const markup = renderToggle('card')

    expect(markup).toContain('role="group"')
    expect(markup).toContain('aria-label="站点视图切换"')
    expect(markup.match(/data-slot="tooltip-trigger"/g)).toHaveLength(2)

    const card = buttonTag(markup, '卡片视图')
    const table = buttonTag(markup, '表格视图')
    expect(card).toContain('type="button"')
    expect(card).toContain('aria-pressed="true"')
    expect(table).toContain('type="button"')
    expect(table).toContain('aria-pressed="false"')
    // 两个按钮都是原生 button、不带 tabindex=-1，Tab/Enter/Space 可操作。
    expect(card).not.toContain('tabindex')
    expect(table).not.toContain('tabindex')
    expect(card).not.toContain('disabled=""')
    expect(table).not.toContain('disabled=""')
    expect(card).not.toContain('aria-disabled')
  })

  it('styles only the active view as pressed', () => {
    const cardMarkup = renderToggle('card')
    const tableMarkup = renderToggle('table')

    expect(buttonTag(cardMarkup, '卡片视图')).toContain('bg-background')
    expect(buttonTag(cardMarkup, '表格视图')).not.toContain('bg-background')
    expect(buttonTag(tableMarkup, '表格视图')).toContain('aria-pressed="true"')
    expect(buttonTag(tableMarkup, '表格视图')).toContain('bg-background')
    expect(buttonTag(tableMarkup, '卡片视图')).toContain('aria-pressed="false"')
  })

  it('renders an icon per option with decorative svg hidden from assistive technology', () => {
    const markup = renderToggle('card')
    const icons = markup.match(/<svg[^>]*aria-hidden="true"[^>]*>/g) ?? []

    expect(icons).toHaveLength(2)
  })

  it('calls onViewChange with the option value when a view button is clicked', () => {
    const onViewChange = vi.fn()
    const tree = SiteViewToggle({ view: 'card', onViewChange })
    const click = (label: string) =>
      findButton(tree, label)?.props.onClick?.({ currentTarget: { focus: vi.fn() } })

    click('表格视图')
    expect(onViewChange).toHaveBeenLastCalledWith('table')

    click('卡片视图')
    expect(onViewChange).toHaveBeenLastCalledWith('card')
  })

  it('calls focus on the activated button before reporting the view change', () => {
    const order: string[] = []
    const tree = SiteViewToggle({
      view: 'card',
      onViewChange: () => order.push('change'),
    })

    findButton(tree, '表格视图')?.props.onClick?.({
      currentTarget: { focus: () => order.push('focus') },
    })

    // 先聚焦仍挂在工具栏上的按钮，再切换视图，列表卸载时焦点不会掉回 body。
    expect(order).toEqual(['focus', 'change'])
  })
})
