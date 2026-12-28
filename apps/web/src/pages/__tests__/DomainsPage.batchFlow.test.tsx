import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { DomainDto, DomainListDto } from '@loom/contracts/domains'
import type { DomainListParams } from '@/api'
import { ApiError } from '@/api/client'
import { domainListQueryKey } from '@/api'
import { INVALIDATED_BATCH_DELETE_MESSAGE } from '@/components/domains/DomainBatchDeleteDialog'
import {
  domainListReducer,
  toDomainListParams,
  type DomainListAction,
  type DomainListState,
} from '@/components/domains/domain-list-query'
import DomainsPage from '../DomainsPage'

interface TableProps {
  domains: DomainDto[]
  onToggleDomain: (domain: DomainDto) => void
  onTogglePage: (select: boolean) => void
}

interface PaginationProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
}

interface BarProps {
  count: number
  deleteDisabled?: boolean
  onDelete: () => void
  onClear: () => void
}

interface ToolbarProps {
  onStatusChange: (status: DomainListState['status']) => void
  onTagChange: (tag: string | null) => void
}

interface DialogRootProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

interface EventLike {
  preventDefault: () => void
}

const mocks = vi.hoisted(() => {
  interface Frame {
    states: Map<number, unknown>
    refs: Map<number, { current: unknown }>
    stateIndex: number
    refIndex: number
  }
  const frames = new Map<string, Frame>()
  let currentFrame = 'page'
  const frameFor = (name: string) => {
    let frame = frames.get(name)
    if (!frame) {
      frame = { states: new Map(), refs: new Map(), stateIndex: 0, refIndex: 0 }
      frames.set(name, frame)
    }
    return frame
  }
  const hooks = {
    dialogGeneration: 0,
    beginPageRender() {
      currentFrame = 'page'
      const frame = frameFor('page')
      frame.stateIndex = 0
      frame.refIndex = 0
    },
    runInFrame<T>(name: string, run: () => T): T {
      const previous = currentFrame
      const frame = frameFor(name)
      frame.stateIndex = 0
      frame.refIndex = 0
      currentFrame = name
      try {
        return run()
      } finally {
        currentFrame = previous
      }
    },
    useState<T>(initial: T | (() => T)) {
      const frame = frameFor(currentFrame)
      const index = frame.stateIndex++
      if (!frame.states.has(index)) {
        frame.states.set(index, typeof initial === 'function' ? (initial as () => T)() : initial)
      }
      const setState = (next: T | ((previous: T) => T)) => {
        const previous = frame.states.get(index) as T
        frame.states.set(
          index,
          typeof next === 'function' ? (next as (value: T) => T)(previous) : next,
        )
      }
      return [frame.states.get(index) as T, setState] as const
    },
    useRef<T>(initial: T) {
      const frame = frameFor(currentFrame)
      const index = frame.refIndex++
      if (!frame.refs.has(index)) frame.refs.set(index, { current: initial })
      return frame.refs.get(index) as { current: T }
    },
    reset() {
      frames.clear()
      currentFrame = 'page'
      hooks.dialogGeneration = 0
    },
  }
  return {
    hooks,
    client: null as QueryClient | null,
    observer: null as QueryObserver<DomainListDto> | null,
    observerKey: null as string | null,
    unsubscribe: null as (() => void) | null,
    listState: {
      q: '',
      status: 'all',
      tag: null,
      site: null,
      sort: 'id',
      order: 'asc',
      page: 1,
      pageSize: 20,
    } as DomainListState,
    searchInput: '',
    listDispatch: (action: DomainListAction) => {
      void action
    },
    domainListLocalDate: undefined as string | null | undefined,
    listQueue: [] as { promise: Promise<DomainListDto> }[],
    listCalls: [] as DomainListParams[],
    fallbackListData: undefined as DomainListDto | undefined,
    listDomains: vi.fn(),
    batchDeleteDomains: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
    systemDate: {
      status: 'ready' as 'ready' | 'error' | 'loading',
      localDate: '2026-12-31' as string | null,
      errorKind: null as string | null,
      stale: false,
      refreshErrorKind: null as string | null,
      retrying: false,
      retry: vi.fn(),
    },
    tableProps: undefined as TableProps | undefined,
    paginationProps: undefined as PaginationProps | undefined,
    barProps: undefined as BarProps | undefined,
    toolbarProps: undefined as ToolbarProps | undefined,
    dialogRootProps: undefined as DialogRootProps | undefined,
    dialogContentProps: undefined as Record<string, unknown> | undefined,
    dialogActionProps: undefined as Record<string, unknown> | undefined,
    dialogCancelProps: undefined as Record<string, unknown> | undefined,
    /** 模拟 Radix 关闭退场：open=false 后的一小段时间里内容仍挂载在 DOM 中。 */
    dialogKeepsExitDom: false,
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: mocks.hooks.useState,
    useRef: mocks.hooks.useRef,
    useEffect: () => {},
  }
})

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQueryClient: () => {
      if (!mocks.client) throw new Error('测试缺少 QueryClient')
      return mocks.client
    },
    useMutation: (options: {
      mutationFn: (variables: unknown) => Promise<unknown>
      onSuccess?: (data: unknown) => void
      onError?: (error: unknown) => void
    }) => {
      const [isPending, setIsPending] = mocks.hooks.useState(false)
      const optionsRef = mocks.hooks.useRef(options)
      optionsRef.current = options
      const mutate = (
        variables: unknown,
        callbacks?: { onSettled?: (...args: unknown[]) => void },
      ) => {
        setIsPending(true)
        let pending: Promise<unknown>
        try {
          pending = Promise.resolve(optionsRef.current.mutationFn(variables))
        } catch (error) {
          pending = Promise.reject(error)
        }
        void pending.then(
          (data) => {
            optionsRef.current.onSuccess?.(data)
            callbacks?.onSettled?.(data, null, variables)
            setIsPending(false)
          },
          (error: unknown) => {
            optionsRef.current.onError?.(error)
            callbacks?.onSettled?.(undefined, error, variables)
            setIsPending(false)
          },
        )
      }
      return { isPending, mutate, mutateAsync: mutate }
    },
  }
})

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    listDomains: mocks.listDomains,
    batchDeleteDomains: mocks.batchDeleteDomains,
  }
})

