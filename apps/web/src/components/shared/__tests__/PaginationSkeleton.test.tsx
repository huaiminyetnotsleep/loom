import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PaginationSkeleton } from '../PaginationSkeleton'

describe('PaginationSkeleton', () => {
  it('mirrors the pagination structure and stays out of the accessibility tree', () => {
    const markup = renderToStaticMarkup(<PaginationSkeleton />)

    // 纯装饰：不进入可访问树，也没有状态语义。
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).not.toContain('role="status"')
    expect(markup).not.toContain('加载中')
    // 与真实分页一致的顶距、窄屏 h-9 / sm h-7 与固定不收缩。
    expect(markup).toContain('mt-4')
    expect(markup).toContain('h-9')
    expect(markup).toContain('sm:h-7')
    expect(markup).toContain('shrink-0')
    // 每页条数占位只在 lg 及以上显示，与真实下拉一致。
    expect(markup).toContain('hidden h-7 w-36 lg:block')
    expect(markup).toContain('motion-reduce:animate-none')
  })
})
