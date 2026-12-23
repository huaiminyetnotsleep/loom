import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AccountRow } from '@/api'
import { SITE_ACCOUNTS_MAX_ITEMS } from '@loom/contracts/sites'
import { SiteAccountPicker } from '../SiteAccountPicker'

const mocks = vi.hoisted(() => ({
  filterProps: undefined as Record<string, unknown> | undefined,
  errorStateProps: undefined as Record<string, unknown> | undefined,
  buttons: [] as Record<string, unknown>[],
}))

vi.mock('@/components/shared/FilterableSelect', () => ({
  FilterableSelect: (props: Record<string, unknown>) => {
    mocks.filterProps = props
    return <div data-stub="filterable-select" />
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: { variant?: string; title?: string } & Record<string, unknown>) => {
    mocks.errorStateProps = props
    return (
      <div role="alert" data-stub="query-error-state" data-variant={props.variant}>
        {props.title}
        <button type="button">重试</button>
      </div>
    )
  },
}))

// 记录按钮 props，便于在静态渲染里驱动「新建账号」的点击拦截。
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
    mocks.buttons.push({ ...props, children })
    return <button {...props}>{children}</button>
  },
}))

function makeAccount(overrides: Partial<AccountRow>): AccountRow {
  return {
    id: 1,
    name: null,
    identifier: 'account@example.com',
    email: null,
    tags: [],
    site_ids: [],
    sites: [],
    password_location: null,
    notes: null,
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

const accounts: AccountRow[] = [
  makeAccount({ id: 1, name: '工作号', identifier: 'work@example.com' }),
  makeAccount({ id: 2, name: null, identifier: 'personal@example.com' }),
  makeAccount({ id: 3, name: '停用号', identifier: 'old@example.com', is_active: false }),
]

type PickerProps = Parameters<typeof SiteAccountPicker>[0]

function renderPicker(overrides: Partial<PickerProps> = {}) {
  const props: PickerProps = {
    accountIds: [],
    accounts,
    status: 'ready',
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onNewAccount: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  }
  const markup = renderToStaticMarkup(<SiteAccountPicker {...props} />)
  return { markup, props }
}

beforeEach(() => {
  mocks.filterProps = undefined
  mocks.errorStateProps = undefined
  mocks.buttons = []
})

describe('SiteAccountPicker field', () => {
  it('renders the optional account label, add dropdown and new-account button', () => {
    const { markup } = renderPicker()

    expect(markup).toContain('账号（选填）')
    expect(markup).toContain('新建账号')
    expect(markup).toContain('data-stub="filterable-select"')
    expect(mocks.filterProps?.ariaLabel).toBe('添加账号')
  })

  it('renders selected accounts in selection order with inactive and missing labels', () => {
    const { markup } = renderPicker({ accountIds: [1, 3, 2, 42] })

    expect(markup.indexOf('工作号')).toBeLessThan(markup.indexOf('停用号'))
    expect(markup.indexOf('停用号')).toBeLessThan(markup.indexOf('personal@example.com'))
    expect(markup).toContain('已停用')
    expect(markup).toContain('账号 #42')
    expect(markup).toContain('aria-label="移除账号 工作号"')
    expect(markup).toContain('aria-label="移除账号 停用号"')
    expect(markup).toContain('aria-label="移除账号 personal@example.com"')
    expect(markup).toContain('aria-label="移除账号 账号 #42"')
  })

  it('lists only unselected active accounts and stays controlled at null', () => {
    const onAdd = vi.fn()
    renderPicker({ accountIds: [1], onAdd })

    expect(mocks.filterProps?.value).toBeNull()
    expect(mocks.filterProps?.options).toEqual([{ value: '2', label: 'personal@example.com' }])

    const onValueChange = mocks.filterProps?.onValueChange as (value: string) => void
    onValueChange('2')
    expect(onAdd).toHaveBeenCalledWith(2)
    expect(mocks.filterProps?.value).toBeNull()

    onValueChange('all')
    expect(onAdd).toHaveBeenCalledTimes(1)
  })

  it('disables adding while loading, blocks the callback and shows the loading placeholder', () => {
    const onAdd = vi.fn()
    renderPicker({ status: 'loading', accounts: [], onAdd })

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('加载中…')
    expect(mocks.errorStateProps).toBeUndefined()
    const onValueChange = mocks.filterProps?.onValueChange as (value: string) => void
    onValueChange('1')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('disables adding with a dedicated placeholder when there are no accounts', () => {
    renderPicker({ accounts: [] })

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('还没有账号')
    expect(mocks.filterProps?.options).toEqual([])
  })

  it('disables adding once every active account is selected', () => {
    renderPicker({ accountIds: [1, 2] })

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('账号都已选中')
  })

  it('disables adding and explains the cap once the roster is full', () => {
    const ids = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS }, (_, index) => index + 1)
    const { markup } = renderPicker({ accountIds: ids })

    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.filterProps?.placeholder).toBe('添加账号')
    expect(mocks.filterProps?.ariaDescribedBy).toBe('site-form-accounts-max')
    expect(markup).toContain(`最多 ${SITE_ACCOUNTS_MAX_ITEMS} 个账号`)
  })

  it('blocks the new-account button at the cap without native disabled and describes the limit', () => {
    const onNewAccount = vi.fn()
    const ids = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS }, (_, index) => index + 1)
    renderPicker({ accountIds: ids, onNewAccount })

    const newAccount = mocks.buttons.find((props) => props.children === '新建账号')
    expect(newAccount?.['aria-disabled']).toBe(true)
    expect(newAccount?.['disabled']).toBeUndefined()
    expect(newAccount?.['aria-describedby']).toBe('site-form-accounts-max')
    ;(newAccount?.['onClick'] as (event: unknown) => void)({})
    expect(onNewAccount).not.toHaveBeenCalled()
  })

  it('allows opening the new-account dialog one below the cap', () => {
    const onNewAccount = vi.fn()
    const ids = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS - 1 }, (_, index) => index + 1)
    renderPicker({ accountIds: ids, onNewAccount })

    const newAccount = mocks.buttons.find((props) => props.children === '新建账号')
    expect(newAccount?.['aria-disabled']).toBeUndefined()
    ;(newAccount?.['onClick'] as (event: unknown) => void)({})
    expect(onNewAccount).toHaveBeenCalledTimes(1)
  })
})

