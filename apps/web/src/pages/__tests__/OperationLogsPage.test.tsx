import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TABLE_FILL_BODY_CLASS, TABLE_FILL_PAGE_CLASS } from '@/components/shared/list-layout'
import type { OperationLogListState } from '@/components/operation-logs/operation-log-list-query'
import OperationLogsPage from '../OperationLogsPage'
import { makeOperationLogSummary } from '@/components/operation-logs/__tests__/fixtures'

interface CapturedQuery {
  data:
    | {
        logs: ReturnType<typeof makeOperationLogSummary>[]
        total: number
        page: number
        pageSize: number
      }
    | undefined
  isError: boolean
  isPending: boolean
  isFetching: boolean
  isSuccess: boolean
  refetch: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  listState: {
    q: '',
    range: '7d',
    result: 'all',
    module: null,
    action: null,
    page: 1,
    pageSize: 20,
  } as OperationLogListState,
  searchInput: '',
  listHandlers: {
    setSearchInput: vi.fn(),
    setSearchComposing: vi.fn(),
    setRange: vi.fn(),
    setResult: vi.fn(),
    setModule: vi.fn(),
    setAction: vi.fn(),
    setPage: vi.fn(),
    setPageSize: vi.fn(),
    resetFilters: vi.fn(),
  },
  query: undefined as unknown as CapturedQuery,
  retryController: {
    showError: false,
    retrying: false,
    retry: vi.fn(),
  },
  retryCalls: [] as { query: unknown; scope: unknown }[],
  errorProps: undefined as
    | {
        title: string
        description?: string
        onRetry?: () => void
        retrying?: boolean
      }
    | undefined,
  toolbarProps: undefined as Record<string, unknown> | undefined,
  tableProps: undefined as
    | {
        logs: ReturnType<typeof makeOperationLogSummary>[]
        filtered?: boolean
        onClearFilters?: () => void
        onView?: (
          log: ReturnType<typeof makeOperationLogSummary>,
          anchor?: HTMLElement | null,
        ) => void
        activeId?: number | null
      }
    | undefined,
  cardProps: undefined as
    | {
        logs: ReturnType<typeof makeOperationLogSummary>[]
        filtered?: boolean
        onClearFilters?: () => void
        onView?: (
          log: ReturnType<typeof makeOperationLogSummary>,
          anchor?: HTMLElement | null,
        ) => void
        activeId?: number | null
      }
    | undefined,
  detailProps: undefined as
    | {
        log: ReturnType<typeof makeOperationLogSummary> | null
        onOpenChange: (open: boolean) => void
        onCloseAutoFocus?: (event: Event) => void
      }
    | undefined,
  paginationProps: undefined as
    | {
        label: string
        page: number
        pageSize: number
        total: number
        pageSizeOptions?: readonly number[]
        onPageChange: (page: number) => void
        onPageSizeChange?: (pageSize: number) => void
      }
    | undefined,
  focusCalls: [] as { fallbackRef: unknown; options: unknown }[],
  focus: {
    captureOpener: vi.fn(),
    resetDetailHandoff: vi.fn(),
    closeFocusHandler: vi.fn(),
    closeHandler: vi.fn(),
  },
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  stateIndex: 0,
  refIndex: 0,
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: ((initial: unknown) => {
      const index = mocks.stateIndex++
      if (index >= mocks.states.length) {
        mocks.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      }
      const setState = (next: unknown) => {
        mocks.states[index] =
          typeof next === 'function'
            ? (next as (previous: unknown) => unknown)(mocks.states[index])
            : next
      }
      return [mocks.states[index], setState]
    }) as typeof actual.useState,
    useRef: ((initial: unknown) => {
      const index = mocks.refIndex++
      if (index >= mocks.refs.length) mocks.refs[index] = { current: initial }
      return mocks.refs[index]
    }) as typeof actual.useRef,
  }
})

vi.mock('@/components/operation-logs/use-operation-log-list', () => ({
  useOperationLogList: () => ({
    state: mocks.listState,
    searchInput: mocks.searchInput,
    ...mocks.listHandlers,
    query: mocks.query,
  }),
}))

