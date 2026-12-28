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

    // fixed 覆盖层不占文档流；lg 起在侧栏右侧的内容区内居中并随侧栏宽度过渡。
    expect(markup).toContain('fixed bottom-6 left-0 right-0 z-30')
    expect(markup).toContain(
      'hidden justify-center transition-[left] duration-200 lg:left-(--sidebar-width) lg:flex',
    )
    // 不再用固定右偏移把中心移出内容区。
    expect(markup).not.toContain('right-17')
  })

  it('blocks deletion with an explicit hint when the selection exceeds the batch limit', () => {
    // 超上限必须明确提示，禁止静默截断；较窄桌面用紧凑文案，90rem 起恢复完整文案；
    // 删除入口用 aria-disabled + 拦截，不用 disabled 把焦点甩到 body。
    const markup = renderToStaticMarkup(
      <DomainBatchBar
        count={DOMAIN_BATCH_DELETE_MAX_ITEMS + 1}
        onDelete={vi.fn()}
        onClear={vi.fn()}
      />,
    )

    expect(markup).toContain(`最多 ${DOMAIN_BATCH_DELETE_MAX_ITEMS} 条`)
    expect(markup).toContain(`单次最多删除 ${DOMAIN_BATCH_DELETE_MAX_ITEMS} 条`)
    expect(markup).toContain('min-[90rem]:hidden')
    expect(markup).toContain('hidden min-[90rem]:inline')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')
    expect(markup).toContain('opacity-50')
  })

  it('blocks deletion with aria-disabled when delete is disabled by an unconfirmed list', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchBar count={1} onDelete={vi.fn()} onClear={vi.fn()} deleteDisabled />,
    )

    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')
    expect(markup).toContain('opacity-50')
    expect(markup).not.toContain('单次最多删除')
  })

  it('stays enabled right at the batch limit', () => {
    const markup = renderToStaticMarkup(
      <DomainBatchBar count={DOMAIN_BATCH_DELETE_MAX_ITEMS} onDelete={vi.fn()} onClear={vi.fn()} />,
    )

    expect(markup).not.toContain('单次最多删除')
    expect(markup).not.toContain('aria-disabled="true"')
  })
})
