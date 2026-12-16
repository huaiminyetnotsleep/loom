import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DOMAIN_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/domains'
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

  it('blocks deletion with an explicit hint when the selection exceeds the batch limit', () => {
    // 超上限必须明确提示，禁止静默截断；删除入口用 aria-disabled + 拦截，
    // 不用 disabled 把焦点甩到 body。
    const markup = renderToStaticMarkup(
      <DomainBatchBar
        count={DOMAIN_BATCH_DELETE_MAX_ITEMS + 1}
        onDelete={vi.fn()}
        onClear={vi.fn()}
      />,
    )

    expect(markup).toContain(`单次最多删除 ${DOMAIN_BATCH_DELETE_MAX_ITEMS} 条`)
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')
    expect(markup).toContain('opacity-50')
  })

  it('stays enabled right at the batch limit', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchBar count={DOMAIN_BATCH_DELETE_MAX_ITEMS} onDelete={vi.fn()} onClear={vi.fn()} />,
    )

    expect(markup).not.toContain('单次最多删除')
    expect(markup).not.toContain('aria-disabled="true"')
  })
})
