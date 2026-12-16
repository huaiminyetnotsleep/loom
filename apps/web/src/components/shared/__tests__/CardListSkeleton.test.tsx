import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CardListSkeleton } from '../CardListSkeleton'

describe('CardListSkeleton', () => {
  it('renders the requested number of card placeholders in the real grid layout', () => {
    const markup = renderToStaticMarkup(<CardListSkeleton count={4} />)

    expect(markup.match(/data-slot="card-skeleton"/g)).toHaveLength(4)
    // 与真实卡片列表一致的容器排布：md 起两列。
    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
  })

  it('defaults to six cards and keeps the busy status accessible', () => {
    const markup = renderToStaticMarkup(<CardListSkeleton />)

    expect(markup.match(/data-slot="card-skeleton"/g)).toHaveLength(6)
    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('加载中…')
    expect(markup).toContain('motion-reduce:animate-none')
  })
})
