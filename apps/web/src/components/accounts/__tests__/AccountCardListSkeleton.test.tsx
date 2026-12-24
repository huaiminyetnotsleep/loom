import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AccountCardListSkeleton } from '../AccountCardListSkeleton'

const BLOCKS = [
  'account-card-head',
  'account-card-email',
  'account-card-sites',
  'account-card-tags',
  'account-card-password',
  'account-card-notes',
  'account-card-actions',
] as const

function cardChunks(markup: string): string[] {
  return markup.split('data-slot="account-card-skeleton"').slice(1)
}

describe('AccountCardListSkeleton', () => {
  it('renders the requested number of card placeholders in the real grid layout', () => {
    const markup = renderToStaticMarkup(<AccountCardListSkeleton count={4} />)

    expect(markup.match(/data-slot="account-card-skeleton"/g)).toHaveLength(4)
    // 与真实账号卡片列表一致的容器排布和卡片外框：md 起两列、rounded-2xl、ring 描边。
    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toContain('min-w-0 overflow-hidden rounded-2xl bg-card shadow-xs ring-1')
  })

  it('lays out every placeholder card in the real account card block order', () => {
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
      // 标题区(名称 1 + 登录账号 1 + 复制 1 + 开关 1) + 邮箱行(3) + 站点行(2)
      // + 标签(2) + 密码库(3) + 备注(2) + 操作(2)。
      expect(card.match(/data-slot="skeleton"/g)).toHaveLength(18)
      // 启停开关占位与真实 Switch 同宽高（18.4×32px）。
      expect(card).toContain('h-[18.4px] w-8')
      // 标签占位按真实标签一行 20px 排，不再用 24px。
      expect(card).toContain('h-5 w-12 rounded-full')
      expect(card).toContain('h-5 w-16 rounded-full')
      expect(card).not.toContain('h-6')
    }
  })

  it('defaults to six cards and keeps the busy status accessible', () => {
    const markup = renderToStaticMarkup(<AccountCardListSkeleton />)

    expect(markup.match(/data-slot="account-card-skeleton"/g)).toHaveLength(6)
    expect(markup).toMatch(/<div role="status" aria-busy="true"/)
    expect(markup).toContain('sr-only">加载中…</p>')
    // 占位卡片整体对读屏隐藏，只留根节点的「加载中…」。
    expect(markup).toContain('<ul aria-hidden="true"')
    expect(markup).toContain('motion-reduce:animate-none')
  })
})
