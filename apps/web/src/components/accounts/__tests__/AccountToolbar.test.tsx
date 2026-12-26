import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AccountToolbar } from '../AccountToolbar'
import type { AccountToolbarProps } from '../AccountToolbar'

interface CapturedSearchInputProps {
  id?: string
  type?: string
  value?: string
  maxLength?: number
  placeholder?: string
  className?: string
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
}

const captured = vi.hoisted(() => ({
  searchInput: undefined as CapturedSearchInputProps | undefined,
}))

vi.mock('@/components/ui/input', () => ({
  Input: (props: CapturedSearchInputProps) => {
    captured.searchInput = props
    return (
      <input
        id={props.id}
        type={props.type}
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        className={props.className}
        onChange={() => undefined}
      />
    )
  },
}))

vi.mock('@/components/ui/popover', () => ({
  Popover: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  PopoverTrigger: (props: { children?: ReactNode }) => <>{props.children}</>,
  PopoverContent: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}))

function renderToolbar(
  searchInput = '',
  tag: string | null = null,
  overrides: Partial<AccountToolbarProps> = {},
) {
  return renderToStaticMarkup(
    <AccountToolbar
      searchInput={searchInput}
      onSearchChange={vi.fn()}
      onSearchCompositionChange={vi.fn()}
      tag={tag}
      onTagChange={vi.fn()}
      site={null}
      onSiteChange={vi.fn()}
      email={null}
      onEmailChange={vi.fn()}
      active="all"
      onActiveChange={vi.fn()}
      tags={[]}
      sites={[]}
      emails={[]}
      sitesLoaded={false}
      emailsLoaded={false}
      onCreate={vi.fn()}
      {...overrides}
    />,
  )
}

describe('AccountToolbar', () => {
  it('renders unified segmented status tabs, search, filter popover and create button', () => {
    const markup = renderToolbar()

    expect(markup).toContain('aria-label="状态筛选"')
    expect(markup).toContain('>全部</button>')
    expect(markup).toContain('>启用</button>')
    expect(markup).toContain('>已停用</button>')
    expect(markup).toContain('for="account-search"')
    expect(markup).toContain('aria-label="筛选"')
    expect(markup).toContain('aria-label="标签筛选"')
    expect(markup).toContain('aria-label="站点筛选"')
    expect(markup).toContain('aria-label="邮箱筛选"')
    expect(markup).toContain('新建账号')
    expect(markup).not.toContain('aria-label="已生效筛选"')
  })

  it('shows active filter chips and badge count when tag, site or email is set', () => {
    const markup = renderToolbar('', 'work', {
      site: 3,
      sites: [{ id: 3, name: 'GitHub', count: 2 }],
      sitesLoaded: true,
      email: 'dev@example.com',
      emails: [{ email: 'dev@example.com', count: 1 }],
      emailsLoaded: true,
    })

    expect(markup).toContain('aria-label="筛选，3 项已生效"')
    expect(markup).toContain('aria-label="移除标签筛选"')
    expect(markup).toContain('aria-label="移除站点筛选"')
    expect(markup).toContain('aria-label="移除邮箱筛选"')
    expect(markup).toContain('work')
    expect(markup).toContain('GitHub')
    expect(markup).toContain('dev@example.com')
    expect(markup).toContain('清除筛选')
  })

  it('shows missing fallback labels only after options are loaded', () => {
    const unloaded = renderToolbar('', null, {
      site: 9,
      email: 'gone@example.com',
      sitesLoaded: false,
      emailsLoaded: false,
    })
    expect(unloaded).toContain('#9')
    expect(unloaded).toContain('gone@example.com')
    expect(unloaded).not.toContain('已无账号')

    const loaded = renderToolbar('', null, {
      site: 9,
      email: 'gone@example.com',
      sitesLoaded: true,
      emailsLoaded: true,
    })
    expect(loaded).toContain('站点（已无账号）')
    expect(loaded).toContain('邮箱（已无账号）')
  })

  it('shows the clear-search action only when there is input', () => {
    expect(renderToolbar()).not.toContain('aria-label="清除搜索"')
    expect(renderToolbar('github')).toContain('aria-label="清除搜索"')
  })

  it('forwards composition boundaries from the search input to onSearchCompositionChange', () => {
    const onSearchCompositionChange = vi.fn<(composing: boolean) => void>()
    renderToolbar('', null, { onSearchCompositionChange })

    captured.searchInput?.onCompositionStart?.()
    expect(onSearchCompositionChange).toHaveBeenLastCalledWith(true)
    captured.searchInput?.onCompositionEnd?.()
    expect(onSearchCompositionChange).toHaveBeenLastCalledWith(false)
  })
})
