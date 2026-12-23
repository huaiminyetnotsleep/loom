import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteRow } from '@/api'
import { accountListQueryKey } from '@/api'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'
import { nextDisplaySite, SiteAccountsDialog } from '../SiteAccountsDialog'

const mocks = vi.hoisted(() => ({
  /** useQuery 替身收到的选项：用来断言缓存键、请求参数与 enabled 开关。 */
  queryOptions: undefined as
    { queryKey: unknown; queryFn: () => Promise<unknown>; enabled: boolean } | undefined,
  /** useQuery 替身返回的状态：每个用例按需设置。 */
  queryState: {
    isPending: false,
    isError: false,
    data: undefined as
      | {
          accounts: ReturnType<typeof makeAccount>[]
          total: number
          page: number
          pageSize: number
        }
      | undefined,
    refetch: undefined as (() => Promise<unknown>) | undefined,
  },
  /** Button 替身按展示文本记录的点击回调，用来验证重试接线。 */
  buttons: {} as Record<string, (() => void) | undefined>,
  /** DialogContent 替身收到的 props，用来验证焦点还原与关闭接线。 */
  contentProps: {} as Record<string, unknown>,
  /** Dialog 替身收到的 props，用来验证开关状态与 onOpenChange 接线。 */
  rootProps: {} as Record<string, unknown>,
  /** 重试状态替身：模拟无缓存重试期间 showError 仍为 true 的场景。 */
  retryOverride: undefined as
    { retrying: boolean; showError: boolean; retry: () => void } | undefined,
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: unknown; queryFn: () => Promise<unknown>; enabled: boolean }) => {
    mocks.queryOptions = options
    return { ...mocks.queryState, refetch: mocks.queryState.refetch ?? (async () => {}) }
  },
}))

vi.mock('@/components/shared/use-query-retry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/use-query-retry')>()
  return {
    ...actual,
    useQueryRetry: (...args: Parameters<typeof actual.useQueryRetry>) =>
      mocks.retryOverride ?? actual.useQueryRetry(...args),
  }
})

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  listAccounts: vi.fn(),
}))

// Radix 的 Portal 在 renderToStaticMarkup 下不渲染内容；这里用透传替身验证属性传递，
// 并让 Button 替身按文本记录点击回调以驱动重试。
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: ComponentProps<'button'>) => {
    const text = (Array.isArray(children) ? children : [children])
      .map((child) => (typeof child === 'string' ? child : ''))
      .join('')
    if (text && typeof props.onClick === 'function') {
      mocks.buttons[text] = props.onClick as () => void
    }
    return <button {...props}>{children}</button>
  },
}))

vi.mock('@/components/ui/dialog', () => ({
  Dialog: (props: { open: boolean; children?: ReactNode } & Record<string, unknown>) => {
    mocks.rootProps = props
    return props.open ? <div data-testid="dialog">{props.children}</div> : null
  },
  DialogContent: ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) => {
    mocks.contentProps = rest
    return <div data-testid="dialog-content">{children}</div>
  },
  DialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div data-testid="dialog-title" className={className}>
      {children}
    </div>
  ),
  DialogDescription: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <p data-testid="dialog-description" className={className}>
      {children}
    </p>
  ),
}))

const site: SiteRow = {
  id: 3,
  name: 'Home NAS',
  url: 'http://nas.local:5000',
  category: null,
  icon_url: null,
  notes: null,
  is_active: true,
}

const accounts = [
  makeAccount({ id: 1, name: 'GitHub 工作号', identifier: 'dev@example.com', is_active: true }),
  makeAccount({ id: 2, name: null, identifier: 'ops-only', is_active: true }),
  makeAccount({ id: 3, name: '旧账户', identifier: 'old@example.com', is_active: false }),
  makeAccount({ id: 4, name: 'same-name', identifier: 'same-name', is_active: true }),
]

function renderDialog(overrides: Partial<ComponentProps<typeof SiteAccountsDialog>> = {}) {
  return renderToStaticMarkup(
    <SiteAccountsDialog open onOpenChange={vi.fn()} site={site} {...overrides} />,
  )
}

beforeEach(() => {
  mocks.queryOptions = undefined
  mocks.queryState.isPending = false
  mocks.queryState.isError = false
  mocks.queryState.data = undefined
  mocks.queryState.refetch = undefined
  mocks.buttons = {}
  mocks.contentProps = {}
  mocks.rootProps = {}
  mocks.retryOverride = undefined
})

describe('nextDisplaySite', () => {
  const opened = site
  it('follows the latest site while open', () => {
    const nextSite = { ...site, id: 9, name: '其它站点' }
    expect(nextDisplaySite(true, nextSite, opened)).toBe(nextSite)
    expect(nextDisplaySite(true, opened, opened)).toBe(opened)
  })

  it('keeps the last opened site when closed, even after the caller clears the site', () => {
    // 关闭动画期间继续展示最后一次打开的标题，不闪成空标题。
    expect(nextDisplaySite(false, null, opened)).toBe(opened)
    expect(nextDisplaySite(false, null, null)).toBeNull()
  })
})

