import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  domainsQueryKey,
  sitesQueryKey,
} from '@/api'
import type { AccountRow, DomainRow } from '@/api'
import { ApiError } from '@/api/client'
import { createImpactSaveFlow } from '@/components/domains/impact-save-flow'
import type { ImpactSaveFlowOptions } from '@/components/domains/impact-save-flow'
import { AccountFormDialog } from '../AccountFormDialog'
import { initialFormValues, planAccountEditSubmit } from '../account-form'
import type { AccountFormValues, AccountSaveRequest } from '../account-form'
import { allAccountsQueryKey } from '../use-account-all'
import { makeAccount } from './account-fixture'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  cancelQueries: vi.fn().mockResolvedValue(undefined),
  create: vi.fn().mockResolvedValue({ id: 1 }),
  update: vi.fn().mockResolvedValue({ id: 1 }),
  mutate: vi.fn(),
  isPending: false,
  networkMode: undefined as string | undefined,
  mutationFn: undefined as ((variables: unknown) => Promise<unknown>) | undefined,
  onSuccess: undefined as ((row: AccountRow, variables: unknown) => void) | undefined,
  onError: undefined as ((error: unknown, variables: unknown) => void) | undefined,
  queryOptionsList: [] as { queryKey?: readonly unknown[]; enabled?: boolean }[],
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  dialogProps: undefined as Record<string, unknown> | undefined,
  contentProps: undefined as Record<string, unknown> | undefined,
  siteDialogProps: undefined as Record<string, unknown> | undefined,
  errorStateProps: undefined as Record<string, unknown> | undefined,
  tags: { tags: [{ name: 'work', count: 2 }] } as
    { tags: { name: string; count: number }[] } | undefined,
  tagsError: false,
  tagsRefetch: vi.fn().mockResolvedValue(undefined),
  sites: undefined as
    { sites: { id: number; name: string; is_active: boolean }[]; total: number } | undefined,
  sitesError: false,
  sitesRefetch: vi.fn().mockResolvedValue(undefined),
  listDomains: vi.fn(),
  listAccounts: vi.fn(),
  impactOptions: undefined as ImpactSaveFlowOptions<AccountSaveRequest> | undefined,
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
    getQueryState: () => undefined,
    getQueryCache: () => ({ subscribe: () => () => {} }),
  }),
  useMutation: (options: {
    networkMode?: string
    mutationFn: (variables: unknown) => Promise<unknown>
    onSuccess: (row: AccountRow, variables: unknown) => void
    onError: (error: unknown, variables: unknown) => void
  }) => {
    mocks.networkMode = options.networkMode
    mocks.mutationFn = options.mutationFn
    mocks.onSuccess = options.onSuccess
    mocks.onError = options.onError
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
  // 标签候选与整表站点共用一个 mock 的 useQuery：按缓存键里是否含 'sites' 区分结果。
  useQuery: (options: { queryKey?: readonly unknown[]; enabled?: boolean }) => {
    mocks.queryOptionsList.push(options)
    if (options.queryKey?.includes('sites')) {
      return { data: mocks.sites, isError: mocks.sitesError, refetch: mocks.sitesRefetch }
    }
    return { data: mocks.tags, isError: mocks.tagsError, refetch: mocks.tagsRefetch }
  },
}))
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createAccount: mocks.create,
  updateAccount: mocks.update,
  listDomains: mocks.listDomains,
  listAccounts: mocks.listAccounts,
}))

