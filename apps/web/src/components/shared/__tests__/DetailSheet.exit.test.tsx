import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DetailSheet } from '../DetailSheet'

interface ClickGuardEvent {
  preventDefault: () => void
  stopPropagation: () => void
}

type ClickGuard = (event: ClickGuardEvent) => void

const captured = vi.hoisted(() => ({
  onClickCapture: undefined as ClickGuard | undefined,
}))

// 退出动画期间 Radix Presence 在 open=false 时仍保留 SheetContent 挂载；替身同样始终渲染，
// 验证共享壳不按 open 清空插槽，标题、正文与底栏在退出帧仍有内容。
vi.mock('@/components/ui/sheet', () => {
  const Pass = ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  )
  // 真实 SheetContent 会把透传的 props 展开到 Radix 面板元素上；替身同样透传 inert，
  // 并把收到的事件处理器交给用例直接调用。
  const SheetContent = ({
    children,
    className,
    inert,
    onClickCapture,
  }: {
    children?: ReactNode
    className?: string
    inert?: boolean
    onClickCapture?: ClickGuard
  }) => {
    captured.onClickCapture = onClickCapture
    return (
      <div data-stub="sheet-content" className={className} inert={inert}>
        {children}
      </div>
    )
  }
  return {
    Sheet: Pass,
    SheetContent,
    SheetFooter: Pass,
  }
})

function captureClickGuard(open: boolean): ClickGuard {
  captured.onClickCapture = undefined
  renderToStaticMarkup(<DetailSheet open={open} onOpenChange={() => {}} />)
  const guard = captured.onClickCapture
  if (!guard) throw new Error('SheetContent 没有收到 onClickCapture 处理器')
  return guard
}

describe('DetailSheet exit frame', () => {
  it('keeps slots rendered when open is false so the exit animation is not blank', () => {
    const markup = renderToStaticMarkup(
      <DetailSheet
        open={false}
        onOpenChange={() => {}}
        header={<h2>标题</h2>}
        footer={<button type="button">操作</button>}
        notes="备注内容"
      >
        <div>字段行</div>
      </DetailSheet>,
    )

    expect(markup).toContain('标题')
    expect(markup).toContain('字段行')
    expect(markup).toContain('备注内容')
    expect(markup).toContain('操作')
  })

  it('marks the retained panel content inert while closed and clears it when open', () => {
    const render = (open: boolean) =>
      renderToStaticMarkup(
        <DetailSheet
          open={open}
          onOpenChange={() => {}}
          footer={<button type="button">编辑</button>}
        />,
      )

    const closed = render(false)
    const closedContentTag = /<div data-stub="sheet-content"[^>]*>/.exec(closed)?.[0] ?? ''
    expect(closedContentTag).toContain('inert')
    expect(closed).toContain('>编辑</button>')

    const open = render(true)
    expect(open).not.toContain('inert')
  })

  it('拦截关闭中面板的捕获阶段 click，防止键盘激活或脚本点击进入内部处理', () => {
    const guard = captureClickGuard(false)
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }

    guard(event)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(event.stopPropagation).toHaveBeenCalledTimes(1)
  })

  it('打开时不对 click 做任何拦截', () => {
    const guard = captureClickGuard(true)
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }

    guard(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
  })
})