describe('SiteAccountsDialog', () => {
  it('renders the dialog title and screen-reader description while open', () => {
    const markup = renderDialog()

    expect(markup).toContain('data-testid="dialog-content"')
    expect(markup).toContain('Home NAS 的账号')
    expect(markup).toContain('查看该站点下的账号清单')
    expect(markup).not.toContain('账号加载失败。')
    expect(markup).not.toContain('role="alert"')
  })

  it('renders nothing when closed', () => {
    const markup = renderToStaticMarkup(
      <SiteAccountsDialog open={false} onOpenChange={vi.fn()} site={site} />,
    )

    expect(markup).toBe('')
  })

  it('requests the account list only while open with the site id and the capped page size', () => {
    renderDialog()
    expect(mocks.queryOptions?.enabled).toBe(true)
    expect(mocks.queryOptions?.queryKey).toEqual(accountListQueryKey({ site: 3, pageSize: 100 }))

    // useQuery 替身不执行查询；queryFn 的请求参数由真实 listAccounts 的 mock 在
    // 集成层（页面与账号页用例）覆盖，这里只断言键与 enabled。
    expect(typeof mocks.queryOptions?.queryFn).toBe('function')

    // 关闭时或没有站点时不请求。
    renderDialog({ open: false })
    expect(mocks.queryOptions?.enabled).toBe(false)
    renderDialog({ site: null })
    expect(mocks.queryOptions?.enabled).toBe(false)
  })

  it('shows skeleton rows while the list is loading', () => {
    mocks.queryState.isPending = true
    const markup = renderDialog()

    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('加载中…')
    expect(markup).toContain('data-slot="skeleton"')
    expect(markup).not.toContain('这个站点下还没有账号')
    expect(markup).not.toContain('GitHub 工作号')
  })

  it('shows a compact retryable error bar when loading fails', () => {
    mocks.queryState.isError = true
    const refetch = vi.fn().mockResolvedValue(undefined)
    mocks.queryState.refetch = refetch
    const markup = renderDialog()

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('账号加载失败。')
    expect(markup).not.toContain('min-h-40')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('这个站点下还没有账号')

    const retry = mocks.buttons['重试']
    if (typeof retry !== 'function') throw new Error('错误条缺少重试按钮')
    retry()
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(refetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })

  it('keeps the error bar over the skeleton with retrying while a no-cache retry is in flight', () => {
    mocks.queryState.isPending = true
    mocks.queryState.isError = false
    const retry = vi.fn()
    mocks.retryOverride = { showError: true, retrying: true, retry }
    const markup = renderDialog()

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('账号加载失败。')
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('这个站点下还没有账号')
    mocks.buttons['重试']?.()
    expect(retry).not.toHaveBeenCalled()
  })

  it('shows the empty state when the site has no accounts', () => {
    mocks.queryState.data = { accounts: [], total: 0, page: 1, pageSize: 100 }
    const markup = renderDialog()

    expect(markup).toContain('这个站点下还没有账号')
    expect(markup).not.toContain('aria-busy="true"')
  })

  it('lists each account with two lines when the display name differs from the identifier', () => {
    mocks.queryState.data = { accounts, total: accounts.length, page: 1, pageSize: 100 }
    const markup = renderDialog()

    // 名称与登录账号不同：第一行展示名称、第二行小字登录账号。
    expect(markup).toContain('>GitHub 工作号</span>')
    expect(markup).toContain('>dev@example.com</span>')
    // 名称缺失：只显示登录账号一次。
    expect(markup).toContain('>ops-only</span>')
    expect(markup.match(/>ops-only</g)).toHaveLength(1)
    // 名称与登录账号完全相同：只当作登录账号显示一次，不当名称再显示一遍。
    expect(markup).toContain('>same-name</span>')
    expect(markup.match(/>same-name</g)).toHaveLength(1)
    // 顺序与响应一致。
    expect(markup.indexOf('GitHub 工作号')).toBeLessThan(markup.indexOf('>ops-only</span>'))
  })

  it('marks inactive accounts with a badge and keeps active ones unmarked', () => {
    mocks.queryState.data = { accounts, total: accounts.length, page: 1, pageSize: 100 }
    const markup = renderDialog()

    expect(markup).toContain('已停用')
    expect(markup.match(/已停用/g)).toHaveLength(1)
    expect(markup).toContain('data-slot="badge"')
  })

  it('shows the truncation hint only when the filtered total exceeds the shown page', () => {
    const many = Array.from({ length: 100 }, (_, index) =>
      makeAccount({ id: index + 1, name: `账户 ${index + 1}`, identifier: `user-${index + 1}` }),
    )
    mocks.queryState.data = { accounts: many, total: 250, page: 1, pageSize: 100 }
    const truncated = renderDialog()
    expect(truncated).toContain('仅显示前 100 个，共 250 个')

    mocks.queryState.data = { accounts: many, total: 100, page: 1, pageSize: 100 }
    const exact = renderDialog()
    expect(exact).not.toContain('仅显示前')
  })

  it('records the opener for focus restore and forwards the open state change', () => {
    const onOpenChange = vi.fn()
    const onCloseAutoFocus = vi.fn()
    renderDialog({ onOpenChange, onCloseAutoFocus })

    // 关闭后焦点回到触发按钮：onCloseAutoFocus 由页面注入并透传给 DialogContent。
    expect(mocks.contentProps['onCloseAutoFocus']).toBe(onCloseAutoFocus)
    expect(mocks.rootProps['open']).toBe(true)
    expect(mocks.rootProps['onOpenChange']).toBe(onOpenChange)
  })

  it('keeps the title composed from the site name only', () => {
    // 弹窗标题是「{站点名} 的账号」，不混入其它文案。
    const markup = renderDialog({ site: { ...site, name: 'NAS & 相册' } })
    expect(markup).toContain('NAS &amp; 相册 的账号')
  })
})