vi.mock('@/components/shared/use-query-retry', () => ({
  useQueryRetry: (query: unknown, scope: unknown) => {
    mocks.retryCalls.push({ query, scope })
    return mocks.retryController
  },
}))

vi.mock('@/components/shared/use-dialog-focus', () => ({
  useDetailDialogFocus: (fallbackRef: unknown, options: unknown) => {
    mocks.focusCalls.push({ fallbackRef, options })
    return {
      captureOpener: mocks.focus.captureOpener,
      resetDetailHandoff: mocks.focus.resetDetailHandoff,
      closeFocusHandler: mocks.focus.closeFocusHandler,
    }
  },
}))

vi.mock('@/components/shared/QueryErrorState', () => ({
  QueryErrorState: (props: {
    title: string
    description?: string
    onRetry?: () => void
    retrying?: boolean
  }) => {
    mocks.errorProps = props
    return (
      <div data-stub="query-error-state">
        <span role="alert">{props.title}</span>
        <span>{props.description}</span>
        <button type="button" onClick={props.onRetry}>
          重试
        </button>
      </div>
    )
  },
}))

vi.mock('@/components/operation-logs/OperationLogToolbar', () => ({
  OperationLogToolbar: (props: Record<string, unknown>) => {
    mocks.toolbarProps = props
    return <div data-stub="operation-log-toolbar">TOOLBAR</div>
  },
}))

vi.mock('@/components/operation-logs/OperationLogTable', () => ({
  OPERATION_LOG_TABLE_COLUMNS: [],
  OperationLogTable: (props: NonNullable<typeof mocks.tableProps>) => {
    mocks.tableProps = props
    return (
      <div data-stub="operation-log-table">
        {props.logs.map((log) => `table-${log.id}`).join(',')}
      </div>
    )
  },
}))

vi.mock('@/components/operation-logs/OperationLogCardList', () => ({
  OperationLogCardList: (props: NonNullable<typeof mocks.cardProps>) => {
    mocks.cardProps = props
    return (
      <div data-stub="operation-log-card-list">
        {props.logs.map((log) => `card-${log.id}`).join(',')}
      </div>
    )
  },
}))

vi.mock('@/components/operation-logs/OperationLogDetailSheet', () => ({
  OperationLogDetailSheet: (props: NonNullable<typeof mocks.detailProps>) => {
    mocks.detailProps = props
    return null
  },
}))

vi.mock('@/components/shared/Pagination', () => ({
  Pagination: (props: NonNullable<typeof mocks.paginationProps>) => {
    mocks.paginationProps = props
    return (
      <nav aria-label={props.label} data-stub="pagination">
        第 {props.page} / {Math.max(1, Math.ceil(props.total / props.pageSize))} 页
      </nav>
    )
  },
}))

const log = makeOperationLogSummary()
const olderLog = makeOperationLogSummary({ id: 100, object_name: 'older.example' })

function setReady(logs = [log], total = 60, page = 2, pageSize = 20) {
  mocks.query.data = { logs, total, page, pageSize }
  mocks.query.isPending = false
  mocks.query.isError = false
  mocks.query.isSuccess = true
  mocks.query.isFetching = false
}

function renderPage() {
  mocks.stateIndex = 0
  mocks.refIndex = 0
  return renderToStaticMarkup(<OperationLogsPage />)
}

beforeEach(() => {
  mocks.listState = {
    q: '',
    range: '7d',
    result: 'all',
    module: null,
    action: null,
    page: 1,
    pageSize: 20,
  }
  mocks.searchInput = ''
  for (const handler of Object.values(mocks.listHandlers)) handler.mockClear()
  mocks.query = {
    data: undefined,
    isError: false,
    isPending: true,
    isFetching: false,
    isSuccess: false,
    refetch: vi.fn(),
  }
  mocks.retryController = { showError: false, retrying: false, retry: vi.fn() }
  mocks.retryCalls = []
  mocks.errorProps = undefined
  mocks.toolbarProps = undefined
  mocks.tableProps = undefined
  mocks.cardProps = undefined
  mocks.detailProps = undefined
  mocks.paginationProps = undefined
  mocks.focusCalls = []
  for (const fn of Object.values(mocks.focus)) fn.mockClear()
  mocks.focus.closeFocusHandler.mockImplementation(() => mocks.focus.closeHandler)
  mocks.states = []
  mocks.refs = []
  mocks.stateIndex = 0
  mocks.refIndex = 0
})

