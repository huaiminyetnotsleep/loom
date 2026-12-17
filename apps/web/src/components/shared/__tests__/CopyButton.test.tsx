import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { CopyButton } from '../CopyButton'

// Radix 的 Tooltip 在 renderToStaticMarkup 下只渲染触发器；这里用透传替身
// 验证悬停文案等属性传递。
vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children?: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}))

describe('CopyButton', () => {
  it('renders the copy icon button with the accessible name and default tooltip', () => {
    const markup = renderToStaticMarkup(
      <CopyButton value="example.com" label="复制域名 example.com" copiedMessage="已复制域名" />,
    )

    expect(markup).toContain('aria-label="复制域名 example.com"')
    expect(markup).toContain('data-slot="button"')
    expect(markup).toContain('<svg')
    expect(markup).toContain('data-testid="tooltip-content"')
    expect(markup).toContain('>复制</div>')
  })

  it('passes a custom tooltip text through', () => {
    const markup = renderToStaticMarkup(
      <CopyButton
        value="example.com"
        label="复制域名 example.com"
        copiedMessage="已复制域名"
        tooltip="复制域名"
      />,
    )

    expect(markup).toContain('>复制域名</div>')
  })
})