vi.mock('@/components/system-settings/use-system-local-date', () => ({
  useSystemLocalDate: () => mocks.systemDate,
}))

vi.mock('@/components/domains/use-domain-toolbar-options', () => ({
  useDomainToolbarOptions: () => ({
    tags: [],
    sites: [],
    tagsFailed: false,
    sitesFailed: false,
    tagsRetrying: false,
    sitesRetrying: false,
    retryTags: vi.fn(),
    retrySites: vi.fn(),
  }),
}))

vi.mock('@/components/domains/use-domain-list', () => ({
  useDomainList: (localDate: string | null) => {
    mocks.domainListLocalDate = localDate
    const emptyQuery = {
      data: undefined,
      isError: false,
      isPending: true,
      isSuccess: false,
      isFetching: false,
      error: null,
      refetch: () => Promise.resolve(),
    }
    const result =
      localDate === null || !mocks.observer ? emptyQuery : mocks.observer.getCurrentResult()
    return {
      state: mocks.listState,
      searchInput: mocks.searchInput,
      setSearchInput: (value: string) => {
        mocks.searchInput = value
      },
      setSearchComposing: () => {},
      setStatus: (status: DomainListState['status']) =>
        mocks.listDispatch({ type: 'status', status }),
      setTag: (tag: string | null) => mocks.listDispatch({ type: 'tag', tag }),
      setSite: (site: number | null) => mocks.listDispatch({ type: 'site', site }),
      setSort: (sort: DomainListState['sort'], order: DomainListState['order']) =>
        mocks.listDispatch({ type: 'sort', sort, order }),
      setPage: (page: number) => mocks.listDispatch({ type: 'page', page }),
      setPageSize: (pageSize: number) => mocks.listDispatch({ type: 'pageSize', pageSize }),
      clearFilters: () => {
        mocks.searchInput = ''
        mocks.listDispatch({ type: 'resetFilters' })
      },
      query: {
        ...result,
        refetch: (options?: { cancelRefetch?: boolean }) =>
          mocks.observer ? mocks.observer.refetch(options) : Promise.resolve(),
      },
    }
  },
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: { isError: boolean; refetch: (options?: unknown) => unknown }) => ({
    retrying: false,
    showError: query.isError,
    retry: () => {
      void query.refetch({ cancelRefetch: false })
    },
  }),
}))

vi.mock('@/components/shared/use-dialog-focus', () => ({
  useDetailDialogFocus: () => ({
    captureOpener: vi.fn(),
    closeFocusHandler: () => vi.fn(),
    handOffDetail: vi.fn(),
    resetDetailHandoff: vi.fn(),
  }),
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: { title: string }) => (
    <div data-stub="query-error-state">{props.title}</div>
  ),
}))

vi.mock('@/components/system-settings/SystemTimeZoneError', () => ({
  SystemTimeZoneError: (props: { errorKind: string }) => (
    <div data-stub="time-zone-error">{props.errorKind}</div>
  ),
}))

vi.mock('@/components/shared/ListFillSkeleton', () => ({
  ListFillSkeleton: () => <div data-stub="skeleton" />,
}))

