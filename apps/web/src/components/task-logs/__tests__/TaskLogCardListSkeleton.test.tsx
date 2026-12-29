import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TaskLogCardListSkeleton } from '../TaskLogCardListSkeleton'

const BLOCKS = [
  'task-log-card-head',
  'task-log-card-name',
  'task-log-card-meta',
  'task-log-card-summary',
] as const

function cardChunks(markup: string): string[] {
  return markup.split('data-slot="task-log-card-skeleton"').slice(1)
}

describe('TaskLogCardListSkeleton', () => {
  it('defaults to six cards in the shared card grid', () => {
    const markup = renderToStaticMarkup(<TaskLogCardListSkeleton />)

    expect(markup.match(/data-slot="task-log-card-skeleton"/g)).toHaveLength(6)
    expect(markup).toContain('grid min-w-0 items-start gap-3 md:grid-cols-2')
    expect(markup).toMatch(/<div role="status" aria-busy="true"/)
    expect(markup).toContain('sr-only">加载中…</p>')
    expect(markup).toContain('<ul aria-hidden="true"')
  })

  it('renders the requested count with the real card field order', () => {
    const markup = renderToStaticMarkup(<TaskLogCardListSkeleton count={3} />)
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
      // 时间与结果(2) + 任务名称(1) + 触发方式两行(2) + 耗时两行(2) + 摘要两行(2)。
      expect(card.match(/data-slot="skeleton"/g)).toHaveLength(9)
      expect(card).not.toContain('<footer')
    }
  })
})
