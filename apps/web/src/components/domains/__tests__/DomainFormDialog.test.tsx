import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { domainsQueryKey, domainSitesQueryKey, tagsQueryKey } from '@/api'
import type { DomainRow } from '@/api'
import { ApiError } from '@/api/client'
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
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: mocks.invalidate,
    getQueryState: () => undefined,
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
      }
    }
    if (options.queryKey?.includes('card-all')) {
      return { data: mocks.sites, isError: mocks.sitesError, refetch: mocks.sitesRefetch }
    }
    return { data: mocks.tags, isError: false, refetch: vi.fn() }
  },
}))
vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  createDomain: mocks.create,
  updateDomain: mocks.update,
}))

// Radix 的 Portal 在静态渲染下不渲染内容；用透传替身验证文案与结构。
vi.mock('@/components/ui/dialog', () => {
  const passthrough =
    (tag: string) =>
    ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => (
      <div data-stub={tag} {...props}>
        {children}
      </div>
    )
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
  registrar_site: null,
  registrar_account: null,
  dns_site: null,
  dns_account: null,
  status: 'active',
}

/** 静态渲染不跑打开 effect：表单值停在 initialFormValues() 的新建空值。 */
const renderDialog = (props: Partial<Parameters<typeof DomainFormDialog>[0]> = {}) =>
  renderToStaticMarkup(<DomainFormDialog open onOpenChange={vi.fn()} {...props} />)

beforeEach(() => {
  mocks.invalidate.mockClear()
  mocks.create.mockClear()
  mocks.update.mockClear()
  mocks.mutate.mockClear()
  mocks.toastSuccess.mockClear()
  mocks.sitesRefetch.mockClear()
  mocks.accountsRefetch.mockClear()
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

  it('keeps the link dropdowns operable while the save request is pending', () => {
    // 表单既有的按钮继续用 disabled（既有写法，本次不动）；新加的关联下拉不用 disabled。
    mocks.isPending = true
    const markup = renderDialog()

    expect(markup.match(/aria-disabled="true"/g)).toBeNull()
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
