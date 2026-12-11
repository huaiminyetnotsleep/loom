import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { nextDisplay, NotesDialog } from '../NotesDialog'

// Radix 的 Portal 在 renderToStaticMarkup 下不渲染内容；这里用透传替身验证属性传递。
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <div data-testid="dialog">{children}</div> : null,
  DialogContent: ({
    children,
  }: {
    children?: ReactNode
    onCloseAutoFocus?: (event: Event) => void
  }) => <div data-testid="dialog-content">{children}</div>,
  DialogHeader: ({ children }: { children?: ReactNode }) => (
    <div data-testid="dialog-header">{children}</div>
  ),
  DialogTitle: ({ className, children }: { className?: string; children?: ReactNode }) => (
    <div data-testid="dialog-title" className={className}>
      {children}
    </div>
  ),
  DialogDescription: ({ className, children }: { className?: string; children?: ReactNode }) => (
    <p data-testid="dialog-description" className={className}>
      {children}
    </p>
  ),
}))

const opened = { title: '备注 · nas.local', description: '查看该站点的完整备注', content: '第一行' }

describe('nextDisplay', () => {
  it('follows the latest props while open', () => {
    const next = nextDisplay(true, { ...opened, content: '第二行' }, opened)
    expect(next).toEqual({ ...opened, content: '第二行' })
  })

  it('keeps the previous display unchanged while open and props are identical', () => {
    expect(nextDisplay(true, opened, opened)).toBe(opened)
  })

  it('keeps the last opened display when closed, even after the caller clears the props', () => {
    const cleared = { title: '备注 · ', description: '查看该站点的完整备注', content: null }
    expect(nextDisplay(false, cleared, opened)).toBe(opened)
  })
})

describe('NotesDialog', () => {
  it('renders title, screen-reader description and wrapped content when open', () => {
    const markup = renderToStaticMarkup(
      <NotesDialog
        open
        onOpenChange={() => {}}
        title="备注 · nas.local"
        description="查看该站点的完整备注"
        content={'第一行\n第二行'}
      />,
    )

    expect(markup).toContain('data-testid="dialog-content"')
    expect(markup).toContain('备注 · nas.local')
    expect(markup).toContain('break-all')
    expect(markup).toContain('查看该站点的完整备注')
    expect(markup).toContain('whitespace-pre-wrap')
    expect(markup).toContain('max-h-[60vh]')
    expect(markup).toContain('第一行')
  })

  it('renders nothing when closed', () => {
    const markup = renderToStaticMarkup(
      <NotesDialog
        open={false}
        onOpenChange={() => {}}
        title="备注 · nas.local"
        description="查看该站点的完整备注"
        content="第一行"
      />,
    )

    expect(markup).toBe('')
  })
})
