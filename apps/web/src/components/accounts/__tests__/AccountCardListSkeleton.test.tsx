import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AccountCardListSkeleton } from '../AccountCardListSkeleton'

const BLOCKS = [
  'account-card-head',
  'account-card-meta',
  'account-card-sites',
  'account-card-actions',
] as const

function cardChunks(markup: string): string[] {
  return markup.split('data-slot="account-card-skeleton"').slice(1)
}

describe('AccountCardListSkeleton', () => {
  it('renders the requested number of card placeholders in the real grid layout', () => {
    const markup = renderToStaticMarkup(<AccountCardListSkeleton count={4} />)

    expect(markup.match(/data-slot="account-card-skeleton"/g)).toHaveLength(4)
    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toContain('min-w-0 overflow-hidden rounded-2xl bg-card shadow-xs ring-1')
  })

  it('lays out every placeholder card in the streamlined 3-line account card block order', () => {
    const markup = renderToStaticMarkup(<AccountCardListSkeleton />)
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
      // 标题区(名称 1 + 登录账号 1 + 开关 1) + 邮箱/密码库(2) + 站点(1) + 操作(3)。
      expect(card.match(/data-slot="skeleton"/g)).toHaveLength(9)
      expect(card).toContain('h-[18.4px] w-8')
    }
  })

  it('defaults to six cards and keeps the busy status accessible', () => {
    const markup = renderToStaticMarkup(<AccountCardListSkeleton />)

    expect(markup.match(/data-slot="account-card-skeleton"/g)).toHaveLength(6)
    expect(markup).toMatch(/<div role="status" aria-busy="true"/)
    expect(markup).toContain('sr-only">加载中…</p>')
    expect(markup).toContain('<ul aria-hidden="true"')
    expect(markup).toContain('motion-reduce:animate-none')
  })
})