describe('SiteAccountPicker query failure', () => {
  it('shows a compact error bar, wires aria-invalid/describedby and retries', () => {
    const onRetry = vi.fn()
    const { markup } = renderPicker({ status: 'error', accounts: [], onRetry })

    expect(markup).toContain('账号列表加载失败。')
    expect(markup).toContain('id="site-form-accounts-error"')
    expect(markup).toContain('重试')
    expect(mocks.filterProps?.ariaInvalid).toBe(true)
    expect(mocks.filterProps?.ariaDescribedBy).toBe('site-form-accounts-error')
    expect(mocks.filterProps?.disabled).toBe(true)
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '账号列表加载失败。',
      onRetry: expect.any(Function),
      retrying: false,
    })
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('keeps the error bar visible with retrying while a no-cache retry is loading', () => {
    const onRetry = vi.fn()
    const { markup } = renderPicker({ status: 'loading', accounts: [], retrying: true, onRetry })

    expect(markup).toContain('账号列表加载失败。')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '账号列表加载失败。',
      onRetry,
      retrying: true,
    })
    expect(mocks.filterProps?.ariaInvalid).toBe(true)
    expect(mocks.filterProps?.ariaDescribedBy).toBe('site-form-accounts-error')
    expect(mocks.filterProps?.disabled).toBe(true)
  })

  it('keeps the retrying state on the error bar during a cached refresh retry', () => {
    renderPicker({ status: 'error', accounts: accounts.slice(0, 1), retrying: true })

    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '账号列表加载失败。',
      retrying: true,
    })
  })

  it('hides the error bar once the account table is ready even if a retry just settled', () => {
    const { markup } = renderPicker({ status: 'ready', retrying: true })

    expect(mocks.errorStateProps).toBeUndefined()
    expect(mocks.filterProps?.ariaInvalid).toBeUndefined()
    expect(markup).not.toContain('账号列表加载失败。')
  })

  it('does not render the error bar while the account table is loading or ready', () => {
    const loading = renderPicker({ status: 'loading', accounts: [] })
    expect(mocks.errorStateProps).toBeUndefined()
    expect(loading.markup).not.toContain('账号列表加载失败。')

    const ready = renderPicker()
    expect(mocks.errorStateProps).toBeUndefined()
    expect(ready.markup).not.toContain('账号列表加载失败。')
  })

  it('combines the error and cap descriptions and clears aria-invalid once ready', () => {
    const ids = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS }, (_, index) => index + 1)
    renderPicker({ status: 'error', accounts: [], accountIds: ids })
    expect(mocks.filterProps?.ariaDescribedBy).toBe(
      'site-form-accounts-error site-form-accounts-max',
    )

    renderPicker()
    expect(mocks.filterProps?.ariaInvalid).toBeUndefined()
    expect(mocks.filterProps?.ariaDescribedBy).toBeUndefined()
  })
})