vi.mock('@/components/domains/impact-save-flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/domains/impact-save-flow')>()),
  useImpactSaveFlow: (options: ImpactSaveFlowOptions<AccountSaveRequest>) => {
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

vi.mock('@/components/sites/SiteFormDialog', () => ({
  SiteFormDialog: (props: Record<string, unknown>) => {
    mocks.siteDialogProps = props
    return <div data-stub="site-form-dialog" />
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: { variant?: string; title?: string } & Record<string, unknown>) => {
    mocks.errorStateProps = props
    return (
      <div role="alert" data-stub="query-error-state" data-variant={props.variant}>
        {props.title}
      </div>
    )
  },
}))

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

const account = makeAccount({
  id: 5,
  email: 'dev@example.com',
  tags: ['work'],
  password_location: '1Password / 工作保险库',
  notes: '每天逛逛',
})

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.cancelQueries.mockClear()
  mocks.create.mockClear()
  mocks.update.mockClear()
  mocks.create.mockResolvedValue({ id: 1 })
  mocks.mutate.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.toastError.mockClear()
  mocks.sitesRefetch.mockClear()
  mocks.tagsError = false
  mocks.tagsRefetch.mockClear()
  mocks.isPending = false
  mocks.networkMode = undefined
  mocks.mutationFn = undefined
  mocks.onSuccess = undefined
  mocks.onError = undefined
  mocks.dialogProps = undefined
  mocks.contentProps = undefined
  mocks.siteDialogProps = undefined
  mocks.errorStateProps = undefined
  mocks.queryOptionsList = []
  mocks.sites = undefined
  mocks.sitesError = false
  mocks.impactOptions = undefined
  mocks.flowState = { checking: false, confirmOpen: false, busy: false }
  mocks.listDomains.mockReset()
  mocks.listAccounts.mockReset()
  mocks.hookIndex = 0
  mocks.states.clear()
})

/** 每次静态渲染重置钩子序号，同一测试内的多次渲染复用已写入的 useState 值。 */
const renderMarkup = (element: ReactNode) => {
  mocks.hookIndex = 0
  return renderToStaticMarkup(element)
}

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

/**
 * 静态渲染不跑打开 effect，roundRef 停在初始值 0；
 * 回调级别的用例都以 round: 0 表示「当前轮」，round: 7 表示「上一轮的迟到响应」。
 */
const currentRound = 0
const staleRound = 7

