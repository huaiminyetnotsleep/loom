import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DomainBatchBar } from '../DomainBatchBar'

describe('DomainBatchBar', () => {
  it('announces the selected count and offers delete and clear actions', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchBar count={3} onDelete={vi.fn()} onClear={vi.fn()} />,
    )

    expect(markup).toContain('aria-label="批量操作"')
    expect(markup).toContain('role="status"')
    expect(markup).toContain('已选 3 条')
    expect(markup).toContain('>删除<')
    expect(markup).toContain('>取消选择<')
  })

  it('stays out of the layout flow and is hidden below lg', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchBar count={1} onDelete={vi.fn()} onClear={vi.fn()} />,
    )

    expect(markup).toContain('fixed inset-x-0 bottom-6 z-30')
    expect(markup).toContain('hidden justify-center lg:flex')
  })
})