vi.mock('@/components/domains/DomainCardListSkeleton', () => ({
  DomainCardListSkeleton: () => null,
}))

vi.mock('@/components/domains/DomainCardList', () => ({
  DomainCardList: () => null,
}))

vi.mock('@/components/domains/DomainDetailSheet', () => ({
  DomainDetailSheet: () => null,
}))

vi.mock('@/components/domains/DomainFormDialog', () => ({
  DomainFormDialog: () => null,
}))

vi.mock('@/components/domains/DomainDeleteDialog', () => ({
  DomainDeleteDialog: () => null,
}))

vi.mock('@/components/domains/DomainToolbar', () => ({
  DomainToolbar: (props: ToolbarProps) => {
    mocks.toolbarProps = props
    return <div data-stub="toolbar" />
  },
}))

vi.mock('@/components/domains/DomainTable', () => ({
  DOMAIN_TABLE_COLUMNS: [],
  DomainTable: (props: TableProps) => {
    mocks.tableProps = props
    return (
      <div data-stub="domain-table">{props.domains.map((domain) => domain.name).join(',')}</div>
    )
  },
}))

vi.mock('@/components/domains/DomainBatchBar', () => ({
  DomainBatchBar: (props: BarProps) => {
    mocks.barProps = props
    return <div data-stub="batch-bar">BATCH_BAR</div>
  },
}))

vi.mock('@/components/shared/Pagination', () => ({
  Pagination: (props: PaginationProps) => {
    mocks.paginationProps = props
    return <div data-stub="pagination" />
  },
}))

vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough =
    (tag: string, record: (props: Record<string, unknown>) => void) =>
    ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) => {
      record(rest)
      return (
        <div data-stub={tag} data-disabled={String(rest['aria-disabled'] ?? false)}>
          {children}
        </div>
      )
    }
  return {
    AlertDialog: ({ open, onOpenChange, children }: DialogRootProps & { children?: ReactNode }) => {
      mocks.dialogRootProps = { open, onOpenChange }
      return (
        <div data-stub="alert-dialog" data-open={String(open)}>
          {open || mocks.dialogKeepsExitDom ? children : null}
        </div>
      )
    },
    AlertDialogContent: passthrough('dialog-content', (props) => {
      mocks.dialogContentProps = props
    }),
    AlertDialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    AlertDialogTitle: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    AlertDialogDescription: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    AlertDialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    AlertDialogCancel: passthrough('dialog-cancel', (props) => {
      mocks.dialogCancelProps = props
    }),
    AlertDialogAction: passthrough('dialog-action', (props) => {
      mocks.dialogActionProps = props
    }),
  }
})

vi.mock('@/components/domains/DomainBatchDeleteDialog', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/components/domains/DomainBatchDeleteDialog')>()
  return {
    ...actual,
    DomainBatchDeleteDialog: (
      props: Parameters<typeof actual.DomainBatchDeleteDialog>[0],
    ): ReactNode =>
      mocks.hooks.runInFrame(`dialog:${mocks.hooks.dialogGeneration}`, () =>
        actual.DomainBatchDeleteDialog(props),
      ),
  }
})

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    dismiss: vi.fn(),
  },
}))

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

function domain(
  id: number,
  name: string,
  expiresOn: string,
  status: DomainDto['status'] = 'expired',
): DomainDto {
  return {
    id,
    name,
    expires_on: expiresOn,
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
    status,
  }
}

function listData(
  today: string,
  domains: DomainDto[],
  overrides: Partial<DomainListDto> = {},
): DomainListDto {
  return {
    domains,
    total: domains.length,
    page: 1,
    pageSize: 20,
    today,
    ...overrides,
  }
}

function queueList() {
  const pending = deferred<DomainListDto>()
  mocks.listQueue.push({ promise: pending.promise })
  return pending
}

function syncListObserver() {
  const localDate = mocks.systemDate.status === 'ready' ? mocks.systemDate.localDate : null
  if (localDate === null || !mocks.client) return
  const params = toDomainListParams(mocks.listState)
  const key = JSON.stringify(domainListQueryKey(params, localDate))
  if (!mocks.observer) {
    const observer = new QueryObserver<DomainListDto>(mocks.client, {
      queryKey: domainListQueryKey(params, localDate),
      queryFn: () => mocks.listDomains(params),
      retry: false,
      staleTime: 0,
    })
    mocks.observer = observer
    mocks.observerKey = key
    mocks.unsubscribe = observer.subscribe(() => {})
    return
  }
  if (mocks.observerKey !== key) {
    mocks.observerKey = key
    mocks.observer.setOptions({
      queryKey: domainListQueryKey(params, localDate),
      queryFn: () => mocks.listDomains(params),
      retry: false,
      staleTime: 0,
    })
  }
}

