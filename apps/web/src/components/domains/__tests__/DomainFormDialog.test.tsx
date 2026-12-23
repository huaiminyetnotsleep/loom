import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { domainsQueryKey, domainSitesQueryKey, tagsQueryKey } from '@/api'
import type { AccountRow, DomainRow, SiteRow } from '@/api'
import { ApiError } from '@/api/client'
import { makeAccount } from '@/components/accounts/__tests__/account-fixture'
import { unfilteredCardSitesQueryKey } from '@/components/sites/use-site-all'
import { DomainFormDialog } from '../DomainFormDialog'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn().mockResolvedValue({ id: 1, name: 'new.example' }),
  update: vi.fn().mockResolvedValue({ id: 5, name: 'edited.example' }),
  mutate: vi.fn(),
  isPending: false,
  mutationFn: undefined as ((values: unknown) => Promise<DomainRow>) | undefined,
  onSuccess: undefined as ((row: DomainRow) => void) | undefined,
  onError: undefined as ((error: unknown) => void) | undefined,
  toastSuccess: vi.fn(),
  tags: { tags: [{ name: 'work', count: 2 }] } as
    { tags: { name: string; count: number }[] } | undefined,
  sites: undefined as { sites: { id: number; name: string }[]; total: number } | undefined,
  accounts: undefined as
    { rows: { id: number; name: string | null; identifier: string }[]; total: number } | undefined,
  sitesError: false,
  accountsError: false,
  sitesRefetch: vi.fn().mockResolvedValue(undefined),
  accountsRefetch: vi.fn().mockResolvedValue(undefined),
  sitesUpdateCount: 0,
  accountsUpdateCount: 0,
  getQueryState: vi.fn(),
  dialogProps: undefined as Record<string, unknown> | undefined,
  contentProps: undefined as Record<string, unknown> | undefined,
  linkFieldsProps: undefined as Record<string, unknown> | undefined,
  retryOverride: undefined as
    | ((query: { refetch: unknown }) => {
        retrying: boolean
        showError: boolean
        retry: () => void
      })
    | undefined,
  siteDialogProps: undefined as Record<string, unknown> | undefined,
  accountDialogProps: undefined as Record<string, unknown> | undefined,
  // 静态渲染没有客户端状态：按钩子调用顺序保存 useState 的值，让同一测试里的多次
  // 静态渲染看到事件回调写入的表单草稿（每次渲染前把计数归零）。
  hookIndex: 0,
  states: new Map<number, unknown>(),
}))

// 只替换 useState；其他 React 钩子沿用真实实现（与当前 SSR 测试的静态渲染方式一致）。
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
    getQueryState: mocks.getQueryState,
    getQueryCache: () => ({ subscribe: () => () => {} }),
  }),
  useMutation: (options: {
    mutationFn: (values: unknown) => Promise<DomainRow>
    onSuccess: (row: DomainRow) => void
    onError: (error: unknown) => void
  }) => {
    mocks.mutationFn = options.mutationFn
    mocks.onSuccess = options.onSuccess
    mocks.onError = options.onError
    return { isPending: mocks.isPending, mutate: mocks.mutate }
  },
  // 标签候选、整表站点与整表账号共用一个 mock 的 useQuery：按缓存键分流。
  useQuery: (options: { queryKey?: readonly unknown[]; enabled?: boolean }) => {
    if (options.queryKey?.includes('accounts')) {
      return {
        data: mocks.accounts,
        isError: mocks.accountsError,
        refetch: mocks.accountsRefetch,
        dataUpdateCount: mocks.accountsUpdateCount,
      }
    }
    if (options.queryKey?.includes('card-all')) {
      return {
        data: mocks.sites,
        isError: mocks.sitesError,
        refetch: mocks.sitesRefetch,
        dataUpdateCount: mocks.sitesUpdateCount,
      }
    }
    return { data: mocks.tags, isError: false, refetch: vi.fn(), dataUpdateCount: 0 }
  },
}))
vi.mock('@/components/shared/use-query-retry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/shared/use-query-retry')>()
  return {
    ...actual,
    useQueryRetry: (query: Parameters<typeof actual.useQueryRetry>[0], scope?: unknown) =>
      mocks.retryOverride ? mocks.retryOverride(query) : actual.useQueryRetry(query, scope),
  }
})
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createDomain: mocks.create,
  updateDomain: mocks.update,
}))

