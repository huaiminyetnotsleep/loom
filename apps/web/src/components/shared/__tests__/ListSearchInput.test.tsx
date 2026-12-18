import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ListSearchInput } from '../ListSearchInput'

function renderSearchInput(value = '') {
  return renderToStaticMarkup(
    <ListSearchInput
      id="account-search"
      label="搜索账号"
      placeholder="搜索名称、登录账号、邮箱或备注"
      value={value}
      onChange={vi.fn()}
    />,
  )
}

describe('ListSearchInput', () => {
  it('gives the outer flex item a desktop minimum width so toolbars wrap instead of squeezing it', () => {
    const markup = renderSearchInput()

    expect(markup).toContain('class="relative w-full min-w-0 sm:min-w-48 sm:max-w-xs sm:flex-1"')
  })

  it('keeps the accessible label and placeholder wired to the search input', () => {
    const markup = renderSearchInput()

    expect(markup).toContain('for="account-search"')
    expect(markup).toContain('>搜索账号</label>')
    expect(markup).toContain('id="account-search"')
    expect(markup).toContain('type="search"')
    expect(markup).toContain('placeholder="搜索名称、登录账号、邮箱或备注"')
  })

  it('shows the clear-search button only when the input has a value', () => {
    expect(renderSearchInput('')).not.toContain('aria-label="清除搜索"')
    expect(renderSearchInput('github')).toContain('aria-label="清除搜索"')
  })
})