function renderPage() {
  mocks.hooks.beginPageRender()
  mocks.tableProps = undefined
  mocks.paginationProps = undefined
  mocks.barProps = undefined
  mocks.toolbarProps = undefined
  mocks.dialogContentProps = undefined
  mocks.dialogActionProps = undefined
  mocks.dialogCancelProps = undefined
  syncListObserver()
  return renderToStaticMarkup(<DomainsPage />)
}

function openBatchDialog() {
  if (!mocks.barProps) throw new Error('缺少批量操作栏')
  mocks.hooks.dialogGeneration += 1
  mocks.barProps.onDelete()
  return renderPage()
}

async function settle() {
  await flush()
  await flush()
  await flush()
}

function clickDialogAction() {
  if (!mocks.dialogActionProps) throw new Error('缺少批量删除确认按钮')
  const event: EventLike = { preventDefault: vi.fn() }
  const click = mocks.dialogActionProps.onClick
  if (typeof click !== 'function') throw new Error('确认按钮缺少 onClick')
  click(event)
  return event
}

beforeEach(() => {
  mocks.hooks.reset()
  mocks.client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  mocks.observer = null
  mocks.observerKey = null
  mocks.unsubscribe = null
  mocks.listState = {
    q: '',
    status: 'all',
    tag: null,
    site: null,
    sort: 'id',
    order: 'asc',
    page: 1,
    pageSize: 20,
  }
  mocks.searchInput = ''
  mocks.listQueue = []
  mocks.listCalls = []
  mocks.fallbackListData = undefined
  mocks.listDomains.mockReset()
  mocks.listDomains.mockImplementation((params: DomainListParams) => {
    mocks.listCalls.push(params)
    const next = mocks.listQueue.shift()
    if (next) return next.promise
    if (mocks.fallbackListData) return Promise.resolve(mocks.fallbackListData)
    return new Promise<DomainListDto>(() => {})
  })
  mocks.batchDeleteDomains.mockReset()
  mocks.batchDeleteDomains.mockImplementation(() => new Promise(() => {}))
  mocks.toastSuccess.mockReset()
  mocks.toastError.mockReset()
  mocks.systemDate = {
    status: 'ready',
    localDate: '2026-12-31',
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    retrying: false,
    retry: vi.fn(),
  }
  mocks.tableProps = undefined
  mocks.paginationProps = undefined
  mocks.barProps = undefined
  mocks.toolbarProps = undefined
  mocks.dialogRootProps = undefined
  mocks.dialogContentProps = undefined
  mocks.dialogActionProps = undefined
  mocks.dialogCancelProps = undefined
  mocks.dialogKeepsExitDom = false
})

mocks.listDispatch = (action: DomainListAction) => {
  mocks.listState = domainListReducer(mocks.listState, action)
}

afterEach(() => {
  mocks.unsubscribe?.()
  mocks.unsubscribe = null
  mocks.client?.clear()
})

