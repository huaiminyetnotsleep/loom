import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OperationLogCardListSkeleton } from '../OperationLogCardListSkeleton'

const BLOCKS = [
  'operation-log-card-head',
  'operation-log-card-action',
  'operation-log-card-object',
  'operation-log-card-device',
  'operation-log-card-ip',
] as const

function cardChunks(markup: string): string[] {
  return markup.split('data-slot="operation-log-card-skeleton"').slice(1)
}

describe('OperationLogCardListSkeleton', () => {
  it('defaults to six cards in the shared card grid', () => {
    const markup = renderToStaticMarkup(<OperationLogCardListSkeleton />)

    expect(markup.match(/data-slot="operation-log-card-skeleton"/g)).toHaveLength(6)
    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toMatch(/<div role="status" aria-busy="true"/)
    expect(markup).toContain('sr-only">加载中…</p>')
    expect(markup).toContain('<ul aria-hidden="true"')
  })

  it('renders the requested count with the real card field order and no absent footer', () => {
    const markup = renderToStaticMarkup(<OperationLogCardListSkeleton count={3} />)
    const cards = cardChunks(markup)

    expect(cards).toHaveLength(3)
    for (const card of cards) {
      let previous = -1
      for (const block of BLOCKS) {
        const at = card.indexOf(`data-slot="${block}"`)
        expect(at, `${block} should appear exactly once`).toBeGreaterThan(-1)
        expect(card.indexOf(`data-slot="${block}"`, at + 1)).toBe(-1)
        expect(at).toBeGreaterThan(previous)
        previous = at
      }
      // 时间与结果(2) + 操作类型(1) + 对象两行(2) + 设备(图标 + 两行 = 3) + IP(标签 + 地址 + 复制 = 3)。
      expect(card.match(/data-slot="skeleton"/g)).toHaveLength(11)
      expect(card).not.toContain('operation-log-card-actions')
      expect(card).not.toContain('<footer')
    }
  })
})