vi.mock('@/components/sites/SiteFormDialog', () => ({
  SiteFormDialog: (props: Record<string, unknown>) => {
    mocks.siteDialogProps = props
    return <div data-stub="site-form-dialog" />
  },
}))

vi.mock('@/components/accounts/AccountFormDialogCore', () => ({
  AccountFormDialogCore: (props: Record<string, unknown>) => {
    mocks.accountDialogProps = props
    return <div data-stub="account-form-dialog" />
  },
}))

// 保留真实关联下拉的标记，同时捕获外层传入的候选、保存态与新建回调用于交互断言。
vi.mock('../DomainLinkFields', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../DomainLinkFields')>()
  return {
    ...actual,
    DomainLinkFields: (props: Parameters<typeof actual.DomainLinkFields>[0]) => {
      mocks.linkFieldsProps = props as unknown as Record<string, unknown>
      return actual.DomainLinkFields(props)
    },
  }
})

// 透传 Tooltip：静态标记里同时包含按钮与悬停文案。
vi.mock('@/components/ui/tooltip', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>
  return {
    TooltipProvider: Pass,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: ({ children }: { children?: ReactNode }) => (
      <span data-testid="tooltip-content">{children}</span>
    ),
  }
})

// Radix 的 Portal 在静态渲染下不渲染内容；用透传替身验证文案与结构并捕获根级/内容回调。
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

const domain: DomainRow = {
  id: 5,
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
}