describe('OperationLogsPage toolbar and layout', () => {
  it('shows the 30-day retention note above the toolbar and wires list state and handlers', () => {
    setReady()
    mocks.listState = {
      ...mocks.listState,
      range: '30d',
      result: 'partial',
      module: 'domains',
      action: 'delete',
    }
    mocks.searchInput = 'example'

    const markup = renderPage()

    expect(markup).toContain('role="note"')
    expect(markup).toContain('操作记录自动保留 30 天')
    expect(markup).toContain('默认显示最近 7 天的记录')
    expect(markup).toContain('TOOLBAR')
    expect(markup.indexOf('role="note"')).toBeLessThan(markup.indexOf('TOOLBAR'))
    expect(mocks.toolbarProps).toMatchObject({
      searchInput: 'example',
      range: '30d',
      result: 'partial',
      module: 'domains',
      action: 'delete',
      onResetFilters: mocks.listHandlers.resetFilters,
      onSearchChange: mocks.listHandlers.setSearchInput,
      onSearchCompositionChange: mocks.listHandlers.setSearchComposing,
      onRangeChange: mocks.listHandlers.setRange,
      onResultChange: mocks.listHandlers.setResult,
      onModuleChange: mocks.listHandlers.setModule,
      onActionChange: mocks.listHandlers.setAction,
    })
    expect(
      typeof (mocks.toolbarProps?.filterTriggerRef as { current?: unknown } | undefined)?.current,
    ).toBe('object')
    expect(mocks.retryCalls[0]).toEqual({ query: mocks.query, scope: mocks.listState })
  })

  it('renders responsive card and table views with one shared read-only data set and pagination', () => {
    setReady([log, olderLog], 60, 2, 20)
    mocks.listState = { ...mocks.listState, page: 2, pageSize: 20 }

    const markup = renderPage()

    expect(markup).toContain(
      'role="status" aria-live="polite" class="sr-only">共 60 条操作记录</p>',
    )
    expect(markup).toContain('data-stub="operation-log-table"')
    expect(markup).toContain('data-stub="operation-log-card-list"')
    expect(markup).toContain('table-101,table-100')
    expect(markup).toContain('card-101,card-100')
    expect(markup).toContain('lg:hidden')
    expect(markup).toMatch(/class="hidden lg:flex lg:min-h-0"/)
    expect(markup).toContain('data-stub="pagination"')
    expect(markup).toContain('第 2 / 3 页')
    expect(mocks.tableProps).toMatchObject({
      logs: [log, olderLog],
      filtered: false,
      activeId: null,
      onClearFilters: mocks.listHandlers.resetFilters,
    })
    expect(mocks.cardProps).toMatchObject({
      logs: [log, olderLog],
      filtered: false,
      activeId: null,
      onClearFilters: mocks.listHandlers.resetFilters,
    })
    expect(typeof mocks.tableProps?.onView).toBe('function')
    expect(typeof mocks.cardProps?.onView).toBe('function')
    expect(mocks.paginationProps).toMatchObject({
      label: '操作记录分页',
      page: 2,
      pageSize: 20,
      total: 60,
      pageSizeOptions: [20, 50, 100],
    })
    mocks.paginationProps?.onPageChange(3)
    expect(mocks.listHandlers.setPage).toHaveBeenCalledWith(3)
    mocks.paginationProps?.onPageSizeChange?.(50)
    expect(mocks.listHandlers.setPageSize).toHaveBeenCalledWith(50)
    expect(mocks.errorProps).toBeUndefined()
  })

  it('passes the active filter flag through and omits pagination when the result is empty', () => {
    setReady([], 0, 1, 20)
    mocks.listState = { ...mocks.listState, q: 'missing', range: '14d', result: 'success' }

    const markup = renderPage()

    expect(markup).toContain('共 0 条操作记录')
    expect(mocks.tableProps).toMatchObject({ logs: [], filtered: true })
    expect(mocks.cardProps).toMatchObject({ logs: [], filtered: true })
    expect(markup).not.toContain('data-stub="pagination"')
    expect(mocks.paginationProps).toBeUndefined()
    expect(mocks.errorProps).toBeUndefined()
  })
})

