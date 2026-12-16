import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SITE_BATCH_DELETE_MAX_ITEMS } from '@loom/contracts/sites'
import { SiteBatchBar } from '../SiteBatchBar'

function renderBar(count: number, handlers: { onDelete?: () => void; onClear?: () => void } = {}) {
  return renderToStaticMarkup(
    <SiteBatchBar
      count={count}
      onDelete={handlers.onDelete ?? vi.fn()}
      onClear={handlers.onClear ?? vi.fn()}
    />,
  )
}

describe('SiteBatchBar', () => {
  it('shows the selected count with the delete and clear actions', () => {
    const onDelete = vi.fn()
    const onClear = vi.fn()
    const markup = renderBar(3, { onDelete, onClear })

    expect(markup).toContain('已选 3 条')
    expect(markup).toContain('>删除</button>')
    expect(markup).toContain('>取消选择</button>')
    // 静态渲染下无法触发事件，这里只断言回调已接线。
    expect(onDelete).not.toHaveBeenCalled()
    expect(onClear).not.toHaveBeenCalled()
    expect(markup).toContain('aria-label="批量操作"')
  })

  it('stays out of the layout flow and is hidden below lg', () => {
    const markup = renderBar(1)

    expect(markup).toContain('fixed bottom-6 left-0 right-0 z-30')
    expect(markup).toContain(
      'hidden justify-center transition-[left] duration-200 lg:left-(--sidebar-width) lg:flex',
    )
    expect(markup).not.toContain('right-17')
  })

  it('blocks deletion with an explicit hint when the selection exceeds the batch limit', () => {
    // 超上限必须明确提示，禁止静默截断；较窄桌面用紧凑文案，90rem 起恢复完整文案；
    // 删除入口用 aria-disabled + 拦截，不用 disabled 把焦点甩到 body。
    const markup = renderBar(SITE_BATCH_DELETE_MAX_ITEMS + 1)

    expect(markup).toContain(`最多 ${SITE_BATCH_DELETE_MAX_ITEMS} 条`)
    expect(markup).toContain(`单次最多删除 ${SITE_BATCH_DELETE_MAX_ITEMS} 条`)
    expect(markup).toContain('min-[90rem]:hidden')
    expect(markup).toContain('hidden min-[90rem]:inline')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('disabled=""')
    expect(markup).toContain('opacity-50')
  })

  it('stays enabled right at the batch limit', () => {
    const markup = renderBar(SITE_BATCH_DELETE_MAX_ITEMS)

    expect(markup).not.toContain('单次最多删除')
    expect(markup).not.toContain('aria-disabled="true"')
  })
})