describe('DomainsPage batch selection across pagination', () => {
  it('keeps a status-filtered selection across an uncached page switch, disables deletion while pending, then merges pages', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const page1 = queueList()
    renderPage()
    page1.resolve(listData('2026-12-31', [row1], { total: 2, page: 1, pageSize: 20 }))
    await flush()
    renderPage()

    if (!mocks.tableProps) throw new Error('第一页表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)

    const page2 = queueList()
    mocks.paginationProps?.onPageChange(2)
    const pendingMarkup = renderPage()
    expect(mocks.tableProps).toBeUndefined()
    expect(pendingMarkup).not.toContain(row1.name)
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.barProps?.deleteDisabled).toBe(true)
    if (!mocks.barProps) throw new Error('等待分页时批量操作栏消失')
    mocks.barProps.onDelete()
    renderPage()
    expect(mocks.dialogRootProps?.open ?? false).toBe(false)

    page2.resolve(listData('2026-12-31', [row2], { total: 2, page: 2, pageSize: 20 }))
    await flush()
    renderPage()
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.barProps?.deleteDisabled).toBe(false)
    if (!mocks.tableProps) throw new Error('第二页表格未渲染')
    mocks.tableProps.onToggleDomain(row2)
    renderPage()
    expect(mocks.barProps?.count).toBe(2)

    openBatchDialog()
    const dialogMarkup = renderPage()
    expect(dialogMarkup).toContain('删除选中的 2 个域名？')
    expect(dialogMarkup).toContain(row1.name)
    expect(dialogMarkup).toContain(row2.name)
  })

  it('keeps the selection across a same-day page-size change and merges records from the new page', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2, page: 1, pageSize: 20 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('初始表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const resized = queueList()
    mocks.paginationProps?.onPageSizeChange(50)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.barProps?.deleteDisabled).toBe(true)

    resized.resolve(listData('2026-12-31', [row1, row2], { total: 2, page: 1, pageSize: 50 }))
    await flush()
    renderPage()
    expect(mocks.barProps?.count).toBe(1)
    if (!mocks.tableProps) throw new Error('调整每页条数后的表格未渲染')
    mocks.tableProps.onToggleDomain(row2)
    renderPage()
    expect(mocks.barProps?.count).toBe(2)
  })

  it('keeps the selection through cached pages and rapid back-and-forth switches', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2, page: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const second = queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    second.resolve(listData('2026-12-31', [row2], { total: 2, page: 2 }))
    await flush()
    renderPage()
    expect(mocks.tableProps?.domains.map((item) => item.id)).toEqual([2])
    expect(mocks.barProps?.count).toBe(1)

    // 切回已缓存的第 1 页：即使后台重取悬挂，缓存快照有效，选择与删除入口保留。
    mocks.paginationProps?.onPageChange(1)
    renderPage()
    expect(mocks.tableProps?.domains.map((item) => item.id)).toEqual([1])
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.barProps?.deleteDisabled).toBe(false)

    // 再快速切到已缓存的第 2 页，不丢第 1 页的选择，并可合并勾选。
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    expect(mocks.tableProps?.domains.map((item) => item.id)).toEqual([2])
    expect(mocks.barProps?.count).toBe(1)
    if (!mocks.tableProps) throw new Error('缓存第二页未渲染')
    mocks.tableProps.onToggleDomain(row2)
    renderPage()
    expect(mocks.barProps?.count).toBe(2)
  })

  it('keeps the selection while rapidly returning to a cached page before an uncached page resolves', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const second = queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    expect(mocks.tableProps).toBeUndefined()
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.barProps?.deleteDisabled).toBe(true)

    // 加载态下分页条不渲染；直接用同一分页动作切回，验证查询键回切缓存。
    mocks.listDispatch({ type: 'page', page: 1 })
    renderPage()
    expect(mocks.tableProps?.domains.map((item) => item.id)).toEqual([1])
    expect(mocks.barProps?.count).toBe(1)

    mocks.listDispatch({ type: 'page', page: 2 })
    renderPage()
    expect(mocks.tableProps).toBeUndefined()
    expect(mocks.barProps?.count).toBe(1)

    second.resolve(listData('2026-12-31', [row2], { total: 2, page: 2 }))
    await flush()
    renderPage()
    expect(mocks.tableProps?.domains.map((item) => item.id)).toEqual([2])
    expect(mocks.barProps?.count).toBe(1)
  })

  it('invalidates a status-filtered selection when the client date changes during a pending page and does not revive it', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const page2 = queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)

    queueList()
    mocks.systemDate = { ...mocks.systemDate, localDate: '2027-01-01' }
    renderPage()
    expect(mocks.barProps).toBeUndefined()

    // 切回原日期并让旧请求返回：已失效的勾选不能复活。
    mocks.systemDate = { ...mocks.systemDate, localDate: '2026-12-31' }
    renderPage()
    page2.resolve(listData('2026-12-31', [row2], { total: 2, page: 2 }))
    await flush()
    renderPage()
    expect(mocks.barProps).toBeUndefined()
  })

  it('invalidates a status-filtered selection when only the server snapshot date changes during pending', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const page2 = queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    page2.resolve(listData('2027-01-01', [row2], { total: 2, page: 2 }))
    await flush()
    const changedMarkup = renderPage()
    expect(changedMarkup).toContain(row2.name)
    expect(mocks.barProps).toBeUndefined()

    mocks.paginationProps?.onPageChange(1)
    renderPage()
    expect(mocks.barProps).toBeUndefined()
  })

  it('invalidates a status-filtered selection when the pending request fails, even after going back', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const page2 = queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    page2.reject(new Error('request failed'))
    await flush()
    const failedMarkup = renderPage()
    expect(failedMarkup).toContain('域名列表加载失败。')
    expect(mocks.barProps).toBeUndefined()

    mocks.paginationProps?.onPageChange(1)
    renderPage()
    expect(mocks.barProps).toBeUndefined()
  })

  it('invalidates a status-filtered selection when filters change during pending and does not revive them', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)

    queueList()
    mocks.toolbarProps?.onTagChange('work')
    renderPage()
    expect(mocks.barProps).toBeUndefined()

    mocks.toolbarProps?.onTagChange(null)
    renderPage()
    renderPage()
    expect(mocks.barProps).toBeUndefined()
  })

  it('invalidates a status-filtered selection when the system timezone blocks, and does not revive it after recovery', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()

    const page2 = queueList()
    mocks.paginationProps?.onPageChange(2)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)

    mocks.systemDate = {
      ...mocks.systemDate,
      status: 'error',
      localDate: null,
      errorKind: 'unavailable',
    }
    const blockedMarkup = renderPage()
    expect(blockedMarkup).toContain('time-zone-error')
    expect(mocks.barProps).toBeUndefined()

    mocks.systemDate = {
      ...mocks.systemDate,
      status: 'ready',
      localDate: '2026-12-31',
      errorKind: null,
    }
    renderPage()
    page2.resolve(listData('2026-12-31', [row2], { total: 2, page: 2 }))
    await flush()
    renderPage()
    expect(mocks.barProps).toBeUndefined()
  })

  it('preserves an unfiltered selection across server date changes but still blocks deletion while the timezone is unavailable', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20', 'expired')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)

    const nextDay = queueList()
    mocks.systemDate = { ...mocks.systemDate, localDate: '2027-01-01' }
    renderPage()
    nextDay.resolve(listData('2027-01-01', [row1], { total: 1 }))
    await flush()
    renderPage()
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.barProps?.deleteDisabled).toBe(false)

    openBatchDialog()
    expect(mocks.dialogRootProps?.open).toBe(true)
    mocks.systemDate = {
      ...mocks.systemDate,
      status: 'error',
      localDate: null,
      errorKind: 'corrupted',
    }
    renderPage()
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(mocks.batchDeleteDomains).not.toHaveBeenCalled()

    mocks.systemDate = {
      ...mocks.systemDate,
      status: 'ready',
      localDate: '2027-01-01',
      errorKind: null,
    }
    renderPage()
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(false)
  })

  it('closes an unsubmitted confirmation immediately when the dated context expires and does not reopen it on return', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const first = queueList()
    renderPage()
    first.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('第一页未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()
    expect(mocks.dialogRootProps?.open).toBe(true)

    queueList()
    mocks.systemDate = { ...mocks.systemDate, localDate: '2027-01-01' }
    renderPage()
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(false)

    mocks.systemDate = { ...mocks.systemDate, localDate: '2026-12-31' }
    renderPage()
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(mocks.barProps).toBeUndefined()
    expect(mocks.batchDeleteDomains).not.toHaveBeenCalled()
  })
})

