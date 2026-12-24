import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DomainCardListSkeleton } from '../DomainCardListSkeleton'

const BLOCKS = [
  'domain-card-head',
  'domain-card-tags',
  'domain-card-lifecycle',
  'domain-card-fee',
  'domain-card-link',
  'domain-card-notes',
  'domain-card-actions',
] as const

function cardChunks(markup: string): string[] {
  return markup.split('data-slot="domain-card-skeleton"').slice(1)
}

describe('DomainCardListSkeleton', () => {
  it('renders the requested number of card placeholders in the real grid layout', () => {
    const markup = renderToStaticMarkup(<DomainCardListSkeleton count={4} />)

    expect(markup.match(/data-slot="domain-card-skeleton"/g)).toHaveLength(4)
    // 与真实域名卡片列表一致的容器排布和卡片外框：md 起两列、rounded-2xl、ring 描边。
    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toContain('min-w-0 overflow-hidden rounded-2xl bg-card shadow-xs ring-1')
  })

  it('lays out every placeholder card in the real domain card block order', () => {
    const markup = renderToStaticMarkup(<DomainCardListSkeleton />)
    const cards = cardChunks(markup)

    expect(cards).toHaveLength(6)
    for (const card of cards) {
      let previous = -1
      for (const block of BLOCKS) {
        const at = card.indexOf(`data-slot="${block}"`)
        expect(at, `${block} should appear exactly once`).toBeGreaterThan(-1)
        expect(card.indexOf(`data-slot="${block}"`, at + 1)).toBe(-1)
        expect(at, `${block} should follow the previous block`).toBeGreaterThan(previous)
        previous = at
      }
      // 标题(2) + 标签(2) + 生命周期(倒计时 1 + 标签两格 2 + 日期两格 2 = 5) + 费用(1) + 关联(注册商、DNS 各 1) + 备注(1) + 操作(3)。
      expect(card.match(/data-slot="skeleton"/g)).toHaveLength(16)
      // 标签占位按真实标签一行 20px 排；生命周期与备注块按真实区块高度排。
      expect(card).toContain('h-5 w-12 rounded-full')
      expect(card).toContain('h-5 w-16 rounded-full')
      expect(card).not.toContain('h-6')
      expect(card).toContain('h-[15.7px]')
      expect(card).toContain('mt-0.5 h-[18.56px]')
      expect(card).toContain('h-[19.5px]')
      // 生命周期块里的两个日期格共用两列网格。
      expect(card.match(/grid-cols-2/g)).toHaveLength(1)
    }
  })

  it('defaults to six cards and keeps the busy status accessible', () => {
    const markup = renderToStaticMarkup(<DomainCardListSkeleton />)

    expect(markup.match(/data-slot="domain-card-skeleton"/g)).toHaveLength(6)
    expect(markup).toMatch(/<div role="status" aria-busy="true"/)
    expect(markup).toContain('sr-only">加载中…</p>')
    // 占位卡片整体对读屏隐藏，只留根节点的「加载中…」。
    expect(markup).toContain('<ul aria-hidden="true"')
    expect(markup).toContain('motion-reduce:animate-none')
  })
})
