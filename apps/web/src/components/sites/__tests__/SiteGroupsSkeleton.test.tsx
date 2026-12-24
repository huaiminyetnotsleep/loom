import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SITE_CARD_GRID_CLASS } from '../SiteCard'
import { SiteGroupsSkeleton } from '../SiteGroupsSkeleton'

describe('SiteGroupsSkeleton', () => {
  it('renders two category groups with title bars and card placeholders', () => {
    const markup = renderToStaticMarkup(<SiteGroupsSkeleton />)

    expect(markup.match(/data-slot="site-group-skeleton"/g)).toHaveLength(2)
    // 每组 4 张占位卡片，排布沿用真实站点卡片网格。
    expect(markup.match(/data-slot="site-card-skeleton"/g)).toHaveLength(8)
    expect(markup).toContain(SITE_CARD_GRID_CLASS)
    // 占位卡片外框对齐真实 SiteCard：ring 描边不占布局（py-4 上下 + size-10 图标 = 72px），
    // 名字、网址两行与真实行高一致（h-5 / h-4，gap-0.5）。
    expect(markup).toContain(
      'overflow-hidden rounded-xl bg-card px-4 py-4 shadow-xs ring-1 ring-border/60',
    )
    expect(markup).not.toContain('rounded-xl border bg-card')
  })

  it('keeps the busy status accessible without pagination', () => {
    const markup = renderToStaticMarkup(<SiteGroupsSkeleton />)

    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('加载中…')
    // 占位分组整体对读屏隐藏，只留根节点的「加载中…」。
    expect(markup.match(/<section[^>]*aria-hidden="true"/g)).toHaveLength(2)
    expect(markup).toContain('motion-reduce:animate-none')
    // 卡片视图没有分页栏，骨架也不带分页占位。
    expect(markup).not.toContain('aria-label')
  })
})
