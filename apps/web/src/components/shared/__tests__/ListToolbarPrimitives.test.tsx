import { renderToStaticMarkup } from 'react-dom/server'
import type { RefObject } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ListStatusTabs } from '../ListStatusTabs'
import { ListFilterChips, useListFilterChipsFocus } from '../ListFilterChips'
import type { ActiveFilterChip } from '../ListFilterChips'

const noopFallbackRef: RefObject<HTMLElement | null> = { current: null }

describe('ListStatusTabs', () => {
  it('renders segmented status options with aria-pressed on the active tab', () => {
    const markup = renderToStaticMarkup(
      <ListStatusTabs
        options={[
          { value: 'all', label: '全部' },
          { value: 'active', label: '启用' },
          { value: 'inactive', label: '已停用' },
        ]}
        value="active"
        onChange={vi.fn()}
      />,
    )

    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('aria-pressed="true"')
    expect(markup).toContain('>全部</button>')
    expect(markup).toContain('>启用</button>')
    expect(markup).toContain('>已停用</button>')
  })
})

describe('ListFilterChips', () => {
  it('renders nothing when there are no active chips', () => {
    expect(
      renderToStaticMarkup(
        <ListFilterChips chips={[]} onClearAll={vi.fn()} fallbackFocusRef={noopFallbackRef} />,
      ),
    ).toBe('')
  })

  it('renders removable chips and a clear-all action', () => {
    const markup = renderToStaticMarkup(
      <ListFilterChips
        chips={[
          { key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() },
          { key: 'site', label: '站点', value: 'Namecheap', onRemove: vi.fn() },
        ]}
        onClearAll={vi.fn()}
        fallbackFocusRef={noopFallbackRef}
      />,
    )

    expect(markup).toContain('aria-label="已生效筛选"')
    expect(markup).toContain('aria-label="移除标签筛选"')
    expect(markup).toContain('aria-label="移除站点筛选"')
    expect(markup).toContain('prod')
    expect(markup).toContain('Namecheap')
    expect(markup).toContain('清除筛选')
  })
})

function fakeButton(label: string) {
  return { label, focus: vi.fn() }
}

type FakeButton = ReturnType<typeof fakeButton>

function asButton(button: FakeButton): HTMLButtonElement {
  return button as unknown as HTMLButtonElement
}

function renderChipsFocus(
  chips: ActiveFilterChip[],
  fallback: FakeButton | null,
): ReturnType<typeof useListFilterChipsFocus> {
  let result: ReturnType<typeof useListFilterChipsFocus> | undefined
  const fallbackFocusRef = {
    current: fallback === null ? null : (fallback as unknown as HTMLElement),
  }
  function Consumer() {
    result = useListFilterChipsFocus(chips, fallbackFocusRef)
    return null
  }
  renderToStaticMarkup(<Consumer />)
  if (!result) throw new Error('hook 未执行')
  return result
}

describe('useListFilterChipsFocus', () => {
  it('moves focus to the next chip before removing a middle chip', () => {
    const tag = { key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() }
    const site = { key: 'site', label: '站点', value: 'GitHub', onRemove: vi.fn() }
    const sort = { key: 'sort', label: '排序', value: '到期日', onRemove: vi.fn() }
    const fallback = fakeButton('筛选')
    const tagButton = fakeButton('tag')
    const siteButton = fakeButton('site')
    const sortButton = fakeButton('sort')
    const hook = renderChipsFocus([tag, site, sort], fallback)
    hook.getRemoveButtonRef('tag')(asButton(tagButton))
    hook.getRemoveButtonRef('site')(asButton(siteButton))
    hook.getRemoveButtonRef('sort')(asButton(sortButton))

    hook.focusAndRemove(1)

    expect(sortButton.focus).toHaveBeenCalledTimes(1)
    expect(siteButton.focus).not.toHaveBeenCalled()
    expect(fallback.focus).not.toHaveBeenCalled()
    expect(site.onRemove).toHaveBeenCalledTimes(1)
    expect(tag.onRemove).not.toHaveBeenCalled()
    expect(sort.onRemove).not.toHaveBeenCalled()
  })

  it('moves focus to the previous chip when removing the last chip', () => {
    const first = { key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() }
    const second = { key: 'site', label: '站点', value: 'GitHub', onRemove: vi.fn() }
    const fallback = fakeButton('筛选')
    const firstButton = fakeButton('tag')
    const secondButton = fakeButton('site')
    const hook = renderChipsFocus([first, second], fallback)
    hook.getRemoveButtonRef('tag')(asButton(firstButton))
    hook.getRemoveButtonRef('site')(asButton(secondButton))

    hook.focusAndRemove(1)

    expect(firstButton.focus).toHaveBeenCalledTimes(1)
    expect(fallback.focus).not.toHaveBeenCalled()
    expect(second.onRemove).toHaveBeenCalledTimes(1)
  })

  it('moves focus to the persistent filter button when removing the only chip', () => {
    const only = { key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() }
    const fallback = fakeButton('筛选')
    const onlyButton = fakeButton('tag')
    const hook = renderChipsFocus([only], fallback)
    hook.getRemoveButtonRef('tag')(asButton(onlyButton))

    hook.focusAndRemove(0)

    expect(fallback.focus).toHaveBeenCalledTimes(1)
    expect(onlyButton.focus).not.toHaveBeenCalled()
    expect(only.onRemove).toHaveBeenCalledTimes(1)
  })

  it('falls back to the persistent filter button when the adjacent chip button is gone', () => {
    const first = { key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() }
    const second = { key: 'site', label: '站点', value: 'GitHub', onRemove: vi.fn() }
    const fallback = fakeButton('筛选')
    const firstButton = fakeButton('tag')
    const hook = renderChipsFocus([first, second], fallback)
    hook.getRemoveButtonRef('tag')(asButton(firstButton))

    hook.focusAndRemove(0)

    expect(fallback.focus).toHaveBeenCalledTimes(1)
    expect(firstButton.focus).not.toHaveBeenCalled()
  })

  it('focuses the persistent filter button before clearing all chips', () => {
    const order: string[] = []
    const fallback = {
      label: '筛选',
      focus: vi.fn(() => {
        order.push('focus')
      }),
    }
    const onClearAll = vi.fn(() => {
      order.push('clear')
    })
    const hook = renderChipsFocus(
      [{ key: 'tag', label: '标签', value: 'prod', onRemove: vi.fn() }],
      fallback,
    )

    hook.focusAndClearAll(onClearAll)

    expect(fallback.focus).toHaveBeenCalledTimes(1)
    expect(onClearAll).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['focus', 'clear'])
  })
})
