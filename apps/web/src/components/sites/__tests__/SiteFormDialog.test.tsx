import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  accountSitesQueryKey,
  accountsQueryKey,
  domainsQueryKey,
  siteCategoriesQueryKey,
  sitesQueryKey,
} from '@/api'
import type { AccountRow, DomainRow, SiteRow } from '@/api'
import { ApiError } from '@/api/client'
import { createImpactSaveFlow } from '@/components/domains/impact-save-flow'
import type { ImpactSaveFlowOptions } from '@/components/domains/impact-save-flow'
import { SiteFormDialog } from '../SiteFormDialog'
import { unfilteredCardSitesQueryKey } from '../use-site-all'
import { planSiteSave, planSiteSubmit } from '../site-form-accounts'
import type { SiteSaveRequest } from '../site-form-accounts'
import { initialFormValues } from '../site-form'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  cancelQueries: vi.fn().mockResolvedValue(undefined),
  create: vi.fn(),
  update: vi.fn(),
  putAccounts: vi.fn(),
  listAccounts: vi.fn(),
  listDomains: vi.fn(),
  mutate: vi.fn(),
  isPending: false,
  mutationFn: undefined as ((variables: unknown) => Promise<unknown>) | undefined,
  onSuccess: undefined as ((result: unknown, variables: unknown) => void) | undefined,
  onError: undefined as ((error: unknown) => void) | undefined,
  onSettled: undefined as (() => void) | undefined,
  queryOptions: undefined as { enabled?: boolean } | undefined,
  categories: { categories: [{ name: '论坛', count: 3 }] } as
    { categories: { name: string; count: number }[] } | undefined,
  accountsHookOptions: undefined as { enabled?: boolean } | undefined,
  accountsData: undefined as { rows: AccountRow[]; total: number } | undefined,
  accountsSuccess: true,
  accountsError: false,
  accountsFetching: false,
  accountsStale: false,
  accountsRefetch: vi.fn().mockResolvedValue(undefined),
  errorStateProps: undefined as Record<string, unknown> | undefined,
  retryOverride: undefined as
    { retrying: boolean; showError: boolean; retry: () => void } | undefined,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  dialogProps: undefined as Record<string, unknown> | undefined,
  contentProps: undefined as Record<string, unknown> | undefined,
  accountDialogProps: undefined as Record<string, unknown> | undefined,
  impactOptions: undefined as ImpactSaveFlowOptions<SiteSaveRequest> | undefined,
  flowState: { checking: false, confirmOpen: false, busy: false },
  flowRequest: vi.fn(),
  flowConfirm: vi.fn(),
  flowCancel: vi.fn(),
  flowClearConfirm: vi.fn(),
  flowSettle: vi.fn(),
  flowReset: vi.fn(),
  flowDispose: vi.fn(),
  // 静态渲染没有客户端状态：按钩子调用顺序保存 useState 的值，让同一测试里的多次
  // 静态渲染看到事件回调写入的错误提示（每次渲染前把计数归零）。
  hookIndex: 0,
  states: new Map<number, unknown>(),
}))

// 只替换 useState；其他 React 钩子沿用真实实现（与域名表单的 SSR 测试方式一致）。
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = mocks.hookIndex++
      if (!mocks.states.has(index)) {
        mocks.states.set(
          index,
          typeof initial === 'function' ? (initial as () => unknown)() : initial,
        )
      }
      const value = mocks.states.get(index)
      const setValue = (next: unknown) => {
        const previous = mocks.states.get(index)
        mocks.states.set(
          index,
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(previous) : next,
        )
      }
      return [value, setValue]
    },
  }
})

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: mocks.invalidate,
    cancelQueries: mocks.cancelQueries,
  }),
  useMutation: (options: {
    mutationFn: (variables: unknown) => Promise<unknown>
    onSuccess: (result: unknown, variables: unknown) => void
    onError: (error: unknown) => void
    onSettled: () => void
  }) => {
    mocks.mutationFn = options.mutationFn
    mocks.onSuccess = options.onSuccess
    mocks.onError = options.onError
    mocks.onSettled = options.onSettled
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
  useQuery: (options: { enabled?: boolean }) => {
    mocks.queryOptions = options
    return { data: mocks.categories }
  },
}))

vi.mock('@/components/accounts/use-account-all', () => ({
  allAccountsQueryKey: ['accounts', 'all'],
  useAccountAllAccounts: (options: { enabled: boolean }) => {
    mocks.accountsHookOptions = options
    return {
      data: mocks.accountsData,
      isSuccess: mocks.accountsSuccess,
      isError: mocks.accountsError,
      isFetching: mocks.accountsFetching,
      isStale: mocks.accountsStale,
      refetch: mocks.accountsRefetch,
    }
  },
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createSite: mocks.create,
  updateSite: mocks.update,
  setSiteAccounts: mocks.putAccounts,
  listAccounts: mocks.listAccounts,
  listDomains: mocks.listDomains,
}))

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

vi.mock('@/components/domains/impact-save-flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/domains/impact-save-flow')>()),
  useImpactSaveFlow: (options: ImpactSaveFlowOptions<SiteSaveRequest>) => {
    mocks.impactOptions = options
    return {
      checking: mocks.flowState.checking,
      confirmOpen: mocks.flowState.confirmOpen,
      impacts: [],
      request: mocks.flowRequest,
      confirm: mocks.flowConfirm,
      cancel: mocks.flowCancel,
      clearConfirm: mocks.flowClearConfirm,
      settle: mocks.flowSettle,
      reset: mocks.flowReset,
      dispose: mocks.flowDispose,
      isBusy: () => mocks.flowState.busy || mocks.flowState.checking || mocks.flowState.confirmOpen,
    }
  },
}))