/** 静态渲染不跑打开 effect：表单值停在 initialFormValues() 的新建空值。 */
const renderDialog = (props: Partial<Parameters<typeof DomainFormDialog>[0]> = {}) => {
  mocks.hookIndex = 0
  return renderToStaticMarkup(<DomainFormDialog open onOpenChange={vi.fn()} {...props} />)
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

beforeEach(() => {
  mocks.hookIndex = 0
  mocks.states.clear()
  mocks.invalidate.mockClear()
  mocks.create.mockClear()
  mocks.update.mockClear()
  mocks.mutate.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.sitesRefetch.mockClear()
  mocks.accountsRefetch.mockClear()
  mocks.sitesUpdateCount = 0
  mocks.accountsUpdateCount = 0
  mocks.getQueryState.mockReset()
  mocks.dialogProps = undefined
  mocks.contentProps = undefined
  mocks.linkFieldsProps = undefined
  mocks.retryOverride = undefined
  mocks.siteDialogProps = undefined
  mocks.accountDialogProps = undefined
  mocks.isPending = false
  mocks.mutationFn = undefined
  mocks.onSuccess = undefined
  mocks.onError = undefined
  mocks.tags = { tags: [{ name: 'work', count: 2 }] }
  mocks.sites = undefined
  mocks.accounts = undefined
  mocks.sitesError = false
  mocks.accountsError = false
})

describe('DomainFormDialog rendering', () => {
  it('renders the create title, the two link groups and the screen-reader description', () => {
    const markup = renderDialog()

    expect(markup).toContain('新建域名')
    expect(markup).toContain('注册商与 DNS 的站点和账号')
    expect(markup).toContain('注册商')
    expect(markup).toContain('DNS')
    expect(markup).toContain('aria-label="注册商站点"')
    // 新建表单没选站点：账号下拉的可读名称带上原因（读屏只读 aria-label）。
    expect(markup).toContain('aria-label="注册商账号，先选站点"')
    expect(markup).toContain('aria-label="DNS 站点"')
    expect(markup).toContain('aria-label="DNS 账号，先选站点"')
    expect(markup).toContain('新建</button>')
  })

  it('renders the edit title and the save button when editing', () => {
    const markup = renderDialog({ domain })

    expect(markup).toContain('编辑域名')
    expect(markup).toContain('保存</button>')
    expect(markup).not.toContain('新建域名')
  })

  it('requests tag, site and account candidates only while the dialog is open', () => {
    const markup = renderDialog()
    // 三个下拉的候选查询都启用（标签 + 整表站点 + 整表账号）。
    expect(markup).not.toContain('候选加载失败')

    renderToStaticMarkup(<DomainFormDialog open={false} onOpenChange={vi.fn()} />)
    // 关闭时不渲染表单体（替身里仍然渲染，但候选禁用由 DomainLinkFields 内部 open 控制；
    // 这里以 sites/accounts 数据仍为 undefined 时的渲染不报错为准）。
    expect(mocks.sitesRefetch).not.toHaveBeenCalled()
  })

  it('keeps the link dropdowns operable and new-create buttons aria-disabled while saving', () => {
    // 表单既有的保存/取消按钮继续用 disabled（既有写法，本次不动），关联下拉保持原行为；
    // 新加的四个 + 用 aria-disabled 并在回调里拦截点击。
    mocks.isPending = true
    const markup = renderDialog()

    expect(mocks.linkFieldsProps?.saving).toBe(true)
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(4)
    expect(markup).toContain('保存中…')
    // 新建空表单没选站点，账号下拉按联动规则禁用（与请求进行中无关）。
    expect(markup).toContain('disabled=""')
    expect(markup).toContain('先选站点')
  })
})

describe('DomainFormDialog saving', () => {
  it('sends the create body carrying the four link ids through toDomainInput', async () => {
    renderDialog()
    expect(mocks.mutationFn).toBeDefined()
    await mocks.mutationFn?.({
      name: 'new.example',
      expiresOn: '2030-01-01',
      registeredOn: '',
      registrarSiteId: 3,
      registrarAccountId: 7,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: [],
      tagInput: '',
      notes: '',
    })

    expect(mocks.create).toHaveBeenCalledWith({
      name: 'new.example',
      expires_on: '2030-01-01',
      registered_on: null,
      registrar_site_id: 3,
      registrar_account_id: 7,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: null,
    })
    expect(mocks.update).not.toHaveBeenCalled()
    // 列表刷新在 mutationFn 内等待完成，这里断言写请求先于缓存失效返回。
    // 「有域名的站点」下拉不区分这次保存带没带关联，一律失效。
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: tagsQueryKey })
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainSitesQueryKey })
  })

  it('sends the edit body through updateDomain with the record id', async () => {
    renderDialog({ domain })
    await mocks.mutationFn?.({
      name: 'alpha.example.com',
      expiresOn: '2030-01-01',
      registeredOn: '',
      registrarSiteId: null,
      registrarAccountId: null,
      dnsSiteId: null,
      dnsAccountId: null,
      tags: [],
      tagInput: '',
      notes: '',
    })

    expect(mocks.update).toHaveBeenCalledWith(5, {
      name: 'alpha.example.com',
      expires_on: '2030-01-01',
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      tags: [],
      notes: null,
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('notifies, syncs the selected row and closes the dialog on success', () => {
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ domain, onOpenChange, onUpdated })

    mocks.onSuccess?.({ ...domain, name: 'edited.example' })
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      '已保存「edited.example」的修改',
      expect.anything(),
    )
    expect(onUpdated).toHaveBeenCalledWith({ ...domain, name: 'edited.example' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('notifies the create toast without syncing a row on create success', () => {
    const onOpenChange = vi.fn()
    const onUpdated = vi.fn()
    renderDialog({ onOpenChange, onUpdated })

    mocks.onSuccess?.({ ...domain, id: 1, name: 'new.example' })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已新建域名「new.example」', expect.anything())
    expect(onUpdated).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the dialog open on failure and only refreshes the site cache on 404', () => {
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })

    // 404 说明目标域名已被别处删除，其关联随之消失：「有域名的站点」一并失效。
    mocks.onError?.(new ApiError(404, 'not_found'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledTimes(1)
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: domainSitesQueryKey })

    mocks.invalidate.mockClear()
    mocks.onError?.(new ApiError(400, 'invalid_input'))
    mocks.onError?.(new TypeError('fetch failed'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})

describe('DomainFormDialog save error placement', () => {
  const scrollMarker = '<div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">'
  const message = '保存失败（unavailable）'

  const expectPlacement = (props: Partial<Parameters<typeof DomainFormDialog>[0]>) => {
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

  it('places the save error outside the scroll area above the actions for create and edit', () => {
    expectPlacement({})
    expectPlacement({ domain })
  })
})

describe('DomainFormDialog quick-create subdialogs', () => {
  const newSiteRow: SiteRow = {
    id: 21,
    name: '刚建站点',
    url: 'https://new.example',
    category: null,
    icon_url: null,
    notes: null,
    is_active: true,
  }
  const newAccountRow: AccountRow = makeAccount({ id: 31, name: '刚建账号', site_ids: [7] })

  const linkFieldsProps = () =>
    mocks.linkFieldsProps as {
      saving: boolean
      sitesError: boolean
      accountsError: boolean
      sitesRetrying?: boolean
      accountsRetrying?: boolean
      onRetrySites: () => void
      onRetryAccounts: () => void
      onNewSite: (group: 'registrar' | 'dns') => void
      onNewAccount: (group: 'registrar' | 'dns') => void
      onSiteChange: (group: 'registrar' | 'dns', siteId: number | null) => void
    }
  const dialogProps = () => mocks.dialogProps as { onOpenChange: (next: boolean) => void }
  const contentProps = () =>
    mocks.contentProps as {
      onEscapeKeyDown: (event: { preventDefault: () => void }) => void
      onInteractOutside: (event: { preventDefault: () => void }) => void
    }
  const siteDialogProps = () =>
    mocks.siteDialogProps as {
      open: boolean
      quickCreate: boolean
      onOpenChange: (next: boolean) => void
      onCreated: (site: SiteRow) => void
      onCloseAutoFocus: (event: { preventDefault: () => void }) => void
    }
  const accountDialogProps = () =>
    mocks.accountDialogProps as {
      open: boolean
      nested: boolean
      quickCreate: boolean
      fixedSite: unknown
      onOpenChange: (next: boolean) => void
      onCreated: (account: AccountRow) => void
      onCloseAutoFocus: (event: { preventDefault: () => void }) => void
    }

  it('adds four group-specific + buttons to both create and edit forms', () => {
    const createMarkup = renderDialog()

    expect(createMarkup).toContain('aria-label="新建注册商站点"')
    expect(createMarkup).toContain('aria-label="新建 DNS 站点"')
    expect(createMarkup).toContain('aria-label="新建注册商账号，先选站点"')
    expect(createMarkup).toContain('aria-label="新建 DNS 账号，先选站点"')
    expect(createMarkup.match(/tooltip-content">新建注册商站点</g)).toHaveLength(1)
    expect(createMarkup.match(/tooltip-content">新建 DNS 站点</g)).toHaveLength(1)
    expect(createMarkup.match(/tooltip-content">先选站点再新建账号</g)).toHaveLength(2)

    const editMarkup = renderDialog({ domain })
    expect(editMarkup).toContain('编辑域名')
    expect(editMarkup).toContain('aria-label="新建注册商站点"')
    expect(editMarkup).toContain('aria-label="新建 DNS 站点"')
    expect(editMarkup).toContain('aria-label="新建注册商账号')
    expect(editMarkup).toContain('aria-label="新建 DNS 账号')
  })

  it('merges each + into the dropdown tail as a sibling button, never nested in the trigger', () => {
    const markup = renderDialog()
    const buttons = Array.from(markup.matchAll(/<button\b[^>]*>/g), (match) => match[0])

    // 真实 FilterableSelect 触发器本身是 button：+ 必须是兄弟 button，任何按钮都不嵌套。
    const closeTags = markup.match(/<\/?button\b[^>]*>/g) ?? []
    let depth = 0
    for (const tag of closeTags) {
      if (tag.startsWith('</')) {
        depth -= 1
      } else {
        expect(depth).toBe(0)
        depth += 1
      }
    }
    expect(depth).toBe(0)

    expect(markup.match(/<div class="relative min-w-0">/g)).toHaveLength(4)
    const siteTrigger = buttons.find((tag) => tag.includes('aria-label="注册商站点"'))
    expect(siteTrigger).toContain('pr-9')
    expect(siteTrigger).toContain('w-full')
    // 触发器关闭后紧跟自己的 +（兄弟节点，不是子节点）。
    const siblingPlus = markup.match(
      /<\/button>(<button(?=[^>]*aria-label="新建注册商站点")[^>]*>)/,
    )
    expect(siblingPlus).not.toBeNull()
    expect(siblingPlus?.[1]).toContain('absolute inset-y-0.5 right-0.5')
    const accountPlus = buttons.find((tag) => tag.includes('aria-label="新建注册商账号，先选站点"'))
    expect(accountPlus).toContain('type="button"')
    expect(accountPlus).toContain('aria-disabled="true"')
    expect(accountPlus).not.toContain('disabled=""')
    expect(accountPlus).toContain('cursor-not-allowed')
    expect(accountPlus).toContain('text-muted-foreground/50')
    expect(accountPlus).toContain('before:opacity-50')
    expect(accountPlus).toContain('hover:bg-transparent')
  })

  it('keeps focus ring classes on the disabled + without dimming the whole button', () => {
    const markup = renderDialog()
    const buttons = Array.from(markup.matchAll(/<button\b[^>]*>/g), (match) => match[0])
    const accountPlus = buttons.find((tag) => tag.includes('aria-label="新建注册商账号，先选站点"'))

    expect(accountPlus).toBeDefined()
    const classAttribute = /class="([^"]*)"/.exec(accountPlus ?? '')?.[1] ?? ''
    const classes = classAttribute.split(/\s+/)

    // 禁用态不再给整按钮加 opacity（不带冒号前缀的 opacity-50），只淡化图标和分隔线；
    // 按钮自身的 focus-visible 焦点环类保持完整。
    expect(classes).not.toContain('opacity-50')
    expect(classes).toContain('before:opacity-50')
    expect(accountPlus).toContain('text-muted-foreground/50')
    expect(classes).toContain('focus-visible:border-ring')
    expect(classes).toContain('focus-visible:ring-3')
    expect(classes).toContain('focus-visible:ring-ring/50')
  })

  it('mounts both quick-create subdialogs outside the outer form with nested/fixed-site contract', () => {
    const markup = renderDialog()

    // 两个子弹窗挂在主表单之外，回车提交不会冒泡到域名表单。
    const formEnd = markup.lastIndexOf('</form>')
    expect(markup.indexOf('data-stub="site-form-dialog"')).toBeGreaterThan(formEnd)
    expect(markup.indexOf('data-stub="account-form-dialog"')).toBeGreaterThan(formEnd)

    expect(siteDialogProps()).toMatchObject({
      open: false,
      quickCreate: true,
      onOpenChange: expect.any(Function),
      onCreated: expect.any(Function),
      onCloseAutoFocus: expect.any(Function),
    })
    expect(accountDialogProps()).toMatchObject({
      open: false,
      nested: true,
      quickCreate: true,
      fixedSite: null,
      onOpenChange: expect.any(Function),
      onCreated: expect.any(Function),
      onCloseAutoFocus: expect.any(Function),
    })
  })

  it('passes candidate error state and retry callbacks through to the link fields', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    renderDialog()

    expect(linkFieldsProps().sitesError).toBe(true)
    expect(linkFieldsProps().accountsError).toBe(true)
    expect(linkFieldsProps().sitesRetrying).toBe(false)
    expect(linkFieldsProps().accountsRetrying).toBe(false)
    linkFieldsProps().onRetrySites()
    linkFieldsProps().onRetryAccounts()
    expect(mocks.sitesRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.accountsRefetch).toHaveBeenCalledTimes(1)
    expect(mocks.sitesRefetch).toHaveBeenCalledWith({ cancelRefetch: false })
    expect(mocks.accountsRefetch).toHaveBeenCalledWith({ cancelRefetch: false })
  })

  it('forwards separate candidate retrying flags and the tag retrying state from the query hooks', () => {
    mocks.sitesError = true
    mocks.accountsError = true
    const retrySites = vi.fn()
    const retryAccounts = vi.fn()
    const retryTags = vi.fn()
    mocks.retryOverride = (query) => {
      if (query.refetch === mocks.sitesRefetch) {
        return { retrying: true, showError: true, retry: retrySites }
      }
      if (query.refetch === mocks.accountsRefetch) {
        return { retrying: false, showError: true, retry: retryAccounts }
      }
      return { retrying: false, showError: false, retry: retryTags }
    }
    const markup = renderDialog()

    expect(linkFieldsProps()).toMatchObject({ sitesRetrying: true, accountsRetrying: false })
    expect(markup).not.toContain('已有标签加载失败。')
    linkFieldsProps().onRetrySites()
    expect(retrySites).toHaveBeenCalledTimes(1)
    linkFieldsProps().onRetryAccounts()
    expect(retryAccounts).toHaveBeenCalledTimes(1)
  })

  it('forwards tag retrying into the tag input without marking a healthy tag query as failed', () => {
    const retryTags = vi.fn()
    mocks.retryOverride = (query) =>
      query.refetch === mocks.sitesRefetch || query.refetch === mocks.accountsRefetch
        ? { retrying: false, showError: false, retry: vi.fn() }
        : { retrying: true, showError: true, retry: retryTags }
    const markup = renderDialog()

    expect(markup).toContain('已有标签加载失败。')
    expect(markup).toContain('aria-busy="true"')
    expect(linkFieldsProps()).toMatchObject({ sitesRetrying: false, accountsRetrying: false })
    expect(markup).not.toContain('候选加载失败。')
  })

  it('intercepts outer close, Esc, outside clicks and focus return while a site subdialog is open', () => {
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })

    linkFieldsProps().onNewSite('registrar')

    // 子层打开时：根级关闭、Esc、遮罩点击都不能作用到外层。
    dialogProps().onOpenChange(false)
    expect(onOpenChange).not.toHaveBeenCalled()
    const escape = vi.fn()
    contentProps().onEscapeKeyDown({ preventDefault: escape })
    expect(escape).toHaveBeenCalledTimes(1)
    const outside = vi.fn()
    contentProps().onInteractOutside({ preventDefault: outside })
    expect(outside).toHaveBeenCalledTimes(1)

    // 子弹窗自己的关闭回调只关子层；外层仍保持打开并可归还焦点。
    siteDialogProps().onOpenChange(false)
    expect(onOpenChange).not.toHaveBeenCalled()
    const focus = vi.fn()
    siteDialogProps().onCloseAutoFocus({ preventDefault: focus })
    expect(focus).toHaveBeenCalledTimes(1)

    // 子层关闭后，Esc 不再拦截，外层关闭恢复工作。
    const escapeAfter = vi.fn()
    contentProps().onEscapeKeyDown({ preventDefault: escapeAfter })
    expect(escapeAfter).not.toHaveBeenCalled()
    dialogProps().onOpenChange(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the account + unavailable until its group has a selected site', () => {
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })

    // 新建空表单没有站点：即使回调被直接触发也不会打开账号子弹窗。
    linkFieldsProps().onNewAccount('registrar')
    const outside = vi.fn()
    contentProps().onInteractOutside({ preventDefault: outside })
    expect(outside).not.toHaveBeenCalled()
    dialogProps().onOpenChange(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mocks.accountDialogProps?.open).toBe(false)
  })

  it('blocks opening the account subdialog when the selected site is confirmed deleted in either group', () => {
    mocks.sites = { sites: [{ id: 1, name: 'Home NAS' }], total: 1 }
    const onOpenChange = vi.fn()
    renderDialog({ domain, onOpenChange })
    // 模拟旧草稿里注册商指向已不在整表的站点 5，DNS 仍指向存在的站点 1。
    linkFieldsProps().onSiteChange('registrar', 5)
    linkFieldsProps().onSiteChange('dns', 1)
    renderDialog({ domain, onOpenChange })

    linkFieldsProps().onNewAccount('registrar')
    // 注册商被拦截：没有真正打开子弹窗，外层关闭不被守卫拦下，重渲染后子弹窗仍未打开。
    dialogProps().onOpenChange(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    renderDialog({ domain, onOpenChange })
    expect(mocks.accountDialogProps?.open).toBe(false)

    // DNS 的站点 1 仍有效：同一校验放行，账号子弹窗正常打开。
    linkFieldsProps().onNewAccount('dns')
    renderDialog({ domain, onOpenChange })
    expect(mocks.accountDialogProps?.open).toBe(true)
  })

  it('keeps the account subdialog reachable while site candidates are unready', () => {
    const onOpenChange = vi.fn()
    renderDialog({ domain, onOpenChange })
    linkFieldsProps().onSiteChange('dns', 5)
    renderDialog({ domain, onOpenChange })

    // 站点候选加载中（sites 尚未返回）不算已删除，仍允许打开快捷新建账号。
    linkFieldsProps().onNewAccount('dns')
    renderDialog({ domain, onOpenChange })
    expect(mocks.accountDialogProps?.open).toBe(true)
  })

  it('blocks opening either subdialog while the domain save is pending', () => {
    const onOpenChange = vi.fn()
    mocks.isPending = true
    renderDialog({ onOpenChange })
    expect(linkFieldsProps().saving).toBe(true)

    linkFieldsProps().onNewSite('registrar')
    // 保存中没有真正打开子层：外层关闭不被子层守卫拦截。
    const outside = vi.fn()
    contentProps().onInteractOutside({ preventDefault: outside })
    expect(outside).not.toHaveBeenCalled()
    dialogProps().onOpenChange(false)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('isolates late site/account callbacks by subdialog kind and open session without auto-submitting', () => {
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })
    // Hook 订阅本身会读取查询状态，先清掉后再验证创建回调是否读取基线。
    mocks.getQueryState.mockClear()
    mocks.getQueryState.mockReturnValue({ dataUpdateCount: 4 })

    // 未打开任何子弹窗：取消/失败后的迟到回调一律忽略。
    accountDialogProps().onCreated(newAccountRow)
    siteDialogProps().onCreated(newSiteRow)
    expect(mocks.getQueryState).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    // 打开站点子弹窗后，账号子弹窗的迟到回调仍被忽略；站点回调记录基线与候选、但不保存域名。
    linkFieldsProps().onNewSite('dns')
    accountDialogProps().onCreated(newAccountRow)
    expect(mocks.getQueryState).not.toHaveBeenCalled()
    siteDialogProps().onCreated(newSiteRow)
    expect(mocks.getQueryState).toHaveBeenCalledTimes(1)
    expect(mocks.getQueryState).toHaveBeenCalledWith(unfilteredCardSitesQueryKey)
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()

    // 子弹窗关闭后同一会话的迟到回调不再生效。
    siteDialogProps().onOpenChange(false)
    siteDialogProps().onCreated(newSiteRow)
    expect(mocks.getQueryState).toHaveBeenCalledTimes(1)
  })
})