describe('AccountFormDialog', () => {
  it('renders the create title, all fields with placeholders and the password-location hint', () => {
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('新建账号')
    expect(markup).toContain('例如 GitHub 工作号')
    expect(markup).toContain('网站上的用户名、邮箱或手机号')
    expect(markup).toContain('可与登录账号不同')
    expect(markup).toContain('例如 Bitwarden → 工作 / 网站登录')
    expect(markup).toContain('只记录密码在密码库中的存放位置，请勿填写真实密码。')
    expect(markup).toContain('可选，比如用途、注册方式或其他提醒')
    expect(markup).toContain('取消')
    expect(markup).toContain('新建</button>')
    expect(markup).not.toContain('aria-invalid="true"')
    // 无错误时错误文字的 id 与 aria-describedby 都不出现。
    expect(markup).not.toContain('aria-describedby="account-form-name-error"')
    expect(markup).not.toContain('account-form-name-error"')
  })

  it('renders the edit title and the save button when editing', () => {
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)

    expect(markup).toContain('编辑账号')
    expect(markup).toContain('保存</button>')
    expect(markup).not.toContain('新建账号')
  })

  it('defaults the switch to enabled when creating', () => {
    // 静态渲染不跑 useEffect，编辑回填无法从标记断言；回填逻辑由 account-form 的
    // initialFormValues 测试覆盖，实际交互留给浏览器验收。
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('data-state="checked"')
    expect(markup).toContain('aria-label="启用该账号"')
  })

  it('requests tag candidates and the site table only while the dialog is open', () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    const openOptions = mocks.queryOptionsList.slice()

    expect(openOptions.length).toBeGreaterThanOrEqual(2)
    expect(openOptions.every((options) => options.enabled === true)).toBe(true)
    // 站点候选按缓存键区分：整表站点走 sites 前缀。
    expect(openOptions.some((options) => options.queryKey?.includes('sites'))).toBe(true)

    renderMarkup(<AccountFormDialog open={false} onOpenChange={vi.fn()} />)
    const closedOptions = mocks.queryOptionsList.slice(openOptions.length)

    expect(closedOptions.length).toBeGreaterThanOrEqual(1)
    expect(closedOptions.every((options) => options.enabled === false)).toBe(true)
  })

  it('renders the site picker with the site field label', () => {
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('所属站点')
    expect(markup).toContain('aria-label="添加站点"')
    // 新建初始没有已选站点。
    expect(markup).not.toContain('移除站点')
  })

  it('shows a compact retry bar when the site table fails to load', () => {
    mocks.sitesError = true
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('站点列表加载失败。')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '站点列表加载失败。',
      onRetry: expect.any(Function),
      retrying: false,
    })
    // 重试入口重新请求整表站点，并用 cancelRefetch: false 复用查询自身防重。
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(mocks.sitesRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.sitesRefetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })

  it('shows the tag candidate error and retries through the tag query', () => {
    mocks.tagsError = true
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('已有标签加载失败。')
    expect(mocks.errorStateProps).toMatchObject({
      variant: 'compact',
      title: '已有标签加载失败。',
      onRetry: expect.any(Function),
      retrying: false,
    })
    ;(mocks.errorStateProps?.onRetry as () => void)()
    expect(mocks.tagsRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.tagsRefetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })

  it('shows a fixed site locked with its fallback name while the site table is loading', () => {
    const markup = renderMarkup(
      <AccountFormDialog open onOpenChange={vi.fn()} fixedSite={{ id: 7, name: '固定站点甲' }} />,
    )

    expect(markup).toContain('固定站点甲')
    expect(markup).not.toContain('站点 #7')
    expect(markup).not.toContain('aria-label="移除站点 固定站点甲"')
  })

  it('ignores the fixed site option when editing an account', () => {
    const markup = renderMarkup(
      <AccountFormDialog
        open
        onOpenChange={vi.fn()}
        account={account}
        fixedSite={{ id: 7, name: '固定站点甲' }}
      />,
    )

    expect(markup).toContain('编辑账号')
    expect(markup).not.toContain('固定站点甲')
  })

  it('sends only the create write, reading everything from the frozen variables', async () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.({
      mode: 'create',
      input: {
        name: 'GitHub 工作号',
        identifier: '007Dev@Example.com',
        email: null,
        tags: ['work'],
        site_ids: [3, 7],
        password_location: null,
        notes: null,
        is_active: true,
      },
      round: currentRound,
    })

    expect(mocks.create).toHaveBeenCalledWith({
      name: 'GitHub 工作号',
      identifier: '007Dev@Example.com',
      email: null,
      tags: ['work'],
      site_ids: [3, 7],
      password_location: null,
      notes: null,
      is_active: true,
    })
    expect(mocks.update).not.toHaveBeenCalled()
    // 写请求后刷新移到 onSuccess：mutationFn 不等 GET 完成，刷新断网也不会把弹窗锁死。
    expect(mocks.invalidate).not.toHaveBeenCalled()
  })

  it('forwards the edit patch as-is, including site_ids only when changed', async () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)
    await mocks.mutationFn?.({
      mode: 'edit',
      accountId: 42,
      input: { notes: '新备注' },
      round: currentRound,
    })
    expect(mocks.update).toHaveBeenCalledWith(42, { notes: '新备注' })

    // 站点列表变化时 PATCH 携带完整的新列表（清空也要发送空数组）。
    await mocks.mutationFn?.({
      mode: 'edit',
      accountId: 42,
      input: { site_ids: [] },
      round: currentRound,
    })
    expect(mocks.update).toHaveBeenLastCalledWith(42, { site_ids: [] })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('always sends the mutation over the network instead of queueing it while offline', () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(mocks.networkMode).toBe('always')
  })

  it('refreshes caches, notifies and closes the current round on create success', async () => {
    const onOpenChange = vi.fn()
    const created: AccountRow = {
      id: 9,
      name: null,
      identifier: '007-Dev',
      email: null,
      tags: [],
      site_ids: [],
      sites: [],
      password_location: null,
      notes: null,
      is_active: true,
      created_at: '2026-12-12T00:00:00.000Z',
      updated_at: '2026-12-12T00:00:00.000Z',
    }
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    mocks.onSuccess?.(created, { mode: 'create', input: {}, round: currentRound })

    // 无名称的新账号用登录账号作为提示名；列表、标签、站点与邮箱候选缓存并行刷新后立即关窗。
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建账号「007-Dev」', { duration: 4000 })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    // 新账号挂的站点要进入工具栏「全部站点」候选：站点候选缓存一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    // 新账号的邮箱要进入工具栏「邮箱」候选：邮箱候选缓存一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountEmailsQueryKey })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('marks site list caches stale when a create carries site associations', async () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    mocks.onSuccess?.(
      { ...account, id: 9, site_ids: [3, 7] },
      {
        mode: 'create',
        input: {
          name: null,
          identifier: '007-Dev',
          email: null,
          tags: [],
          site_ids: [3, 7],
          password_location: null,
          notes: null,
          is_active: true,
        },
        round: currentRound,
      },
    )

    // 新建带站点：站点卡片与表格实时统计的账号数已变化。refetchType 'none' 只标记
    // sites 前缀过期，不给正打开的表单（订阅整表站点候选）触发多余请求，关窗不被等待。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey, refetchType: 'none' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('leaves site list caches alone when a create has no site associations', async () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    mocks.onSuccess?.(
      { ...account, id: 9 },
      {
        mode: 'create',
        input: {
          name: null,
          identifier: '007-Dev',
          email: null,
          tags: [],
          site_ids: [],
          password_location: null,
          notes: null,
          is_active: true,
        },
        round: currentRound,
      },
    )

    // 新建不带站点：各站点的账号数都不变，不重取站点列表。
    expect(mocks.invalidate).not.toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('marks site list caches stale when the edit patch changes site associations', async () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)

    // PATCH 携带 site_ids 即代表关联变了（清空的空数组也是变化）：站点账号数需要重取。
    mocks.onSuccess?.(
      { ...account },
      { mode: 'edit', accountId: 5, input: { site_ids: [] }, round: currentRound },
    )

    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey, refetchType: 'none' })
  })

  it('keeps site list caches on text-only edits that do not touch associations', async () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)

    mocks.onSuccess?.(
      { ...account },
      { mode: 'edit', accountId: 5, input: { notes: '新备注' }, round: currentRound },
    )

    // 纯文本修改不改账号数：不为它重取整表站点列表。
    expect(mocks.invalidate).not.toHaveBeenCalledWith({
      queryKey: sitesQueryKey,
      refetchType: 'none',
    })
  })

  it('invalidates domains when an edit changes site associations, including first assignment', () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)

    // 首次挂站点（[] → [7]）也会触发 0020 清空所有旧的域名账号关联。
    mocks.onSuccess?.(
      { ...account, site_ids: [7], sites: [{ id: 7, name: '站点七' }] },
      { mode: 'edit', accountId: 5, input: { site_ids: [7] }, round: currentRound },
    )
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.invalidate.mockClear()
    // 移除站点（[A, B] → [B]）同样可能清空域名上的账号关联。
    mocks.onSuccess?.(
      { ...account, site_ids: [3] },
      { mode: 'edit', accountId: 5, input: { site_ids: [3] }, round: currentRound },
    )
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.invalidate.mockClear()
    // 清空站点变成通用账号（[A] → []）：触发器不会清空，但关联确实变了，域名缓存也要失效。
    mocks.onSuccess?.(
      { ...account, site_ids: [], sites: [] },
      { mode: 'edit', accountId: 5, input: { site_ids: [] }, round: currentRound },
    )
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
  })

  it('does not invalidate domains for text-only edits or account creation', () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)

    mocks.onSuccess?.(
      { ...account },
      { mode: 'edit', accountId: 5, input: { notes: '新备注' }, round: currentRound },
    )
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })

    mocks.invalidate.mockClear()
    mocks.onSuccess?.(
      { ...account, id: 9 },
      { mode: 'create', input: { site_ids: [7] }, round: currentRound },
    )
    // 新建账号是 INSERT，不触发 0020 的 UPDATE 触发器，不需要失效域名缓存。
    expect(mocks.invalidate).not.toHaveBeenCalledWith({ queryKey: domainsQueryKey })
  })

  it('still invalidates domains for a late edit response that changed associations', () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    mocks.onSuccess?.(
      { ...account, id: 9 },
      { mode: 'edit', accountId: 9, input: { site_ids: [7] }, round: staleRound },
    )
    // 写确实发生了，即使响应迟到也要刷新域名缓存；新弹窗不受影响。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('ignores a late response from an earlier round without touching the new dialog', async () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    // 迟到的成功只刷新缓存（写确实发生了），不关新弹窗、不弹上一轮的提示。
    mocks.onSuccess?.(
      { ...account, id: 9 },
      { mode: 'edit', accountId: 9, input: {}, round: staleRound },
    )
    expect(mocks.invalidate).toHaveBeenCalledTimes(4)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    // 迟到的失败既不触发 404 刷新，也不向新弹窗写错误。
    mocks.onError?.(new ApiError(404, 'not_found'), {
      mode: 'edit',
      accountId: 5,
      input: {},
      round: staleRound,
    })
    expect(mocks.invalidate).toHaveBeenCalledTimes(4)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('refreshes list, tag, site and email caches on a 404 while keeping the draft dialog open', async () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} account={account} />)

    mocks.onError?.(new ApiError(404, 'not_found'), {
      mode: 'edit',
      accountId: 5,
      input: {},
      round: currentRound,
    })

    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    // 编辑把某站点的最后一个账号挪走时站点候选也要更新，404 后一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    // 编辑把某邮箱的最后一个账号挪走时邮箱候选也要更新，404 后一并失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountEmailsQueryKey })
    // 404 表示目标已被别处删除：其站点关联随之消失，站点列表账号数也一并标记过期。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: sitesQueryKey, refetchType: 'none' })
    // 草稿保留：弹窗不关，用户可修改后原地重试。
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('skips the in-dialog failure message on 401 and leaves handling to session expiry', async () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    mocks.onError?.(new ApiError(401, 'unauthorized'), {
      mode: 'create',
      input: {},
      round: currentRound,
    })

    // 会话过期由全局处理接管：不刷缓存、不关弹窗、不叠加业务失败提示。
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('routes user closes through the root guard when idle', () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    // Dialog 根级收到的 onOpenChange 就是统一关闭入口（× / Esc / 遮罩 / 取消都汇到这里）。
    expect(typeof mocks.dialogProps?.onOpenChange).toBe('function')
    ;(mocks.dialogProps?.onOpenChange as (next: boolean) => void)(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('reports a successfully created account through onCreated for the current create round only', () => {
    const onCreated = vi.fn()
    renderMarkup(
      <AccountFormDialog open onOpenChange={vi.fn()} createSiteId={7} onCreated={onCreated} />,
    )

    const created = makeAccount({ id: 9, site_ids: [7] })
    mocks.onSuccess?.(created, { mode: 'create', input: { site_ids: [7] }, round: currentRound })
    expect(onCreated).toHaveBeenCalledWith(created)

    // 编辑成功与上一轮的迟到响应都不通知新建回调。
    onCreated.mockClear()
    mocks.onSuccess?.(created, {
      mode: 'edit',
      accountId: 9,
      input: { notes: '改备注' },
      round: currentRound,
    })
    expect(onCreated).not.toHaveBeenCalled()

    mocks.onSuccess?.(created, { mode: 'create', input: {}, round: staleRound })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('locks text fields with readOnly and actions with aria-disabled while checking', () => {
    mocks.flowState.checking = true
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    const element = (marker: string) => markup.match(new RegExp(`<[^>]*${marker}[^>]*>`))?.[0] ?? ''

    expect(mocks.contentProps?.closeDisabled).toBe(true)
    for (const id of [
      'account-form-name',
      'account-form-identifier',
      'account-form-email',
      'account-form-password-location',
      'account-form-notes',
    ]) {
      const field = element(`id="${id}"`)
      expect(field).toContain('readOnly=""')
      expect(field).not.toContain('disabled=""')
    }
    const active = element('id="account-form-active"')
    expect(active).toContain('aria-disabled="true"')
    expect(active).not.toContain('disabled=""')
  })

  it('keeps the draft locked while the impact confirmation is open', () => {
    mocks.flowState.confirmOpen = true
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup.match(/<[^>]*id="account-form-name"[^>]*>/)?.[0] ?? '').toContain('readOnly=""')
  })

  it('marks all close and save entries unavailable while submitting', () => {
    mocks.isPending = true
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    // 右上角 × 通过 closeDisabled 收到同样的视觉提示。
    expect(mocks.contentProps?.closeDisabled).toBe(true)
    // 取消、保存、开关与「新建站点」四处带 aria-disabled；不加原生 disabled 以免焦点甩到 body。
    // （替身不渲染 × 本体，它的提示已由上面的 closeDisabled 断言覆盖。）
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(4)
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

type DomainPage = { domains: DomainRow[]; total: number; page: number; pageSize: number }

describe('AccountFormDialog save error placement', () => {
  const scrollMarker = '<div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">'
  const message = '保存失败（unavailable）'

  it('places save errors outside the scroll area above the actions in default, nested and quick-create modes', () => {
    const variants: Parameters<typeof AccountFormDialog>[0][] = [
      { open: true, onOpenChange: vi.fn() },
      { open: true, onOpenChange: vi.fn(), nested: true },
      { open: true, onOpenChange: vi.fn(), quickCreate: true },
      { open: true, onOpenChange: vi.fn(), nested: true, quickCreate: true },
    ]
    for (const props of variants) {
      mocks.states.clear()
      const initial = renderMarkup(<AccountFormDialog {...props} />)
      // 正常时提示返回 null：不出现空壳角色或错误文案。
      expect(initial).not.toContain('role="alert"')
      expect(initial).not.toContain('保存失败')

      mocks.onError?.(new ApiError(503, 'unavailable'), {
        mode: 'create',
        input: {},
        round: currentRound,
      })
      const markup = renderMarkup(<AccountFormDialog {...props} />)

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

describe('AccountFormDialog impact save wiring', () => {
  const editAccount = makeAccount({
    id: 5,
    name: '工作号',
    identifier: 'work@example.com',
    site_ids: [5],
  })
  const nextValues = (): AccountFormValues => ({
    ...initialFormValues(editAccount),
    siteIds: [5, 7],
  })

  function setupFlow() {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={editAccount} />)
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

  function planCheckRequest() {
    const plan = planAccountEditSubmit(editAccount, nextValues(), 1)
    if (plan.kind !== 'check') throw new Error(`expected check plan, got ${plan.kind}`)
    return plan.request
  }

  const staleHit = makeDomain({
    id: 61,
    name: 'stale.example.com',
    registrar_account_id: 5,
    registrar_site_id: 8,
    registrar_account: { id: 5, name: '工作号', identifier: 'work@example.com' },
  })

  it('checks even a local pure addition, waits for confirmation and cancels with zero writes', async () => {
    const pending = deferred<DomainPage>()
    mocks.listDomains.mockReturnValueOnce(pending.promise)
    const { flow } = setupFlow()
    const request = planCheckRequest()

    flow.request(request)
    expect(flow.isBusy()).toBe(true)
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()

    pending.resolve({ domains: [staleHit], total: 1, page: 1, pageSize: 100 })
    await flush()

    // 有影响时只打开确认，不写入；取消后保持零写入。
    expect(mocks.mutate).not.toHaveBeenCalled()
    flow.cancel()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.listDomains).toHaveBeenCalledWith({ page: 1, pageSize: 100 })
  })

  it('writes the frozen payload once after confirming an impacted account edit', async () => {
    mocks.listDomains.mockResolvedValueOnce({
      domains: [staleHit],
      total: 1,
      page: 1,
      pageSize: 100,
    })
    const { flow, savePromise } = setupFlow()
    const request = planCheckRequest()

    flow.request(request)
    await flush()
    expect(mocks.mutate).not.toHaveBeenCalled()

    flow.confirm()
    flow.confirm()
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledWith(request.submit)
    await savePromise()
    await flush()

    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith(5, { site_ids: [5, 7] })
    flow.settle()
  })

  it('pauses a normal pure addition, then writes directly once without any extra write', async () => {
    const pending = deferred<DomainPage>()
    mocks.listDomains.mockReturnValueOnce(pending.promise)
    const { flow, savePromise } = setupFlow()
    const request = planCheckRequest()

    flow.request(request)
    // 检查进行中重复触发被忽略，也不会提前写入。
    flow.request(request)
    expect(mocks.listDomains).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).not.toHaveBeenCalled()

    pending.resolve({
      domains: [
        makeDomain({
          id: 62,
          registrar_account_id: 5,
          registrar_site_id: 5,
          registrar_account: { id: 5, name: '工作号', identifier: 'work@example.com' },
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 100,
    })
    await flush()
    await savePromise()
    await flush()

    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.mutate).toHaveBeenCalledWith(request.submit)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledWith(5, { site_ids: [5, 7] })
    // 写入进行中再次提交不会重复写。
    flow.request(request)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    flow.settle()
  })

  it('reports a failed check without writing and allows a retry to complete once', async () => {
    mocks.listDomains.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      domains: [
        makeDomain({
          id: 63,
          registrar_account_id: 5,
          registrar_site_id: 5,
          registrar_account: { id: 5, name: '工作号', identifier: 'work@example.com' },
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 100,
    })
    const { flow, savePromise } = setupFlow()
    const request = planCheckRequest()

    flow.request(request)
    await flush()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(flow.isBusy()).toBe(false)

    flow.request(request)
    await flush()
    await savePromise()
    await flush()
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    flow.settle()
  })

  it('discards a stale check response after reset and only saves the new round', async () => {
    const first = deferred<DomainPage>()
    const second = deferred<DomainPage>()
    mocks.listDomains.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { flow, savePromise } = setupFlow()
    const request = planCheckRequest()

    flow.request(request)
    flow.reset()
    flow.request(request)
    expect(mocks.listDomains).toHaveBeenCalledTimes(2)

    first.resolve({ domains: [staleHit], total: 1, page: 1, pageSize: 100 })
    await flush()
    // 旧轮次的迟到响应不能打开确认或保存。
    expect(mocks.mutate).not.toHaveBeenCalled()

    second.resolve({
      domains: [
        makeDomain({
          id: 64,
          registrar_account_id: 5,
          registrar_site_id: 5,
          registrar_account: { id: 5, name: '工作号', identifier: 'work@example.com' },
        }),
      ],
      total: 1,
      page: 1,
      pageSize: 100,
    })
    await flush()
    await savePromise()
    await flush()
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    flow.settle()
  })
})

describe('AccountFormDialog quick create site', () => {
  const buttonMarkup = (markup: string, label: string) =>
    (markup.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? []).find((button) =>
      button.includes(label),
    )

  it('adds the new-site entry beside the site label and mounts the quick-create dialog outside the form', () => {
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    expect(markup).toContain('新建站点')
    expect(markup.indexOf('for="account-form-sites"')).toBeLessThan(markup.indexOf('新建站点'))
    expect(mocks.siteDialogProps?.quickCreate).toBe(true)
    expect(mocks.siteDialogProps?.open).toBe(false)
    expect(mocks.siteDialogProps?.onCreated).toBeTypeOf('function')
    // 快捷新建站点弹窗是同级节点，放在外层 </form> 之后，回车提交不会冒泡到外层表单。
    expect(markup.indexOf('data-stub="site-form-dialog"')).toBeGreaterThan(
      markup.lastIndexOf('</form>'),
    )
  })

  it('keeps the new-site entry available while editing an account', () => {
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} account={account} />)

    expect(markup).toContain('编辑账号')
    expect(markup).toContain('新建站点')
    expect(mocks.siteDialogProps?.quickCreate).toBe(true)
  })

  it('hides the new-site entry and never renders the site dialog when nested', () => {
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} nested />)

    expect(markup).toContain('所属站点')
    expect(markup).not.toContain('新建站点')
    expect(markup).not.toContain('data-stub="site-form-dialog"')
    expect(mocks.siteDialogProps).toBeUndefined()
  })

  it('keeps the outer form open when the site dialog closes and returns focus to its button', () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    const siteDialogOpenChange = mocks.siteDialogProps?.onOpenChange as (next: boolean) => void
    siteDialogOpenChange(false)
    siteDialogOpenChange(true)
    expect(onOpenChange).not.toHaveBeenCalled()

    const preventDefault = vi.fn()
    ;(mocks.siteDialogProps?.onCloseAutoFocus as (event: { preventDefault: () => void }) => void)({
      preventDefault,
    })
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })

  it('ignores a created-site callback when no site dialog session is open', () => {
    const onOpenChange = vi.fn()
    renderMarkup(<AccountFormDialog open onOpenChange={onOpenChange} />)

    const onCreated = mocks.siteDialogProps?.onCreated as (site: {
      id: number
      name: string
    }) => void
    onCreated({ id: 21, name: '新站点' })

    // 取消或尚未打开时不会有草稿变更，也不会自动保存账号。
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('disables the new-site entry with aria-disabled while the form is busy', () => {
    mocks.flowState.checking = true
    const markup = renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)

    const newSite = buttonMarkup(markup, '新建站点')
    expect(newSite).toContain('aria-disabled="true"')
    expect(newSite).not.toContain('disabled=""')
  })
})

describe('AccountFormDialog quick create account', () => {
  it('awaits cancellation of the exact stale unfiltered accounts request before returning the created row', async () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} quickCreate />)
    const cancel = deferred<void>()
    mocks.cancelQueries.mockReturnValueOnce(cancel.promise)
    const created: AccountRow = makeAccount({ id: 31, name: '刚建账号' })
    mocks.create.mockResolvedValueOnce(created)

    let settled = false
    const pending = Promise.resolve(
      mocks.mutationFn?.({
        mode: 'create',
        input: { name: '刚建账号', identifier: 'new@example.com' },
        round: currentRound,
      }),
    ).then((result) => {
      settled = true
      return result
    })
    await flush()

    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.cancelQueries).toHaveBeenCalledWith({
      queryKey: allAccountsQueryKey,
      exact: true,
    })
    // 取消的旧整表请求还没结算前不能交还创建结果，避免外层记录基线时旧刷新仍在途。
    expect(settled).toBe(false)
    cancel.resolve()
    await expect(pending).resolves.toEqual(created)
    expect(settled).toBe(true)
  })

  it('keeps the normal account create path free of stale-request cancellation', async () => {
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} />)
    await mocks.mutationFn?.({
      mode: 'create',
      input: { name: '普通新建', identifier: 'normal@example.com' },
      round: currentRound,
    })
    expect(mocks.cancelQueries).not.toHaveBeenCalled()
  })

  it('hands the created account to onCreated before starting cache refreshes and closing', () => {
    const onOpenChange = vi.fn()
    const onCreated = vi.fn()
    const created: AccountRow = makeAccount({ id: 31, name: '刚建账号', site_ids: [7] })
    renderMarkup(
      <AccountFormDialog open onOpenChange={onOpenChange} quickCreate onCreated={onCreated} />,
    )

    mocks.onSuccess?.(created, {
      mode: 'create',
      input: { name: '刚建账号', identifier: 'new@example.com', site_ids: [7] },
      round: currentRound,
    })

    expect(onCreated).toHaveBeenCalledWith(created)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建账号「刚建账号」', { duration: 4000 })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountTagsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountSitesQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountEmailsQueryKey })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    // 回调先于账号缓存失效（外层在回调里记录创建基线），刷新完成后才关窗。
    expect(onCreated.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.invalidate.mock.invocationCallOrder[0]!,
    )
    expect(onOpenChange.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.invalidate.mock.invocationCallOrder[0]!,
    )
  })

  it('drops late quick-create success callbacks from a stale round but still refreshes caches', () => {
    const onOpenChange = vi.fn()
    const onCreated = vi.fn()
    const created: AccountRow = makeAccount({ id: 31, name: '迟到账号' })
    renderMarkup(
      <AccountFormDialog open onOpenChange={onOpenChange} quickCreate onCreated={onCreated} />,
    )

    mocks.onSuccess?.(created, {
      mode: 'create',
      input: { name: '迟到账号', identifier: 'late@example.com' },
      round: staleRound,
    })

    expect(onCreated).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: accountsQueryKey })
  })

  it('does not cancel or hand back anything when the create request fails', async () => {
    mocks.create.mockRejectedValueOnce(new Error('create failed'))
    renderMarkup(<AccountFormDialog open onOpenChange={vi.fn()} quickCreate />)

    await expect(
      mocks.mutationFn?.({
        mode: 'create',
        input: { name: '失败账号', identifier: 'fail@example.com' },
        round: currentRound,
      }),
    ).rejects.toThrow('create failed')
    expect(mocks.cancelQueries).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
  })
})