vi.mock('@/components/accounts/AccountFormDialogCore', () => ({
  AccountFormDialogCore: (props: Record<string, unknown>) => {
    mocks.accountDialogProps = props
    return <div data-stub="account-form-dialog" />
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: { variant?: string; title?: string } & Record<string, unknown>) => {
    mocks.errorStateProps = props
    return (
      <span role="alert" data-stub="query-error-state" data-variant={props.variant}>
        {props.title}
      </span>
    )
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

// Radix 的 Portal 在静态渲染下不渲染内容；用透传替身验证文案与结构，并记录根级与内容的 props。
vi.mock('@/components/ui/dialog', () => {
  const passthrough =
    (tag: string) =>
    ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
      if (tag === 'dialog') mocks.dialogProps = props
      if (tag === 'dialog-content') mocks.contentProps = props
      return <div data-stub={tag}>{children}</div>
    }
  return {
    Dialog: passthrough('dialog'),
    DialogContent: passthrough('dialog-content'),
    DialogHeader: passthrough('dialog-header'),
    DialogTitle: passthrough('dialog-title'),
    DialogDescription: passthrough('dialog-description'),
  }
})

const site: SiteRow = {
  id: 5,
  name: 'V2EX',
  url: 'https://v2ex.com',
  category: '论坛',
  icon_url: null,
  notes: '每天逛逛',
  is_active: true,
}

const createdSite: SiteRow = {
  ...site,
  id: 11,
  name: 'Cloudflare',
  url: 'https://dash.cloudflare.com',
}

const accounts: AccountRow[] = [
  {
    id: 1,
    name: '工作号',
    identifier: 'work@example.com',
    email: null,
    tags: [],
    site_ids: [5],
    sites: [{ id: 5, name: 'V2EX' }],
    password_location: null,
    notes: null,
    is_active: true,
    created_at: '2026-12-12T00:00:00.000Z',
    updated_at: '2026-12-12T00:00:00.000Z',
  },
  {
    id: 2,
    name: null,
    identifier: 'personal@example.com',
    email: null,
    tags: [],
    site_ids: [],
    sites: [],
    password_location: null,
    notes: null,
    is_active: true,
    created_at: '2026-12-12T00:00:00.000Z',
    updated_at: '2026-12-12T00:00:00.000Z',
  },
]

const formValues = {
  name: 'V2EX',
  url: 'https://v2ex.com',
  category: '论坛',
  iconUrl: '',
  notes: '每天逛逛',
}

interface SubmitOverrides {
  values?: typeof formValues
  site?: SiteRow | null
  accountIds?: number[]
  baselineAccountIds?: number[]
  fieldsChanged?: boolean
  rosterEstablished?: boolean
  accountsStatus?: 'loading' | 'error' | 'ready'
}

function submitVariables(overrides: SubmitOverrides = {}) {
  const site = overrides.site ?? null
  const editing = site !== null
  const fieldsChanged = overrides.fieldsChanged ?? true
  const plan = planSiteSave({
    editing,
    fieldsChanged,
    accountIds: overrides.accountIds ?? [],
    baselineAccountIds: editing ? (overrides.baselineAccountIds ?? []) : [],
    rosterEstablished: overrides.rosterEstablished ?? true,
    accountsStatus: overrides.accountsStatus ?? 'ready',
  })
  if (plan.kind === 'blocked') throw new Error(`unexpected blocked plan: ${plan.reason}`)
  return {
    values: overrides.values ?? formValues,
    site,
    writeFields: plan.writeFields,
    putAccountIds: plan.putAccountIds,
  }
}

/** 每次静态渲染重置钩子序号，同一测试内的多次渲染复用已写入的 useState 值。 */
const renderMarkup = (element: ReactNode) => {
  mocks.hookIndex = 0
  return renderToStaticMarkup(element)
}

const renderDialog = (props: Partial<Parameters<typeof SiteFormDialog>[0]> = {}) =>
  renderMarkup(<SiteFormDialog open onOpenChange={vi.fn()} {...props} />)

/** 从 start 处的 <div> 开始扫描，返回配对 </div> 结束后的下标。 */
function divEnd(markup: string, start: number): number {
  const pattern = /<\/?div\b[^>]*>/g
  pattern.lastIndex = start
  let depth = 0
  for (let match = pattern.exec(markup); match; match = pattern.exec(markup)) {
    if (match[0].startsWith('</')) depth -= 1
    else depth += 1
    if (depth === 0) return match.index + match[0].length
  }
  return -1
}

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.cancelQueries.mockReset().mockResolvedValue(undefined)
  mocks.create.mockReset().mockResolvedValue(createdSite)
  mocks.update.mockReset().mockResolvedValue(site)
  mocks.putAccounts.mockReset().mockResolvedValue({ accountIds: [] })
  mocks.listAccounts.mockReset()
  mocks.listDomains.mockReset()
  mocks.mutate.mockClear()
  mocks.accountsRefetch.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  mocks.isPending = false
  mocks.mutationFn = undefined
  mocks.onSuccess = undefined
  mocks.onError = undefined
  mocks.onSettled = undefined
  mocks.queryOptions = undefined
  mocks.categories = { categories: [{ name: '论坛', count: 3 }] }
  mocks.accountsHookOptions = undefined
  mocks.accountsData = { rows: accounts, total: 2 }
  mocks.accountsSuccess = true
  mocks.accountsError = false
  mocks.accountsFetching = false
  mocks.accountsStale = false
  mocks.errorStateProps = undefined
  mocks.retryOverride = undefined
  mocks.dialogProps = undefined
  mocks.contentProps = undefined
  mocks.accountDialogProps = undefined
  mocks.impactOptions = undefined
  mocks.flowState = { checking: false, confirmOpen: false, busy: false }
  mocks.hookIndex = 0
  mocks.states.clear()
})

describe('SiteFormDialog', () => {
  it('renders the create title, all fields with placeholders and the icon preview', () => {
    const markup = renderDialog()

    expect(markup).toContain('新建站点')
    expect(markup).toContain('例如 Cloudflare、V2EX')
    expect(markup).toContain('https://example.com')
    expect(markup).toContain('可选，例如 论坛、工具')
    expect(markup).toContain('可选，留空则自动使用网站图标')
    expect(markup).toContain('取消')
    expect(markup).toContain('新建</button>')
    expect(markup).not.toContain('aria-invalid="true"')
    // 无错误时错误文字的 id 与 aria-describedby 都不出现。
    expect(markup).not.toContain('aria-describedby')
    expect(markup).not.toContain('site-form-name-error')
    // 图标预览始终渲染（名称首字），无图标来源时没有 <img>。
    expect(markup).toContain('rounded-md')
    expect(markup).not.toContain('<img')
  })

  it('renders the edit title and the save button when editing', () => {
    const markup = renderDialog({ site })

    expect(markup).toContain('编辑站点')
    expect(markup).toContain('保存</button>')
    expect(markup).not.toContain('新建站点')
  })

  it('places the optional account field after notes without changing the old field order', () => {
    const markup = renderDialog()

    const notesIndex = markup.indexOf('id="site-form-notes"')
    const accountsIndex = markup.indexOf('账号（选填）')
    expect(notesIndex).toBeGreaterThan(-1)
    expect(accountsIndex).toBeGreaterThan(notesIndex)
    expect(markup).toContain('新建账号')
    expect(markup).toContain('aria-label="添加账号"')
    // 旧字段顺序保持不变。
    const order = [
      'id="site-form-name"',
      'id="site-form-url"',
      'id="site-form-category"',
      'id="site-form-icon-url"',
      'id="site-form-notes"',
    ].map((marker) => markup.indexOf(marker))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('lists existing categories as toggleable shortcut buttons with aria-pressed', () => {
    const markup = renderDialog()

    expect(markup).toContain('role="group"')
    expect(markup).toContain('aria-label="已建分类"')
    expect(markup).toContain('aria-pressed="false"')
    expect(markup).toContain('论坛')
  })

  it('hides the category shortcuts while the categories query fails', () => {
    mocks.categories = undefined
    const markup = renderDialog()

    expect(markup).not.toContain('aria-label="已建分类"')
  })

  it('requests categories and the full account table only while the dialog is open', () => {
    renderDialog()
    expect(mocks.queryOptions?.enabled).toBe(true)
    expect(mocks.accountsHookOptions).toEqual({ enabled: true })

    renderMarkup(<SiteFormDialog open={false} onOpenChange={vi.fn()} />)
    expect(mocks.queryOptions?.enabled).toBe(false)
    expect(mocks.accountsHookOptions).toEqual({ enabled: false })
  })

  it('shows the account-table error with retry when the account query fails', () => {
    mocks.accountsError = true
    mocks.accountsSuccess = false
    const markup = renderDialog()

    expect(markup).toContain('账号列表加载失败。')
    expect(markup).toContain('id="site-form-accounts-error"')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '账号列表加载失败。',
      onRetry: expect.any(Function),
      retrying: false,
    })
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(mocks.accountsRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.accountsRefetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })

  it('passes the manual retrying state and retry callback through to the account picker', () => {
    mocks.accountsError = true
    mocks.accountsSuccess = false
    const retry = vi.fn()
    mocks.retryOverride = { showError: true, retrying: true, retry }
    const markup = renderDialog()

    expect(markup).toContain('账号列表加载失败。')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '账号列表加载失败。',
      retrying: true,
    })
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(retry).toHaveBeenCalledTimes(1)
    expect(mocks.accountsRefetch).not.toHaveBeenCalled()
  })

  it('locks account actions while editing and stale cached accounts are refetching', () => {
    mocks.accountsFetching = true
    mocks.accountsStale = true
    const markup = renderDialog({ site })

    expect(markup).toContain('加载中…')
    expect(markup).not.toContain('账号列表加载失败。')
    const newAccount = markup.match(/<button[^>]*>新建账号<\/button>/)?.[0] ?? ''
    expect(newAccount).toContain('aria-disabled="true"')
    expect(newAccount).not.toContain('disabled=""')
  })

  it('keeps account actions locked while editing until the baseline is established', () => {
    const markup = renderDialog({ site })

    // 静态首帧还没有机会跑建立基准的 effect，整表就绪也必须等基准建好再放行。
    expect(markup).toContain('加载中…')
    const newAccount = markup.match(/<button[^>]*>新建账号<\/button>/)?.[0] ?? ''
    expect(newAccount).toContain('aria-disabled="true"')
  })

  it('locks account actions while editing after the account table fails to load', () => {
    mocks.accountsError = true
    mocks.accountsSuccess = false
    const markup = renderDialog({ site })

    expect(markup).toContain('账号列表加载失败。')
    const newAccount = markup.match(/<button[^>]*>新建账号<\/button>/)?.[0] ?? ''
    expect(newAccount).toContain('aria-disabled="true"')
  })

  it('does not lock new-account creation on a new site while the account table fails', () => {
    mocks.accountsError = true
    mocks.accountsSuccess = false
    const markup = renderDialog()

    expect(markup).toContain('账号列表加载失败。')
    const newAccount = markup.match(/<button[^>]*>新建账号<\/button>/)?.[0] ?? ''
    expect(newAccount).not.toContain('aria-disabled')
  })

  it('creates a site with trimmed fields and null empty optionals, then invalidates both queries', async () => {
    renderDialog()
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.(
      submitVariables({
        values: {
          name: '  V2EX  ',
          url: '  https://v2ex.com  ',
          category: '  论坛  ',
          iconUrl: '',
          notes: '',
        },
      }),
    )

    expect(mocks.create).toHaveBeenCalledWith({
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '论坛',
      icon_url: null,
      notes: null,
    })
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })
  })

  it('updates the edited site in place with the same body shape', async () => {
    renderDialog({ site })
    await mocks.mutationFn?.(
      submitVariables({
        site,
        values: {
          name: 'V2EX',
          url: 'https://v2ex.com',
          category: '工具',
          iconUrl: '',
          notes: '',
        },
      }),
    )

    expect(mocks.update).toHaveBeenCalledWith(5, {
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '工具',
      icon_url: null,
      notes: null,
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })
})