describe('SiteAccountPicker locked state', () => {
  it('blocks removing, adding and opening new account while the roster is not editable', () => {
    const onAdd = vi.fn()
    const onRemove = vi.fn()
    const onNewAccount = vi.fn()
    const { markup } = renderPicker({
      accountIds: [1],
      locked: true,
      onAdd,
      onRemove,
      onNewAccount,
    })

    // 移除按钮与「新建账号」都带 aria-disabled，不把焦点控件置为原生 disabled。
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(markup).toContain('aria-label="移除账号 工作号"')
    expect(mocks.filterProps?.disabled).toBe(true)
    const onValueChange = mocks.filterProps?.onValueChange as (value: string) => void
    onValueChange('2')
    expect(onAdd).not.toHaveBeenCalled()

    const newAccount = mocks.buttons.find((props) => props.children === '新建账号')
    expect(newAccount?.['aria-disabled']).toBe(true)
    expect(newAccount?.['disabled']).toBeUndefined()
    ;(newAccount?.['onClick'] as (event: unknown) => void)({})
    expect(onNewAccount).not.toHaveBeenCalled()
  })

  it('keeps removal enabled at the cap when not locked', () => {
    const ids = Array.from({ length: SITE_ACCOUNTS_MAX_ITEMS }, (_, index) => index + 1)
    const { markup } = renderPicker({ accountIds: ids })

    // 只有「新建账号」在满额时带 aria-disabled，已选账号块上的移除按钮仍可点。
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(1)
  })
})

describe('SiteAccountPicker busy state', () => {
  it('marks removal and new-account entries aria-disabled and blocks adding', () => {
    const onAdd = vi.fn()
    const onNewAccount = vi.fn()
    const { markup } = renderPicker({
      accountIds: [1],
      busy: true,
      onAdd,
      onNewAccount,
    })

    // 移除按钮与「新建账号」都带 aria-disabled，不加原生 disabled。
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(mocks.filterProps?.disabled).toBe(true)
    const onValueChange = mocks.filterProps?.onValueChange as (value: string) => void
    onValueChange('2')
    expect(onAdd).not.toHaveBeenCalled()

    const newAccount = mocks.buttons.find((props) => props.children === '新建账号')
    expect(newAccount?.['aria-disabled']).toBe(true)
    expect(newAccount?.['disabled']).toBeUndefined()
    const onClick = newAccount?.['onClick'] as (event: unknown) => void
    onClick({})
    expect(onNewAccount).not.toHaveBeenCalled()
  })

  it('opens the new-account dialog when idle', () => {
    const onNewAccount = vi.fn()
    renderPicker({ onNewAccount })

    const newAccount = mocks.buttons.find((props) => props.children === '新建账号')
    expect(newAccount?.['aria-disabled']).toBeUndefined()
    ;(newAccount?.['onClick'] as (event: unknown) => void)({})
    expect(onNewAccount).toHaveBeenCalledTimes(1)
  })
})
