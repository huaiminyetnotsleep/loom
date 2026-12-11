import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DomainPagination } from '../DomainPagination'

describe('DomainPagination', () => {
  it('reports the current range and disables previous on the first page', () => {
    const markup = renderToStaticMarkup(
      <DomainPagination page={1} pageSize={20} total={41} onPageChange={vi.fn()} />,
    )

    expect(markup).toContain('第 1 / 3 页 · 共 41 条')
    expect(markup).toContain('第 1 / 3 页，第 1–20 条，共 41 条')
    expect(markup).toContain('flex-nowrap')
    expect(markup).toContain('aria-label="上一页"')
    expect(markup).toContain('aria-label="下一页"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toMatch(/disabled[^>]*>[\s\S]*?上一页|上一页[\s\S]*?disabled/)
    expect(markup).not.toMatch(/下一页[\s\S]*?disabled/)
  })

  it('reports the final range and disables next on the last page', () => {
    const markup = renderToStaticMarkup(
      <DomainPagination page={3} pageSize={20} total={41} onPageChange={vi.fn()} />,
    )

    expect(markup).toContain('第 3 / 3 页，第 41–41 条，共 41 条')
    expect(markup).toMatch(/disabled[^>]*>[\s\S]*?下一页|下一页[\s\S]*?disabled/)
  })
})