describe('SiteFormDialog account roster saving', () => {
  it('creates the site first and then puts the roster, invalidating site and account caches', async () => {
    renderDialog()
    const result = await mocks.mutationFn?.(submitVariables({ accountIds: [2, 1] }))

    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).toHaveBeenCalledWith(11, { account_ids: [2, 1] })
    expect(mocks.create.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.putAccounts.mock.invocationCallOrder[0],
    )
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
    // 首次创建并关联账号也要刷新域名缓存：通用账号从 [] 变为 [S] 会清掉域名上不合规的账号列。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    // 缓存失效发生在 PUT 之后。
    expect(mocks.putAccounts.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.invalidate.mock.invocationCallOrder[0],
    )
    expect(result).toMatchObject({ kind: 'saved', row: createdSite })
  })

  it('skips the roster PUT when creating with an empty roster and leaves domains untouched', async () => {
    renderDialog()
    await mocks.mutationFn?.(submitVariables())

    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledTimes(2)
  })

  it('updates changed site fields before putting a changed roster and keeps the order', async () => {
    renderDialog({ site })
    const result = await mocks.mutationFn?.(
      submitVariables({
        site,
        accountIds: [1, 2],
        baselineAccountIds: [1],
        fieldsChanged: true,
      }),
    )

    expect(mocks.update).toHaveBeenCalledWith(5, {
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '论坛',
      icon_url: null,
      notes: '每天逛逛',
    })
    expect(mocks.putAccounts).toHaveBeenCalledWith(5, { account_ids: [1, 2] })
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.putAccounts.mock.invocationCallOrder[0],
    )
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
    // 只新增账号同样会触发账号 site_ids 变化，必须失效域名缓存。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(result).toMatchObject({ kind: 'saved', row: site })
  })

  it('puts only the roster when site fields are unchanged and still refreshes site counts', async () => {
    renderDialog({ site })
    const result = await mocks.mutationFn?.(
      submitVariables({
        site,
        accountIds: [1],
        baselineAccountIds: [],
        fieldsChanged: false,
      }),
    )

    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.putAccounts).toHaveBeenCalledWith(5, { account_ids: [1] })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
    // 站点字段没改也要让正在展示的站点列表重新取数刷新账号数。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    // 只新增账号也要失效域名缓存。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(result).toMatchObject({ kind: 'saved', row: site })
  })

  it('updates site fields without a PUT when the roster is unchanged', async () => {
    renderDialog({ site })
    const result = await mocks.mutationFn?.(
      submitVariables({
        site,
        accountIds: [1],
        baselineAccountIds: [1],
        fieldsChanged: true,
      }),
    )

    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(result).toMatchObject({ kind: 'saved', row: site })
  })

  it('closes as unchanged without any request when neither fields nor roster changed', async () => {
    renderDialog({ site })
    const result = await mocks.mutationFn?.(
      submitVariables({
        site,
        accountIds: [1],
        baselineAccountIds: [1],
        fieldsChanged: false,
      }),
    )

    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(result).toEqual({ kind: 'unchanged' })
  })

  it('saves only site fields when the roster is untouched even if the account table failed', async () => {
    renderDialog({ site })
    const result = await mocks.mutationFn?.(
      submitVariables({
        site,
        accountIds: [],
        baselineAccountIds: [],
        accountsStatus: 'error',
        fieldsChanged: true,
      }),
    )

    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(result).toMatchObject({ kind: 'saved' })
  })

  it('invalidates domains for a removal-only roster PUT too', async () => {
    renderDialog({ site })
    await mocks.mutationFn?.(
      submitVariables({
        site,
        accountIds: [1],
        baselineAccountIds: [1, 3],
        fieldsChanged: false,
      }),
    )

    expect(mocks.putAccounts).toHaveBeenCalledWith(5, { account_ids: [1] })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
  })

  it('closes with an error toast and refreshes affected caches when the roster PUT is rejected', async () => {
    const error = new ApiError(400, 'invalid_input', [
      { path: 'account_ids', message: '所选账号不存在' },
    ])
    mocks.putAccounts.mockRejectedValueOnce(error)
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })
    const variables = submitVariables({ accountIds: [2], baselineAccountIds: [] })
    const result = await mocks.mutationFn?.(variables)

    expect(result).toMatchObject({
      kind: 'roster_save_failed',
      siteOutcome: 'created',
      row: null,
      error,
    })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
    // PUT 失败也可能已部分生效，仍要失效域名缓存。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.onSuccess?.(result, variables)
    expect(mocks.toastError).toHaveBeenCalledWith(
      '站点已创建，但账号没能关联上',
      expect.objectContaining({
        description: expect.stringContaining('所选账号不存在'),
        duration: 6000,
      }),
    )
    expect(mocks.toastError).toHaveBeenCalledWith(
      '站点已创建，但账号没能关联上',
      expect.objectContaining({
        description: expect.stringContaining('请编辑这个站点重新选择账号'),
      }),
    )
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes with a missing-site toast on a roster PUT 404 and never passes the stale row back', async () => {
    const error = new ApiError(404, 'not_found')
    mocks.putAccounts.mockRejectedValueOnce(error)
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ site, onOpenChange, onUpdated })
    const variables = submitVariables({
      site,
      accountIds: [2],
      baselineAccountIds: [],
      fieldsChanged: false,
    })
    const result = await mocks.mutationFn?.(variables)

    expect(result).toEqual({ kind: 'accounts_not_found' })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.onSuccess?.(result, variables)
    expect(onUpdated).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      '站点已不存在，账号名单未能保存',
      expect.objectContaining({ duration: 6000 }),
    )
    for (const [title, options] of mocks.toastError.mock.calls as [
      string,
      { description?: string },
    ][]) {
      expect(title).not.toContain('已保存')
      expect(title).not.toContain('已创建')
      expect(options.description ?? '').not.toContain('请编辑')
      expect(options.description ?? '').not.toContain('已保存')
    }
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes with a missing-site toast when the roster PUT 404s after creating the site', async () => {
    const error = new ApiError(404, 'not_found')
    mocks.putAccounts.mockRejectedValueOnce(error)
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ onOpenChange, onUpdated })
    const variables = submitVariables({ accountIds: [2], baselineAccountIds: [] })
    const result = await mocks.mutationFn?.(variables)

    expect(result).toEqual({ kind: 'accounts_not_found' })
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.onSuccess?.(result, variables)
    expect(onUpdated).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      '站点已不存在，账号名单未能保存',
      expect.objectContaining({ duration: 6000 }),
    )
    const [, options] = mocks.toastError.mock.calls[0] as [string, { description?: string }]
    expect(options.description ?? '').not.toContain('请编辑')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('does not claim site fields were saved when only the roster PUT failed while editing', async () => {
    const error = new ApiError(400, 'invalid_input', [
      { path: 'account_ids', message: '所选账号不存在' },
    ])
    mocks.putAccounts.mockRejectedValueOnce(error)
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ site, onOpenChange, onUpdated })
    const variables = submitVariables({
      site,
      accountIds: [1, 2],
      baselineAccountIds: [1],
      fieldsChanged: false,
    })
    const result = await mocks.mutationFn?.(variables)

    expect(mocks.update).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      kind: 'roster_save_failed',
      siteOutcome: 'none',
      row: null,
      error,
    })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.onSuccess?.(result, variables)
    expect(onUpdated).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      '账号名单保存失败',
      expect.objectContaining({
        description: expect.stringContaining('所选账号不存在'),
        duration: 6000,
      }),
    )
    expect(mocks.toastError).toHaveBeenCalledWith(
      '账号名单保存失败',
      expect.objectContaining({
        description: expect.stringContaining('请编辑这个站点重新选择账号'),
      }),
    )
    const [title] = mocks.toastError.mock.calls[0] as [string]
    expect(title).not.toContain('站点信息已保存')
    expect(title).not.toContain('站点已创建')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the updated-site wording and syncs the updated row when both field and roster PUTs fail partially', async () => {
    const error = new ApiError(400, 'invalid_input', [
      { path: 'account_ids', message: '所选账号不存在' },
    ])
    mocks.putAccounts.mockRejectedValueOnce(error)
    const updated = { ...site, name: 'V2EX 新名' }
    mocks.update.mockResolvedValueOnce(updated)
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ site, onOpenChange, onUpdated })
    const variables = submitVariables({
      site,
      values: { ...formValues, name: 'V2EX 新名' },
      accountIds: [1, 2],
      baselineAccountIds: [1],
      fieldsChanged: true,
    })
    const result = await mocks.mutationFn?.(variables)

    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({
      kind: 'roster_save_failed',
      siteOutcome: 'updated',
      row: updated,
      error,
    })

    mocks.onSuccess?.(result, variables)
    expect(onUpdated).toHaveBeenCalledWith(updated)
    expect(mocks.toastError).toHaveBeenCalledWith(
      '站点信息已保存，但账号没能关联上',
      expect.objectContaining({
        description: expect.stringContaining('所选账号不存在'),
        duration: 6000,
      }),
    )
    expect(mocks.toastError).toHaveBeenCalledWith(
      '站点信息已保存，但账号没能关联上',
      expect.objectContaining({
        description: expect.stringContaining('请编辑这个站点重新选择账号'),
      }),
    )
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the dialog open and skips the roster PUT when saving the site itself fails', async () => {
    const siteError = new ApiError(409, 'duplicate_name')
    mocks.create.mockRejectedValueOnce(siteError)
    renderDialog()

    await expect(mocks.mutationFn?.(submitVariables({ accountIds: [1] }))).rejects.toBe(siteError)
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()

    // 站点 404 说明目标已被别处删除：刷新受影响的缓存，错误仍留在弹窗内。
    const notFound = new ApiError(404, 'not_found')
    mocks.update.mockRejectedValueOnce(notFound)
    const onOpenChange = vi.fn()
    renderDialog({ site, onOpenChange })
    await expect(mocks.mutationFn?.(submitVariables({ site }))).rejects.toBe(notFound)
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    mocks.onError?.(notFound)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('SiteFormDialog result notifications', () => {
  it('notifies, syncs the edited row and closes on save success', () => {
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ site, onOpenChange, onUpdated })
    const variables = submitVariables({ site })

    mocks.onSuccess?.({ kind: 'saved', row: site }, variables)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已保存「V2EX」的修改', { duration: 4000 })
    expect(onUpdated).toHaveBeenCalledWith(site)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('notifies create success without syncing a row and closes', () => {
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ onOpenChange, onUpdated })
    const variables = submitVariables()

    mocks.onSuccess?.({ kind: 'saved', row: createdSite }, variables)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建站点「Cloudflare」', {
      duration: 4000,
    })
    expect(onUpdated).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('reports the server-created row through onCreated exactly once', () => {
    const onOpenChange = vi.fn()
    const onCreated = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ onOpenChange, onCreated, onUpdated })
    const variables = submitVariables()

    mocks.onSuccess?.({ kind: 'saved', row: createdSite }, variables)
    // 同一轮迟到/重复的成功通知不会再触发一次新建回调。
    mocks.onSuccess?.({ kind: 'saved', row: createdSite }, variables)

    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onCreated).toHaveBeenCalledWith(createdSite)
    expect(onUpdated).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('does not call onCreated for edits, cancels, failures or partial roster failures', () => {
    const onCreated = vi.fn()

    // 取消关闭。
    renderDialog({ onCreated })
    ;(mocks.dialogProps?.onOpenChange as (next: boolean) => void)(false)
    expect(onCreated).not.toHaveBeenCalled()

    // 编辑成功。
    renderDialog({ site, onCreated })
    mocks.onSuccess?.({ kind: 'saved', row: site }, submitVariables({ site }))
    expect(onCreated).not.toHaveBeenCalled()

    // 创建失败（请求错误）。
    renderDialog({ onCreated })
    mocks.onError?.(new ApiError(409, 'duplicate_name'))
    expect(onCreated).not.toHaveBeenCalled()

    // 无改动、名单 404、站点已创建但账号名单保存失败都不算新建成功。
    renderDialog({ onCreated })
    const variables = submitVariables()
    mocks.onSuccess?.({ kind: 'unchanged' }, variables)
    mocks.onSuccess?.({ kind: 'accounts_not_found' }, variables)
    mocks.onSuccess?.(
      {
        kind: 'roster_save_failed',
        siteOutcome: 'created',
        row: null,
        error: new ApiError(400, 'invalid_input'),
      },
      variables,
    )
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('closes silently when nothing changed', () => {
    const onOpenChange = vi.fn()
    renderDialog({ site, onOpenChange })

    mocks.onSuccess?.({ kind: 'unchanged' }, submitVariables({ site }))
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe('SiteFormDialog nested new-account dialog', () => {
  it('renders the nested dialog outside the outer form and passes the current site for edit', () => {
    const markup = renderDialog({ site })

    expect(mocks.accountDialogProps?.createSiteId).toBe(5)
    expect(mocks.accountDialogProps?.nested).toBe(true)
    expect(mocks.accountDialogProps?.open).toBe(false)
    // 替身按 props 渲染：嵌套弹窗节点在外层 </form> 之后，提交事件不会冒泡到外层表单。
    expect(markup.indexOf('data-stub="account-form-dialog"')).toBeGreaterThan(
      markup.lastIndexOf('</form>'),
    )
  })

  it('does not preselect a site when creating a new site', () => {
    renderDialog()
    expect(mocks.accountDialogProps?.createSiteId).toBeUndefined()
    expect(mocks.accountDialogProps?.nested).toBe(true)
  })

  it('keeps the outer draft intact when the nested dialog cancels, and returns focus to its button', () => {
    const onOpenChange = vi.fn()
    renderDialog({ site, onOpenChange })
    const nestedOpenChange = mocks.accountDialogProps?.onOpenChange as (next: boolean) => void

    nestedOpenChange(false)
    expect(onOpenChange).not.toHaveBeenCalled()
    // 打开嵌套弹窗也不会触发外层关闭。
    nestedOpenChange(true)
    expect(onOpenChange).not.toHaveBeenCalled()

    const preventDefault = vi.fn()
    const onCloseAutoFocus = mocks.accountDialogProps?.onCloseAutoFocus as (event: {
      preventDefault: () => void
    }) => void
    onCloseAutoFocus({ preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })
})

describe('SiteFormDialog save error placement', () => {
  const scrollMarker = '<div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">'
  const message = '保存失败（unavailable）'

  it('places save errors outside the scroll area above the actions in create, edit and quick-create modes', () => {
    const variants: Partial<Parameters<typeof SiteFormDialog>[0]>[] = [
      {},
      { site },
      { quickCreate: true },
    ]
    for (const props of variants) {
      mocks.states.clear()
      const initial = renderDialog(props)
      // 正常时提示返回 null：不出现空壳角色或错误文案。
      expect(initial).not.toContain('role="alert"')
      expect(initial).not.toContain('保存失败')

      mocks.onError?.(new ApiError(503, 'unavailable'))
      const markup = renderDialog(props)

      const scrollStart = markup.indexOf(scrollMarker)
      expect(scrollStart).toBeGreaterThan(-1)
      const scrollEnd = divEnd(markup, scrollStart)
      expect(scrollEnd).toBeGreaterThan(scrollStart)

      const alertStart = markup.indexOf('role="alert"')
      expect(alertStart).toBeGreaterThan(scrollEnd)
      const alertEnd = markup.indexOf('</div>', alertStart)
      expect(alertEnd).toBeGreaterThan(alertStart)
      expect(markup.indexOf('取消</button>')).toBeGreaterThan(alertEnd)
      expect(markup.indexOf('type="submit"')).toBeGreaterThan(alertEnd)

      const alertTag = markup.match(/<div[^>]*role="alert"[^>]*>/)?.[0] ?? ''
      expect(alertTag).toContain('max-h-[min(6rem,calc(100dvh_-_10rem))]')
      expect(alertTag).toContain('overflow-y-auto')
      const alertSnippet = markup.slice(alertStart, alertEnd)
      expect(alertSnippet).toContain('wrap-anywhere')
      expect(alertSnippet).toContain('whitespace-pre-wrap')
      // 提示只出现一次，主滚动区内不再重复渲染。
      expect(markup.match(/role="alert"/g)).toHaveLength(1)
      expect(markup.match(new RegExp(message, 'g'))).toHaveLength(1)
    }
  })
})

describe('SiteFormDialog quick create mode', () => {
  it('hides the whole account area, skips the account table query and keeps the site fields', () => {
    mocks.accountsError = true
    mocks.accountsSuccess = false
    const markup = renderDialog({ quickCreate: true })

    expect(markup).toContain('新建站点')
    expect(markup).toContain('id="site-form-name"')
    expect(markup).toContain('id="site-form-url"')
    expect(markup).toContain('id="site-form-category"')
    expect(markup).toContain('aria-label="已建分类"')
    expect(markup).toContain('id="site-form-icon-url"')
    expect(markup).toContain('id="site-form-notes"')
    expect(markup).not.toContain('账号（选填）')
    expect(markup).not.toContain('新建账号')
    expect(markup).not.toContain('site-form-accounts')
    expect(markup).not.toContain('账号列表加载失败。')
    expect(markup).not.toContain('data-stub="account-form-dialog"')
    expect(mocks.accountDialogProps).toBeUndefined()
    expect(mocks.accountsHookOptions).toEqual({ enabled: false })
  })

  it('creates only the site, cancels the stale table fetch, and refreshes after onCreated', async () => {
    const onCreated = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ quickCreate: true, onCreated, onUpdated })
    const variables = submitVariables({ accountIds: [1] })

    const result = await mocks.mutationFn?.(variables)

    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(mocks.cancelQueries).toHaveBeenCalledWith({
      queryKey: unfilteredCardSitesQueryKey,
      exact: true,
    })
    // 刷新在成功回调里、记录同步基线之后才启动。
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(result).toMatchObject({ kind: 'saved', row: createdSite })

    mocks.onSuccess?.(result, variables)
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onCreated).toHaveBeenCalledWith(createdSite)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: siteCategoriesQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(onCreated.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.invalidate.mock.invocationCallOrder[0],
    )
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('waits for the stale unfiltered table fetch cancellation before reporting success', async () => {
    const cancel = deferred<void>()
    mocks.cancelQueries.mockReturnValueOnce(cancel.promise)
    const onCreated = vi.fn()
    renderDialog({ quickCreate: true, onCreated })
    const variables = submitVariables()

    const pending = mocks.mutationFn?.(variables)
    let settled = false
    void pending?.then(() => {
      settled = true
    })
    await flush()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(settled).toBe(false)

    cancel.resolve()
    const result = await pending
    expect(result).toMatchObject({ kind: 'saved', row: createdSite })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('reports the created row without waiting for whole-table cache refreshes to finish', async () => {
    const pending = deferred<void>()
    mocks.invalidate.mockImplementationOnce(() => pending.promise)
    const onCreated = vi.fn()
    renderDialog({ quickCreate: true, onCreated })
    const variables = submitVariables()

    const result = await mocks.mutationFn?.(variables)

    expect(result).toMatchObject({ kind: 'saved', row: createdSite })
    expect(mocks.invalidate).not.toHaveBeenCalled()
    mocks.onSuccess?.(result, variables)
    expect(onCreated).toHaveBeenCalledWith(createdSite)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey })
    pending.resolve()
    await flush()
  })

  it('keeps onCreated untouched when quick create fails', async () => {
    const error = new ApiError(409, 'duplicate_name')
    mocks.create.mockRejectedValueOnce(error)
    const onCreated = vi.fn()
    renderDialog({ quickCreate: true, onCreated })

    await expect(mocks.mutationFn?.(submitVariables())).rejects.toBe(error)
    mocks.onError?.(error)

    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('ignores quick create while editing a site', () => {
    const markup = renderDialog({ site, quickCreate: true })

    expect(markup).toContain('编辑站点')
    expect(markup).toContain('账号（选填）')
    expect(mocks.accountsHookOptions).toEqual({ enabled: true })
  })
})

describe('SiteFormDialog pending state', () => {
  it('locks text fields with readOnly and category shortcuts with aria-disabled while checking', () => {
    mocks.flowState.checking = true
    const markup = renderDialog({ site })
    const element = (marker: string) => markup.match(new RegExp(`<[^>]*${marker}[^>]*>`))?.[0] ?? ''

    for (const id of [
      'site-form-name',
      'site-form-url',
      'site-form-category',
      'site-form-icon-url',
      'site-form-notes',
    ]) {
      const field = element(`id="${id}"`)
      expect(field).toContain('readOnly=""')
      expect(field).not.toContain('disabled=""')
    }
    const category = element('title="论坛"')
    expect(category).toContain('aria-disabled="true"')
    expect(category).not.toContain('disabled=""')
    const newAccount = markup.match(/<button[^>]*>新建账号<\/button>/)?.[0] ?? ''
    expect(newAccount).toContain('aria-disabled="true"')
  })

  it('keeps the draft locked while the impact confirmation is open', () => {
    mocks.flowState.confirmOpen = true
    const markup = renderDialog({ site })

    expect(markup.match(/<[^>]*id="site-form-name"[^>]*>/)?.[0] ?? '').toContain('readOnly=""')
  })

  it('uses aria-disabled and intercepts close attempts while saving', () => {
    mocks.isPending = true
    const onOpenChange = vi.fn()
    const markup = renderDialog({ site, onOpenChange })

    expect(markup).toContain('保存中…')
    expect(mocks.contentProps?.closeDisabled).toBe(true)
    // 取消、保存、新建账号与移除按钮都用 aria-disabled，不把焦点所在的控件置为原生 disabled。
    expect(markup.match(/aria-disabled="true"/g)?.length).toBeGreaterThanOrEqual(2)
    const preventEscape = vi.fn()
    const preventOutside = vi.fn()
    ;(mocks.contentProps?.onEscapeKeyDown as (event: { preventDefault: () => void }) => void)({
      preventDefault: preventEscape,
    })
    ;(mocks.contentProps?.onInteractOutside as (event: { preventDefault: () => void }) => void)({
      preventDefault: preventOutside,
    })
    expect(preventEscape).toHaveBeenCalledTimes(1)
    expect(preventOutside).toHaveBeenCalledTimes(1)

    ;(mocks.dialogProps?.onOpenChange as (next: boolean) => void)(false)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('forwards user close requests through the root guard when idle', () => {
    const onOpenChange = vi.fn()
    renderDialog({ site, onOpenChange })

    ;(mocks.dialogProps?.onOpenChange as (next: boolean) => void)(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function makeDomain(overrides: Partial<DomainRow> = {}): DomainRow {
  return {
    id: 1,
    name: 'alpha.example.com',
    expires_on: '2030-01-01',
    notes: null,
    tags: [],
    registered_on: null,
    registrar_site_id: null,
    registrar_account_id: null,
    dns_site_id: null,
    dns_account_id: null,
    is_free: false,
    purchase_amount: null,
    purchase_currency: null,
    renewal_amount: null,
    renewal_currency: null,
    registrar_site: null,
    registrar_account: null,
    dns_site: null,
    dns_account: null,
    status: 'active',
    ...overrides,
  }
}

type AccountPage = { accounts: AccountRow[]; total: number; page: number; pageSize: number }
type DomainPage = { domains: DomainRow[]; total: number; page: number; pageSize: number }

const accountsPage = (rows: AccountRow[] = accounts): AccountPage => ({
  accounts: rows,
  total: rows.length,
  page: 1,
  pageSize: 100,
})

const domainsPage = (rows: DomainRow[]): DomainPage => ({
  domains: rows,
  total: rows.length,
  page: 1,
  pageSize: 100,
})

describe('SiteFormDialog impact save wiring', () => {
  function setupFlow(props: Partial<Parameters<typeof SiteFormDialog>[0]> = {}) {
    renderDialog(props)
    if (!mocks.impactOptions) throw new Error('missing impact flow options')
    let savePromise: Promise<unknown> | undefined
    mocks.mutate.mockImplementation((variables: unknown) => {
      savePromise = mocks.mutationFn?.(variables)
    })
    const options = mocks.impactOptions
    const flow = createImpactSaveFlow({
      check: options.check,
      save: options.save,
      onCheckFailed: options.onCheckFailed,
      onCheckingChange: vi.fn(),
      onConfirmNeeded: vi.fn(),
      onConfirmClosed: vi.fn(),
    })
    return { flow, savePromise: () => savePromise }
  }

  function createPlan(accountIds: number[]) {
    const plan = planSiteSubmit({
      editing: false,
      site: null,
      values: formValues,
      fieldsChanged: true,
      accountIds,
      baselineAccountIds: [],
      rosterEstablished: true,
      accountsStatus: 'ready',
    })
    if (plan.kind !== 'check') throw new Error(`expected check plan, got ${plan.kind}`)
    return plan.request
  }

  const genericAccountHit = makeDomain({
    id: 71,
    name: 'generic.example.com',
    registrar_account_id: 2,
    registrar_site_id: 5,
    registrar_account: { id: 2, name: null, identifier: 'personal@example.com' },
  })

  it('does not POST before confirmation for a new site with an impacted generic account', async () => {
    const accountsPending = deferred<AccountPage>()
    const domainsPending = deferred<DomainPage>()
    mocks.listAccounts.mockReturnValueOnce(accountsPending.promise)
    mocks.listDomains.mockReturnValueOnce(domainsPending.promise)
    const { flow } = setupFlow()
    const request = createPlan([2])

    flow.request(request)
    expect(flow.isBusy()).toBe(true)
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()

    accountsPending.resolve(accountsPage())
    await flush()
    // 账号列表已返回但域名检查仍在途：依然不能先创建站点。
    expect(mocks.create).not.toHaveBeenCalled()

    domainsPending.resolve(domainsPage([genericAccountHit]))
    await flush()
    // 有影响时停在确认，确认前没有任何 POST。
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()

    flow.cancel()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()
  })

  it('creates the new site and puts its roster once after confirming impacts', async () => {
    mocks.listAccounts.mockResolvedValueOnce(accountsPage())
    mocks.listDomains.mockResolvedValueOnce(domainsPage([genericAccountHit]))
    const { flow, savePromise } = setupFlow()
    const request = createPlan([2])

    flow.request(request)
    await flush()
    expect(mocks.create).not.toHaveBeenCalled()

    flow.confirm()
    flow.confirm()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    await savePromise()
    await flush()
    // 确认后只创建一次，随后 PUT 一次名单。
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledWith({
      name: 'V2EX',
      url: 'https://v2ex.com',
      category: '论坛',
      icon_url: null,
      notes: '每天逛逛',
    })
    expect(mocks.putAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).toHaveBeenCalledWith(11, { account_ids: [2] })
    expect(mocks.create.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.putAccounts.mock.invocationCallOrder[0],
    )
    flow.settle()
  })

  it('pauses a no-impact new site during the account check, then writes exactly once', async () => {
    const pending = deferred<AccountPage>()
    mocks.listAccounts.mockReturnValueOnce(pending.promise)
    const { flow, savePromise } = setupFlow()
    const request = createPlan([1])

    flow.request(request)
    flow.request(request)
    expect(mocks.listAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.create).not.toHaveBeenCalled()

    pending.resolve(accountsPage())
    await flush()
    await savePromise()
    await flush()

    expect(mocks.listDomains).not.toHaveBeenCalled()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).toHaveBeenCalledWith(11, { account_ids: [1] })
    flow.settle()
  })

  it('writes nothing when the check fails and completes once on retry', async () => {
    mocks.listAccounts
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(accountsPage())
    mocks.listDomains.mockResolvedValueOnce(domainsPage([genericAccountHit]))
    const { flow, savePromise } = setupFlow()
    const request = createPlan([2])

    flow.request(request)
    await flush()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(flow.isBusy()).toBe(false)

    flow.request(request)
    await flush()
    expect(mocks.create).not.toHaveBeenCalled()
    flow.confirm()
    await savePromise()
    await flush()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.putAccounts).toHaveBeenCalledTimes(1)
    flow.settle()
  })

  it('invalidates the all-accounts cache when the server roster drifted from the baseline', async () => {
    const editingSite = site
    const requestPlan = planSiteSubmit({
      editing: true,
      site: editingSite,
      values: initialFormValues(editingSite),
      fieldsChanged: false,
      accountIds: [],
      baselineAccountIds: [2],
      rosterEstablished: true,
      accountsStatus: 'ready',
    })
    if (requestPlan.kind !== 'check')
      throw new Error(`expected check plan, got ${requestPlan.kind}`)
    // 服务端当前站点 5 的名单是账号 1，而打开时的基准记的是账号 2。
    mocks.listAccounts.mockResolvedValueOnce(accountsPage())
    const { flow } = setupFlow({ site: editingSite })

    flow.request(requestPlan.request)
    await flush()

    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: ['accounts', 'all'] })
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.putAccounts).not.toHaveBeenCalled()
    expect(flow.isBusy()).toBe(false)
  })
})