describe('OperationLogsPage loading and error states', () => {
  it('shows aligned table and card skeletons while loading without rendering rows or pagination', () => {
    mocks.query.isPending = true
    mocks.query.isSuccess = false

    const markup = renderPage()

    expect(markup).toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).toContain(TABLE_FILL_BODY_CLASS)
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('data-slot="operation-log-card-skeleton"')
    expect(markup.match(/data-slot="operation-log-card-skeleton"/g)).toHaveLength(6)
    expect(markup).not.toContain('data-stub="operation-log-table"')
    expect(markup).not.toContain('data-stub="operation-log-card-list"')
    expect(markup).not.toContain('data-stub="pagination"')
    expect(markup).not.toContain('data-stub="query-error-state"')
    // 保留说明与工具栏在加载期间仍然可用。
    expect(markup).toContain('操作记录自动保留 30 天')
    expect(markup).toContain('TOOLBAR')
  })

  it('hides cached rows and shows a retryable error block when loading fails', () => {
    setReady([log], 60, 2, 20)
    mocks.query.isError = true
    mocks.query.isFetching = false
    mocks.retryController = { showError: true, retrying: false, retry: vi.fn() }

    const markup = renderPage()

    expect(markup).toContain('操作记录加载失败。')
    expect(markup).toContain('请检查网络后重试。')
    expect(markup).toContain('重试')
    expect(markup).not.toContain(TABLE_FILL_PAGE_CLASS)
    expect(markup).not.toContain('table-101')
    expect(markup).not.toContain('card-101')
    expect(markup).not.toContain('data-slot="skeleton"')
    expect(markup).not.toContain('data-stub="pagination"')
    expect(markup).not.toContain('暂无操作日志')
    expect(mocks.errorProps).toMatchObject({
      title: '操作记录加载失败。',
      description: '请检查网络后重试。',
      retrying: false,
    })
    mocks.errorProps?.onRetry?.()
    expect(mocks.retryController.retry).toHaveBeenCalledTimes(1)
    expect(mocks.detailProps?.log).toBeNull()
  })
})

describe('OperationLogsPage detail focus flow', () => {
  it('opens the sheet from the clicked row, marks it active and restores focus through the close handler', () => {
    setReady([log, olderLog], 60, 2, 20)
    const anchor = {} as HTMLElement
    const markup = renderPage()

    expect(markup).toContain('data-stub="operation-log-toolbar"')
    expect(mocks.detailProps?.log).toBeNull()

    // 点击表格/卡片行进入详情：先清理旧交接并记录触发元素，再更新当前查看记录。
    mocks.tableProps?.onView?.(log, anchor)
    expect(mocks.focus.resetDetailHandoff).toHaveBeenCalledTimes(1)
    expect(mocks.focus.captureOpener).toHaveBeenCalledWith(anchor)

    const openMarkup = renderPage()
    expect(openMarkup).toContain('data-stub="operation-log-toolbar"')
    expect(mocks.detailProps?.log).toEqual(log)
    expect(mocks.tableProps?.activeId).toBe(log.id)
    expect(mocks.cardProps?.activeId).toBe(log.id)
    expect(mocks.focusCalls.at(-1)?.options).toEqual({ detail: true, form: false, delete: false })
    expect(mocks.focus.closeFocusHandler).toHaveBeenCalledWith('detail')
    expect(mocks.detailProps?.onCloseAutoFocus).toBe(mocks.focus.closeHandler)

    // 关闭抽屉后当前详情与高亮清空。
    mocks.detailProps?.onOpenChange(false)
    renderPage()
    expect(mocks.detailProps?.log).toBeNull()
    expect(mocks.tableProps?.activeId).toBeNull()
    expect(mocks.cardProps?.activeId).toBeNull()
    expect(mocks.focusCalls.at(-1)?.options).toEqual({ detail: false, form: false, delete: false })
  })
})

describe('OperationLogsPage loading isolation', () => {
  it('does not reference the global loading layer', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../OperationLogsPage.tsx', import.meta.url)),
      'utf8',
    )
    expect(source).not.toContain('useGlobalLoading')
    expect(source).not.toContain('stores/loading')
  })
})