describe('DomainsPage batch delete after submission', () => {
  it('keeps an in-flight dialog open after the context disappears and shows the settlement error without retry', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1]))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const request = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(request.promise)
    clickDialogAction()
    // 同一轮里上下文立即失效：尚未重渲染前系统时区已阻断。
    mocks.systemDate = {
      ...mocks.systemDate,
      status: 'error',
      localDate: null,
      errorKind: 'unavailable',
    }
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)
    expect(mocks.dialogCancelProps?.['aria-disabled']).toBe(true)
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)
    // 再次渲染仍保持打开：不会因父组件状态更新被误关。
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)

    // 请求失败后必须留在框内展示错误与重新选择提示，不能再提交旧目标。
    request.reject(new TypeError('fetch failed'))
    await flush()
    const failedMarkup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(failedMarkup).toContain('网络错误，请重试')
    expect(failedMarkup).toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)

    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)

    // 即使上下文切回原值，已失效的确认也不能重新可重试。
    mocks.systemDate = {
      ...mocks.systemDate,
      status: 'ready',
      localDate: '2026-12-31',
      errorKind: null,
    }
    renderPage()
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)
  })

  it('keeps a valid-context failure retryable and prevents duplicate in-flight submissions', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const failing = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(failing.promise)
    clickDialogAction()
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)

    failing.reject(new ApiError(500, 'request_failed'))
    await flush()
    const failedMarkup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(failedMarkup).toContain('批量删除失败（request_failed）')
    expect(failedMarkup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(mocks.dialogActionProps?.['aria-disabled']).not.toBe(true)

    const retry = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(retry.promise)
    mocks.fallbackListData = listData('2026-12-31', [], { total: 0 })
    clickDialogAction()
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(2)
    expect(mocks.batchDeleteDomains).toHaveBeenLastCalledWith([{ id: 1, name: 'one.example' }])

    retry.resolve({ deletedCount: 1 })
    await settle()
    renderPage()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已删除 1 个域名', { duration: 4000 })
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(mocks.barProps).toBeUndefined()
  })

  it('refetches the list after a conflict and keeps the dialog open with a visible invalidation notice when that refetch fails', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const conflict = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(conflict.promise)
    clickDialogAction()
    const refetch = queueList()
    conflict.reject(new ApiError(409, 'batch_conflict'))
    await flush()
    expect(mocks.listCalls).toHaveLength(2)
    let markup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(markup).toContain('选中域名的信息已变化（可能已被删除或改名）')

    refetch.reject(new Error('refetch failed'))
    await flush()
    markup = renderPage()
    expect(mocks.listCalls).toHaveLength(2)
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(markup).toContain('选中域名的信息已变化（可能已被删除或改名）')
    expect(markup).toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)

    // 列表重试恢复后上下文 key 回到原值，但已锁存的失效状态不能重新允许旧目标重试。
    mocks.fallbackListData = listData('2026-12-31', [row1], { total: 1 })
    await mocks.observer?.refetch({ cancelRefetch: false })
    await flush()
    markup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(markup).toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)
  })

  it('preserves newly selected targets when an earlier submitted round succeeds, and ignores stale close callbacks', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1, row2], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const oldRequest = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(oldRequest.promise)
    clickDialogAction()
    mocks.fallbackListData = listData('2026-12-31', [row2], { total: 1 })

    // 上下文变化（切换筛选）后旧请求仍在途：本轮确认框保持打开。
    mocks.toolbarProps?.onTagChange('work')
    renderPage()
    await flush()
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(mocks.barProps).toBeUndefined()

    // 回到原筛选并勾选新目标，旧请求随后成功：只能移除旧目标，不能清掉新勾选。
    mocks.toolbarProps?.onTagChange(null)
    renderPage()
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('切回筛选后表格未渲染')
    expect(mocks.tableProps.domains.map((item) => item.id)).toEqual([2])
    mocks.tableProps.onToggleDomain(row2)
    renderPage()
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.dialogRootProps?.open).toBe(true)

    oldRequest.resolve({ deletedCount: 1 })
    await settle()
    renderPage()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已删除 1 个域名', { duration: 4000 })
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(mocks.barProps?.count).toBe(1)
    expect(mocks.tableProps?.domains.map((item) => item.id)).toEqual([2])

    // 旧轮次的关闭回调不能关掉或覆盖新弹窗里的错误。
    const staleOpenChange = mocks.dialogRootProps?.onOpenChange
    openBatchDialog()
    expect(mocks.dialogRootProps?.open).toBe(true)
    const newRequest = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(newRequest.promise)
    clickDialogAction()
    newRequest.reject(new ApiError(500, 'request_failed'))
    await flush()
    let markup = renderPage()
    expect(markup).toContain('批量删除失败（request_failed）')
    expect(mocks.dialogRootProps?.open).toBe(true)

    staleOpenChange?.(false)
    markup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(markup).toContain('批量删除失败（request_failed）')
  })

  it('keeps the frozen target visible for an expired-filter round after its selection clears', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const request = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(request.promise)
    clickDialogAction()
    queueList()
    mocks.systemDate = { ...mocks.systemDate, localDate: '2027-01-01' }
    renderPage()
    renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(mocks.barProps).toBeUndefined()

    request.reject(new ApiError(409, 'batch_conflict'))
    await flush()
    const markup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(markup).toContain('one.example')
    expect(markup).toContain('选中域名的信息已变化（可能已被删除或改名）')
    expect(markup).toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)
  })

  it('keeps the exit DOM free of error alerts after a successful batch delete and cannot resubmit the old target', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1, row2], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const request = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(request.promise)
    clickDialogAction()
    mocks.fallbackListData = listData('2026-12-31', [row2], { total: 1 })
    // 成功结算触发清勾选并关闭；Radix 退场动画期间内容仍挂载，error 不能在这段时间出现。
    mocks.dialogKeepsExitDom = true
    request.resolve({ deletedCount: 1 })
    await settle()

    const exitMarkup = renderPage()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已删除 1 个域名', { duration: 4000 })
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(exitMarkup).toContain('删除选中的 1 个域名？')
    expect(exitMarkup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(exitMarkup).not.toContain('role="alert"')

    // 退场中的确认按钮不能把已成功的旧目标再提交一次。
    const blocked = clickDialogAction()
    expect(blocked.preventDefault).toHaveBeenCalled()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)

    // 下一轮重新打开不残留上一次成功的标记：新目标可以正常提交。
    mocks.dialogKeepsExitDom = false
    renderPage()
    if (!mocks.tableProps) throw new Error('刷新后表格未渲染')
    mocks.tableProps.onToggleDomain(row2)
    renderPage()
    openBatchDialog()
    const reopenedMarkup = renderPage()
    expect(reopenedMarkup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(reopenedMarkup).not.toContain('role="alert"')
    expect(mocks.dialogActionProps?.['aria-disabled']).not.toBe(true)

    const next = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(next.promise)
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(2)
    expect(mocks.batchDeleteDomains).toHaveBeenLastCalledWith([{ id: 2, name: 'two.example' }])
    next.resolve({ deletedCount: 1 })
  })

  it('keeps the exit DOM free of errors when a submitted dated batch crosses midnight before succeeding', async () => {
    mocks.listState.status = 'expired'
    const row1 = domain(1, 'one.example', '2026-12-20')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const request = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(request.promise)
    clickDialogAction()
    const nextDay = queueList()
    mocks.systemDate = { ...mocks.systemDate, localDate: '2027-01-01' }
    renderPage()
    renderPage()
    // 在途期间跨日：在途锁保留、确认框不关闭，请求也不丢。
    expect(mocks.dialogRootProps?.open).toBe(true)
    expect(mocks.dialogActionProps?.['aria-disabled']).toBe(true)
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(1)

    const refreshed = listData('2027-01-01', [], { total: 0 })
    mocks.fallbackListData = refreshed
    nextDay.resolve(refreshed)
    await flush()
    mocks.dialogKeepsExitDom = true
    request.resolve({ deletedCount: 1 })
    await settle()

    const exitMarkup = renderPage()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已删除 1 个域名', { duration: 4000 })
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(exitMarkup).toContain('删除选中的 1 个域名？')
    expect(exitMarkup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(exitMarkup).not.toContain('role="alert"')
  })

  it('does not invent an invalidation notice while a valid-context failure closes, and a reopened round is clean', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const row2 = domain(2, 'two.example', '2026-12-21')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1, row2], { total: 2 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const failing = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(failing.promise)
    clickDialogAction()
    failing.reject(new ApiError(500, 'request_failed'))
    await flush()
    let markup = renderPage()
    expect(markup).toContain('批量删除失败（request_failed）')
    expect(markup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)

    // 用户主动取消关闭：退场时页面清掉 openedContextKey，但不能因此捏造失效提示。
    mocks.dialogKeepsExitDom = true
    mocks.dialogRootProps?.onOpenChange?.(false)
    markup = renderPage()
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(markup).toContain('删除选中的 1 个域名？')
    expect(markup).toContain('批量删除失败（request_failed）')
    expect(markup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)

    // 关闭后重新打开新一轮：不残留失败错误或失效状态，能正常提交新目标。
    mocks.dialogKeepsExitDom = false
    renderPage()
    mocks.barProps?.onClear()
    renderPage()
    if (!mocks.tableProps) throw new Error('关闭后表格未渲染')
    mocks.tableProps.onToggleDomain(row2)
    renderPage()
    openBatchDialog()
    markup = renderPage()
    expect(markup).not.toContain('批量删除失败（request_failed）')
    expect(markup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(mocks.dialogActionProps?.['aria-disabled']).not.toBe(true)

    const next = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(next.promise)
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(2)
    expect(mocks.batchDeleteDomains).toHaveBeenLastCalledWith([{ id: 2, name: 'two.example' }])
    next.resolve({ deletedCount: 1 })
  })

  it('clears a prior failure error when the retried batch succeeds while the exit DOM is still mounted', async () => {
    const row1 = domain(1, 'one.example', '2026-12-20')
    const initial = queueList()
    renderPage()
    initial.resolve(listData('2026-12-31', [row1], { total: 1 }))
    await flush()
    renderPage()
    if (!mocks.tableProps) throw new Error('表格未渲染')
    mocks.tableProps.onToggleDomain(row1)
    renderPage()
    openBatchDialog()

    const failing = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(failing.promise)
    clickDialogAction()
    failing.reject(new ApiError(500, 'request_failed'))
    await flush()
    const markup = renderPage()
    expect(markup).toContain('批量删除失败（request_failed）')
    expect(markup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)

    const retry = deferred<{ deletedCount: number }>()
    mocks.batchDeleteDomains.mockReturnValueOnce(retry.promise)
    clickDialogAction()
    expect(mocks.batchDeleteDomains).toHaveBeenCalledTimes(2)
    mocks.fallbackListData = listData('2026-12-31', [], { total: 0 })
    mocks.dialogKeepsExitDom = true
    retry.resolve({ deletedCount: 1 })
    await settle()

    const exitMarkup = renderPage()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已删除 1 个域名', { duration: 4000 })
    expect(mocks.dialogRootProps?.open).toBe(false)
    expect(exitMarkup).toContain('删除选中的 1 个域名？')
    expect(exitMarkup).not.toContain('批量删除失败（request_failed）')
    expect(exitMarkup).not.toContain(INVALIDATED_BATCH_DELETE_MESSAGE)
    expect(exitMarkup).not.toContain('role="alert"')
  })
})
